'use strict';

const { getInput, annotation, appendSummary, setOutput } = require('./actions');
const { parseInputs, parseSummaryOptions, InputError } = require('./inputs');
const { fetchJson } = require('./http');
const { createExpiryChecker } = require('./checks/expiry');
const { checkTls, fetchCertificate } = require('./checks/tls');
const { checkSpf, checkDmarc, checkMx, createResolveTxt, createResolveMx } = require('./checks/dns');
const { evaluateDomain } = require('./evaluate');
const { renderMarkdown, renderText } = require('./summary');
const { actionOutputs, failingCount } = require('./outputs');

// Domains checked at once; keeps RDAP servers from rate-limiting a long list.
const DOMAIN_CONCURRENCY = 4;

const ANNOTATION_LEVEL = Object.freeze({ fail: 'error', warn: 'warning', unknown: 'notice' });

/** Real network implementations. Tests pass stubs instead. */
function createDefaultDeps() {
  return {
    fetchJson: (url, options) => fetchJson(url, options),
    resolveTxt: createResolveTxt(),
    resolveMx: createResolveMx(),
    getCertificate: (domain) => fetchCertificate(domain),
    now: () => new Date(),
  };
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      results[index] = await fn(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Run every requested check for every domain and evaluate the results. */
async function checkDomains({ domains, checks, warnDays, failDays }, deps) {
  const checkExpiry = createExpiryChecker({ fetchJson: deps.fetchJson });
  const runners = {
    expiry: (domain) => checkExpiry(domain),
    tls: (domain) => checkTls(domain, { getCertificate: deps.getCertificate }),
    spf: (domain) => checkSpf(domain, { resolveTxt: deps.resolveTxt }),
    dmarc: (domain) => checkDmarc(domain, { resolveTxt: deps.resolveTxt }),
    mx: (domain) => checkMx(domain, { resolveMx: deps.resolveMx }),
  };
  const checkedAt = deps.now();

  const rows = await mapLimit(domains, DOMAIN_CONCURRENCY, async (domain) => {
    const settled = await Promise.all(
      checks.map(async (check) => {
        try {
          return await runners[check](domain);
        } catch (err) {
          // Checks are written not to throw; this guards against a bug in one
          // check taking down the whole run.
          return { check, error: `unexpected error: ${(err && err.message) || err}` };
        }
      }),
    );
    const results = Object.fromEntries(checks.map((check, i) => [check, settled[i]]));
    return evaluateDomain(domain, results, { warnDays, failDays, now: checkedAt });
  });

  return {
    rows,
    checks,
    warnDays,
    failDays,
    checkedAt,
    failed: rows.some((row) => row.status === 'fail'),
  };
}

function annotationsFor(report) {
  const lines = [];
  for (const row of report.rows) {
    for (const cell of Object.values(row.cells)) {
      if (cell.note) lines.push(annotation(ANNOTATION_LEVEL[cell.level] || 'notice', `${row.domain}: ${cell.note}`));
    }
  }
  return lines;
}

/**
 * Entry point. Returns the process exit code (0 = pass, 1 = failure or bad input).
 */
async function run({ env = process.env, deps, log = console.log } = {}) {
  let inputs;
  let summaryOptions;
  try {
    inputs = parseInputs((name) => getInput(name, env));
    summaryOptions = parseSummaryOptions((name) => getInput(name, env));
  } catch (err) {
    if (err instanceof InputError) {
      log(annotation('error', err.message));
      return 1;
    }
    throw err;
  }

  const report = await checkDomains(inputs, deps || createDefaultDeps());

  log(renderText(report));
  for (const line of annotationsFor(report)) log(line);

  const markdown = renderMarkdown(report, summaryOptions);
  if (!appendSummary(markdown, env)) log(`\n${markdown}`);

  for (const [name, value] of Object.entries(actionOutputs(report))) setOutput(name, value, env);

  const failedCount = failingCount(report.rows);
  if (failedCount > 0) {
    log(`${failedCount} of ${report.rows.length} domain(s) failed: something expires within ${report.failDays} days or has expired.`);
    return 1;
  }
  return 0;
}

module.exports = { run, checkDomains, createDefaultDeps, mapLimit, annotationsFor };
