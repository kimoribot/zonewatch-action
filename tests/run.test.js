'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run, mapLimit } = require('../src/run');
const { HttpError } = require('../src/http');
const { annotation } = require('../src/actions');
const {
  NOW,
  BOOTSTRAP_URL,
  loadFixture,
  daysFromNow,
  rdapExpiring,
  stubFetchJson,
  stubResolveTxt,
  stubGetCertificate,
  forbiddenDeps,
} = require('./helpers');

const RDAP = {
  com: 'https://rdap.verisign.com/com/v1/domain/',
  net: 'https://rdap.verisign.com/net/v1/domain/',
  org: 'https://rdap.publicinterestregistry.org/rdap/domain/',
  dev: 'https://pubapi.registry.google/rdap/domain/',
};

/** One stubbed internet: RDAP, DNS and TLS answers for a handful of domains. */
function fakeInternet() {
  const healthyMail = (domain) => ({
    [domain]: ['v=spf1 include:_spf.example.net -all'],
    [`_dmarc.${domain}`]: ['v=DMARC1; p=reject'],
  });
  return {
    fetchJson: stubFetchJson({
      [BOOTSTRAP_URL]: loadFixture('iana-dns.json'),
      [`${RDAP.com}healthy.com`]: rdapExpiring('healthy.com', daysFromNow(246)),
      [`${RDAP.com}expired.com`]: rdapExpiring('expired.com', daysFromNow(-9)),
      [`${RDAP.org}soon.org`]: rdapExpiring('soon.org', daysFromNow(20)),
      [`${RDAP.net}nodmarc.net`]: rdapExpiring('nodmarc.net', daysFromNow(300)),
      [`${RDAP.dev}down.dev`]: new HttpError('HTTP 503', { status: 503 }),
      [`${RDAP.com}certsoon.com`]: rdapExpiring('certsoon.com', daysFromNow(400)),
    }),
    resolveTxt: stubResolveTxt({
      ...healthyMail('healthy.com'),
      ...healthyMail('expired.com'),
      ...healthyMail('soon.org'),
      ...healthyMail('down.dev'),
      ...healthyMail('certsoon.com'),
      'nodmarc.net': ['v=spf1 -all'],
    }),
    getCertificate: stubGetCertificate({
      'healthy.com': daysFromNow(60),
      'expired.com': daysFromNow(60),
      'soon.org': daysFromNow(80),
      'nodmarc.net': daysFromNow(45),
      'down.dev': daysFromNow(70),
      'certsoon.com': daysFromNow(3),
    }),
    now: () => NOW,
  };
}

