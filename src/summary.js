'use strict';

const COLUMN_TITLES = Object.freeze({
  expiry: 'Domain expiry',
  tls: 'TLS certificate',
  spf: 'SPF',
  dmarc: 'DMARC',
});

const ICONS = Object.freeze({ ok: '✅', unknown: '❔', warn: '⚠️', fail: '❌' });
const STATUS_TEXT = Object.freeze({ ok: 'OK', unknown: 'Unknown', warn: 'Warning', fail: 'Fail' });

function escapeCell(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function formatTimestamp(date) {
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}

function notesFor(row) {
  return Object.values(row.cells)
    .filter((cell) => cell.note)
    .map((cell) => ({ level: cell.level, note: cell.note }));
}

/**
 * Render the job summary Markdown.
 * @param {{ rows: Array, checks: string[], warnDays: number, failDays: number, checkedAt: Date }} report
 */
function renderMarkdown(report) {
  const { rows, checks, warnDays, failDays, checkedAt } = report;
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
  lines.push('');
  lines.push(
    `Warns at ${warnDays} days or fewer, fails at ${failDays} days or fewer. ` +
      `Missing SPF/DMARC is a warning. Checked ${formatTimestamp(checkedAt)}.`,
  );

  const details = rows.flatMap((row) =>
    notesFor(row).map(({ level, note }) => `- ${ICONS[level]} **${escapeCell(row.domain)}**: ${escapeCell(note)}`),
  );
  if (details.length > 0) {
    lines.push('', '### Details', '', ...details);
  }
  if (rows.length > 0) {
    const reportUrl = `https://zonewatch.symlink.online/report/${encodeURIComponent(rows[0].domain)}?utm_source=action`;
    lines.push('', `[Get Slack, webhook or browser-push alerts: free for 3 domains, $9/mo for 25.](${reportUrl})`);
  }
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

module.exports = { renderMarkdown, renderText, escapeCell, ICONS, STATUS_TEXT };
