'use strict';

const COLUMN_TITLES = Object.freeze({
  expiry: 'Domain expiry',
  tls: 'TLS certificate',
  spf: 'SPF',
  dmarc: 'DMARC',
  mx: 'MX',
});

// Checks where a missing record is a warning, never a failure.
const MAIL_CHECK_TITLES = Object.freeze({ spf: 'SPF', dmarc: 'DMARC', mx: 'MX' });

const ICONS = Object.freeze({ ok: '✅', unknown: '❔', warn: '⚠️', fail: '❌' });
const STATUS_TEXT = Object.freeze({ ok: 'OK', unknown: 'Unknown', warn: 'Warning', fail: 'Fail' });

// Fix-first order: failures, then warnings; unknowns are listed on their own.
const SEVERITY = Object.freeze({ fail: 0, warn: 1, unknown: 2 });

const SITE_URL = 'https://zonewatch.symlink.online';
// The free audit checks up to this many domains in one pass.
const AUDIT_MAX_DOMAINS = 10;
// Query parameter the audit page reads to pre-fill its domain list.
const AUDIT_DOMAINS_PARAM = 'domains';

// Control characters (U+0000-U+001F, U+007F) and the Unicode line and paragraph
// separators (U+2028, U+2029): any of them could end a table row or list item.
// Built from code points so the source file holds no invisible characters.
const fromCode = (code) => String.fromCharCode(code);
const LINE_BREAK_RE = new RegExp(`[${fromCode(0x00)}-${fromCode(0x1f)}${fromCode(0x7f)}${fromCode(0x2028)}${fromCode(0x2029)}]+`, 'g');
// Characters that could start Markdown or HTML markup: links and images ([ ] < >),
// code spans, emphasis, strikethrough, entities, math, and the table's own pipes.
// Underscores and parentheses are left alone: on their own they cannot make a
// link or HTML, and "_dmarc.example.com" stays readable in the raw Markdown.
const MARKDOWN_SPECIAL_RE = /[\\`*[\]<>~&$|]/g;

/** Make any string safe to place inside a table cell or list item as plain text. */
function escapeCell(value) {
  return String(value)
    .replace(LINE_BREAK_RE, ' ')
    .replace(MARKDOWN_SPECIAL_RE, (char) => `\\${char}`);
}

/** encodeURIComponent, plus the characters it leaves that could end a Markdown link: ! ' ( ) *. */
function encodeUrlComponent(value) {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function formatTimestamp(date) {
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

/** The free audit page with (up to AUDIT_MAX_DOMAINS of) the domains pre-filled. */
function auditUrl(domains) {
  const prefill = domains.slice(0, AUDIT_MAX_DOMAINS).join(',');
  return `${SITE_URL}/audit?${AUDIT_DOMAINS_PARAM}=${encodeUrlComponent(prefill)}&utm_source=action`;
}

/** The public report page for one domain. */
function reportUrl(domain) {
  return `${SITE_URL}/report/${encodeUrlComponent(domain)}?utm_source=action`;
}

/** Every cell with a note, as { domain, level, note, days }. */
function issuesFor(rows) {
  return rows.flatMap((row) =>
    Object.values(row.cells)
      .filter((cell) => cell.note)
      .map((cell) => ({ domain: row.domain, level: cell.level, note: cell.note, days: cell.days })),
  );
}

const daysOf = (issue) => (Number.isFinite(issue.days) ? issue.days : Number.POSITIVE_INFINITY);

/** Worst level first, then whatever lapses soonest. Ties keep table order (sort is stable). */
function compareIssues(a, b) {
  const bySeverity = SEVERITY[a.level] - SEVERITY[b.level];
  if (bySeverity !== 0) return bySeverity;
  const [da, db] = [daysOf(a), daysOf(b)];
  if (da === db) return 0;
  return da < db ? -1 : 1;
}

/** Issues to fix (failures and warnings, worst first) and checks that could not be done. */
function fixFirst(rows) {
  const sorted = issuesFor(rows).sort(compareIssues);
  return {
    toFix: sorted.filter((issue) => issue.level !== 'unknown'),
    unchecked: sorted.filter((issue) => issue.level === 'unknown'),
  };
}

function issueLine(issue) {
  return `- ${ICONS[issue.level]} **${escapeCell(issue.domain)}**: ${escapeCell(issue.note)}`;
}

function legendLine({ checks, warnDays, failDays, checkedAt }) {
  const mailChecks = checks.filter((check) => check in MAIL_CHECK_TITLES).map((check) => MAIL_CHECK_TITLES[check]);
  const parts = [`Warns at ${warnDays} days or fewer, fails at ${failDays} days or fewer.`];
  if (mailChecks.length > 0) parts.push(`Missing ${mailChecks.join('/')} is a warning.`);
  parts.push(`Checked ${formatTimestamp(checkedAt)}.`);
  return parts.join(' ');
}

/** Plain Markdown links to Zonewatch. No images, so rendering the summary contacts no one. */
function footerLines(rows) {
  const domains = rows.map((row) => row.domain);
  let which = 'these domains';
  if (domains.length === 1) which = 'this domain';
  else if (domains.length > AUDIT_MAX_DOMAINS) which = `the first ${AUDIT_MAX_DOMAINS} of these ${domains.length} domains`;
  return [
    `[Check ${which} in the free Zonewatch audit](${auditUrl(domains)}): ` +
      'expiry, TLS, SPF, DMARC and MX in one fix-first list. No account needed.',
    '',
    `[Get Slack, webhook or browser-push alerts: free for 3 domains, $9/mo for 25.](${reportUrl(domains[0])})`,
  ];
}

/**
 * Render the job summary Markdown.
 * @param {{ rows: Array, checks: string[], warnDays: number, failDays: number, checkedAt: Date }} report
 * @param {{ summaryLink?: boolean }} [options] summaryLink: end with links to Zonewatch (default true)
 */
function renderMarkdown(report, { summaryLink = true } = {}) {
  const { rows, checks } = report;
  const header = ['Domain', ...checks.map((check) => COLUMN_TITLES[check]), 'Status'];
  const lines = [
    '## Domain health check',
    '',
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
  ];
  for (const row of rows) {
    const cells = checks.map((check) => {
      const cell = row.cells[check];
      return `${ICONS[cell.level]} ${escapeCell(cell.text)}`;
    });
    lines.push(`| ${[escapeCell(row.domain), ...cells, `${ICONS[row.status]} ${STATUS_TEXT[row.status]}`].join(' | ')} |`);
  }
  lines.push('', legendLine(report));

  const { toFix, unchecked } = fixFirst(rows);
  if (toFix.length > 0) lines.push('', '### Fix first', '', ...toFix.map(issueLine));
  if (unchecked.length > 0) lines.push('', '### Could not check', '', ...unchecked.map(issueLine));

  if (summaryLink && rows.length > 0) lines.push('', ...footerLines(rows));
  return lines.join('\n') + '\n';
}

/** Plain-text version for the job log. */
function renderText(report) {
  const lines = [];
  for (const row of report.rows) {
    const cells = report.checks.map((check) => `${check}: ${row.cells[check].text}`);
    lines.push(`${STATUS_TEXT[row.status].toUpperCase().padEnd(7)} ${row.domain}  ${cells.join('  |  ')}`);
  }
  return lines.join('\n');
}

module.exports = {
  renderMarkdown,
  renderText,
  escapeCell,
  encodeUrlComponent,
  auditUrl,
  reportUrl,
  fixFirst,
  AUDIT_MAX_DOMAINS,
  ICONS,
  STATUS_TEXT,
};