/** Run the action with stubbed inputs/network; capture log lines and the job summary. */
async function runAction(inputs, deps = fakeInternet()) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zonewatch-test-'));
  const summaryFile = path.join(dir, 'summary.md');
  fs.writeFileSync(summaryFile, '');
  const env = { GITHUB_STEP_SUMMARY: summaryFile };
  for (const [name, value] of Object.entries(inputs)) env[`INPUT_${name.toUpperCase()}`] = value;
  const lines = [];
  try {
    const exitCode = await run({ env, deps, log: (line) => lines.push(line) });
    return { exitCode, lines, log: lines.join('\n'), summary: fs.readFileSync(summaryFile, 'utf8'), deps };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const rowFor = (summary, domain) => summary.split('\n').find((line) => line.startsWith(`| ${domain} |`));

test('healthy domain passes and the summary has one row per domain', async () => {
  const { exitCode, summary } = await runAction({ domains: 'healthy.com' });
  assert.equal(exitCode, 0);
  assert.match(summary, /^## Domain health check$/m);
  assert.match(summary, /^\| Domain \| Domain expiry \| TLS certificate \| SPF \| DMARC \| Status \|$/m);
  assert.equal(
    rowFor(summary, 'healthy.com'),
    '| healthy.com | ✅ 2027-08-13 (246 days left) | ✅ 2027-02-08 (60 days left) | ✅ present | ✅ p=reject | ✅ OK |',
  );
  assert.doesNotMatch(summary, /### Details/);
});

test('expired domain fails the job with an error annotation', async () => {
  const { exitCode, summary, lines } = await runAction({ domains: 'healthy.com, expired.com' });
  assert.equal(exitCode, 1);
  assert.match(rowFor(summary, 'expired.com'), /❌ 2026-12-01 \(expired 9 days ago\).*\| ❌ Fail \|$/);
  assert.ok(lines.includes(annotation('error', 'expired.com: Domain registration expired 9 days ago')));
  assert.ok(lines.some((line) => /1 of 2 domain\(s\) failed/.test(line)));
});

test('near-expiry domain (inside warn-days) warns but does not fail', async () => {
  const { exitCode, summary, lines } = await runAction({ domains: 'soon.org' });
  assert.equal(exitCode, 0);
  assert.match(rowFor(summary, 'soon.org'), /⚠️ 2026-12-30 \(20 days left\).*\| ⚠️ Warning \|$/);
  assert.ok(lines.includes(annotation('warning', 'soon.org: Domain registration expires 2026-12-30 (20 days left)')));
});

test('certificate inside fail-days fails the job', async () => {
  const { exitCode, summary } = await runAction({ domains: 'certsoon.com' });
  assert.equal(exitCode, 1);
  assert.match(rowFor(summary, 'certsoon.com'), /❌ 2026-12-13 \(3 days left\)/);
});

test('missing DMARC is a warning, not a failure', async () => {
  const { exitCode, summary, lines } = await runAction({ domains: 'nodmarc.net' });
  assert.equal(exitCode, 0);
  assert.match(rowFor(summary, 'nodmarc.net'), /\| ⚠️ missing \| ⚠️ Warning \|$/);
  assert.match(summary, /- ⚠️ \*\*nodmarc\.net\*\*: DMARC: no record found at _dmarc\.nodmarc\.net/);
  assert.ok(lines.includes(annotation('warning', 'nodmarc.net: DMARC: no record found at _dmarc.nodmarc.net')));
});

test('RDAP unavailable reports unknown and does not crash or fail', async () => {
  const { exitCode, summary, lines } = await runAction({ domains: 'down.dev' });
  assert.equal(exitCode, 0);
  assert.match(rowFor(summary, 'down.dev'), /^\| down\.dev \| ❔ unknown \| ✅ .*\| ❔ Unknown \|$/);
  assert.ok(lines.some((line) => line.startsWith('::notice::down.dev: Domain registration: RDAP lookup failed: HTTP 503')));
});

test('bootstrap unavailable: every expiry is unknown, other checks still run', async () => {
  const deps = fakeInternet();
  deps.fetchJson = stubFetchJson({ [BOOTSTRAP_URL]: new HttpError('request failed: ENOTFOUND') });
  const { exitCode, summary } = await runAction({ domains: 'healthy.com\nsoon.org' }, deps);
  assert.equal(exitCode, 0);
  assert.match(rowFor(summary, 'healthy.com'), /❔ unknown \| ✅ 2027-02-08/);
  assert.match(rowFor(summary, 'soon.org'), /❔ unknown \| ✅/);
  assert.equal(deps.fetchJson.calls.length, 1);
});

test('only the requested checks run and appear as columns', async () => {
  const deps = fakeInternet();
  deps.fetchJson = forbiddenDeps().fetchJson;
  deps.getCertificate = forbiddenDeps().getCertificate;
  const { exitCode, summary } = await runAction({ domains: 'nodmarc.net', checks: 'spf, dmarc' }, deps);
  assert.equal(exitCode, 0);
  assert.match(summary, /^\| Domain \| SPF \| DMARC \| Status \|$/m);
});

test('custom thresholds are honoured', async () => {
  const { exitCode, summary } = await runAction({ domains: 'soon.org', 'warn-days': '60', 'fail-days': '25' });
  assert.equal(exitCode, 1);
  assert.match(summary, /Warns at 60 days or fewer, fails at 25 days or fewer/);
});

test('a DNS resolver that throws synchronously gives unknown SPF/DMARC', async () => {
  const deps = fakeInternet();
  deps.resolveTxt = () => {
    throw new TypeError('boom');
  };
  const { exitCode, summary } = await runAction({ domains: 'healthy.com' }, deps);
  assert.equal(exitCode, 0);
  assert.match(rowFor(summary, 'healthy.com'), /\| ❔ unknown \| ❔ unknown \| ❔ Unknown \|$/);
});

test('a check that throws unexpectedly becomes unknown instead of crashing the run', async () => {
  const deps = fakeInternet();
  // A bootstrap entry that throws when read makes the expiry check itself throw.
  const hostileEntry = {
    toString() {
      throw new Error('boom');
    },
  };
  deps.fetchJson = stubFetchJson({ [BOOTSTRAP_URL]: () => ({ services: [[[hostileEntry], ['https://rdap.example/']]] }) });
  const { exitCode, summary, lines } = await runAction({ domains: 'healthy.com' }, deps);
  assert.equal(exitCode, 0);
  assert.match(rowFor(summary, 'healthy.com'), /^\| healthy\.com \| ❔ unknown \| ✅/);
  assert.ok(lines.includes(annotation('notice', 'healthy.com: Domain registration: unexpected error: boom')));
});

test('bad input fails with an error annotation and makes no network calls', async () => {
  const { exitCode, lines } = await runAction({ domains: 'https://example.com' }, forbiddenDeps());
  assert.equal(exitCode, 1);
  assert.deepEqual(lines, [annotation('error', '"https://example.com" is not a valid domain name (use a bare name such as example.com)')]);
});

test('without GITHUB_STEP_SUMMARY the Markdown goes to the log', async () => {
  const lines = [];
  const exitCode = await run({ env: { INPUT_DOMAINS: 'healthy.com' }, deps: fakeInternet(), log: (l) => lines.push(l) });
  assert.equal(exitCode, 0);
  assert.match(lines.join('\n'), /## Domain health check/);
});

test('mapLimit keeps order and never exceeds the limit', async () => {
  let active = 0;
  let peak = 0;
  const out = await mapLimit([5, 1, 4, 2, 3], 2, async (n) => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, n));
    active -= 1;
    return n * 10;
  });
  assert.deepEqual(out, [50, 10, 40, 20, 30]);
  assert.equal(peak, 2);
});
