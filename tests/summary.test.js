'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { renderMarkdown, escapeCell, encodeUrlComponent, auditUrl, AUDIT_MAX_DOMAINS } = require('../src/summary');
const { NOW } = require('./helpers');

// U+2028 and U+2029 end a line in some renderers. Built from code points so the source has no invisible characters.
const LINE_SEPARATOR = String.fromCharCode(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);

// Strings that try to break out of a table cell, inject links, images, HTML or
// new lines, or end the footer link's URL early. Domains are validated before
// they reach the renderer, so this is defence in depth: the renderer must be
// safe on its own, and text from DNS or RDAP reaches it unvalidated.
const HOSTILE = [
  'evil.com|pwned',
  '[click me](https://phish.example)',
  '![pixel](https://tracker.example/p.gif)',
  '<img src=https://tracker.example/p.gif>',
  '<script>alert(1)</script>',
  'a.com\n## Injected heading\n| fake | row |',
  'a.com\r\n- injected item',
  `a.com${LINE_SEPARATOR}b.com`,
  '`code` **bold** ~~strike~~ &amp; $x^2$',
  'trailing\\|backslash\\',
  'x.com) [y](https://phish.example',
];

/** Characters that appear outside a backslash escape. */
function unescapedChars(text, chars) {
  const found = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] === '\\') i += 1;
    else if (chars.includes(text[i])) found.push(text[i]);
  }
  return found;
}

function hostileReport(domains, text = 'present', note) {
  return {
    rows: domains.map((domain) => ({
      domain,
      status: note ? 'warn' : 'ok',
      cells: { spf: note ? { level: 'warn', text, note } : { level: 'ok', text } },
    })),
    checks: ['spf'],
    warnDays: 30,
    failDays: 7,
    checkedAt: NOW,
  };
}

const tableLines = (markdown) => markdown.split('\n').filter((line) => line.startsWith('|'));

test('escapeCell: neutralises markup and line breaks, leaves ordinary text alone', () => {
  assert.equal(escapeCell('2027-08-13 (246 days left)'), '2027-08-13 (246 days left)');
  assert.equal(escapeCell('DMARC: no record found at _dmarc.example.com'), 'DMARC: no record found at _dmarc.example.com');
  assert.equal(escapeCell('[x](y)'), '\\[x\\](y)');
  assert.equal(escapeCell('<b>&amp;'), '\\<b\\>\\&amp;');
  assert.equal(escapeCell('a\\|b'), 'a\\\\\\|b');
  assert.equal(escapeCell(`a\r\n\tb${PARAGRAPH_SEPARATOR}c${LINE_SEPARATOR}d`), 'a b c d');
});

test('hostile domain strings cannot break the table, add lines, links, images or HTML', () => {
  for (const domain of HOSTILE) {
    const markdown = renderMarkdown(hostileReport([domain]), { summaryLink: false });
    const lines = markdown.split('\n');

    assert.deepEqual(lines.slice(0, 3), ['## Domain health check', '', '| Domain | SPF | Status |'], domain);
    const table = tableLines(markdown);
    assert.equal(table.length, 3, `one header, one separator, one row for ${JSON.stringify(domain)}`);
    const [header, , row] = table;
    assert.equal(unescapedChars(row, '|').length, unescapedChars(header, '|').length, `column count for ${JSON.stringify(domain)}`);
    assert.deepEqual(unescapedChars(markdown, '[]<>`*~&$'), [], `no live markup for ${JSON.stringify(domain)}`);
    assert.ok(!lines.some((line) => /^(#|- )/.test(line) && !line.startsWith('## Domain health check')), domain);
  }
});

test('hostile text from DNS or RDAP in cells and notes is escaped too', () => {
  const evil = 'mx.evil.example<img src=x>|[phish](https://phish.example)\n### Pwned';
  const markdown = renderMarkdown(hostileReport(['example.com'], evil, `MX: ${evil}`), { summaryLink: false });
  const [header, , row] = tableLines(markdown);
  assert.equal(unescapedChars(row, '|').length, unescapedChars(header, '|').length);
  assert.deepEqual(unescapedChars(markdown, '[]<>'), []);
  assert.doesNotMatch(markdown, /^### Pwned/m);
  const fixFirst = markdown.split('\n').filter((line) => line.startsWith('- '));
  assert.equal(fixFirst.length, 1);
  assert.match(fixFirst[0], /^- ⚠️ \*\*example\.com\*\*: MX: mx\.evil\.example\\<img src=x\\>\\\|\\\[phish\\\]/);
});

test('hostile domain strings cannot escape the footer link URLs', () => {
  for (const domain of HOSTILE) {
    const markdown = renderMarkdown(hostileReport([domain]));
    const targets = [...markdown.matchAll(/\]\((https:\/\/zonewatch\.symlink\.online\/[^)]*)\)/g)].map((m) => m[1]);
    assert.equal(targets.length, 2, `audit and alerts links for ${JSON.stringify(domain)}`);
    for (const url of targets) {
      assert.doesNotMatch(url, /[\s()<>[\]`'"!*]/, `encoded URL for ${JSON.stringify(domain)}: ${url}`);
    }
    const audit = new URL(targets[0]);
    assert.equal(audit.pathname, '/audit');
    assert.equal(audit.searchParams.get('domains'), domain, 'the pre-filled value round-trips exactly');
    assert.equal(audit.searchParams.get('utm_source'), 'action');
    assert.equal(decodeURIComponent(new URL(targets[1]).pathname.slice('/report/'.length)), domain);
  }
});

test('encodeUrlComponent also encodes the characters encodeURIComponent leaves', () => {
  assert.equal(encodeUrlComponent("a(b)c!d'e*f g"), 'a%28b%29c%21d%27e%2Af%20g');
  assert.equal(encodeUrlComponent('example.com'), 'example.com');
});

test('the summary contains plain links only: no images or HTML that would load when viewed', () => {
  const markdown = renderMarkdown(hostileReport(['example.com', 'example.org']));
  assert.doesNotMatch(markdown, /!\[/);
  assert.doesNotMatch(markdown, /<[a-z]/i);
  assert.equal((markdown.match(/\]\(https:/g) || []).length, 2);
});

test('the audit link pre-fills at most the audit limit and says so', () => {
  const domains = Array.from({ length: AUDIT_MAX_DOMAINS + 2 }, (_, i) => `site${i + 1}.example`);
  const markdown = renderMarkdown(hostileReport(domains));
  const expected = auditUrl(domains.slice(0, AUDIT_MAX_DOMAINS));
  assert.ok(markdown.includes(`[Check the first ${AUDIT_MAX_DOMAINS} of these ${domains.length} domains in the free Zonewatch audit](${expected})`));
  assert.equal(new URL(expected).searchParams.get('domains').split(',').length, AUDIT_MAX_DOMAINS);
  assert.ok(!markdown.includes(`site${AUDIT_MAX_DOMAINS + 1}.example%2C`));
});

test('summaryLink defaults to on, and off removes the whole footer', () => {
  const report = hostileReport(['example.com']);
  assert.match(renderMarkdown(report), /zonewatch\.symlink\.online\/audit\?domains=example\.com&utm_source=action/);
  assert.equal(renderMarkdown(report, { summaryLink: true }), renderMarkdown(report));
  const off = renderMarkdown(report, { summaryLink: false });
  assert.doesNotMatch(off, /zonewatch|symlink|\]\(/i);
  assert.ok(off.endsWith('UTC.\n'));
});

test('no rows: no table rows and no footer', () => {
  const markdown = renderMarkdown(hostileReport([]));
  assert.equal(tableLines(markdown).length, 2);
  assert.doesNotMatch(markdown, /zonewatch/);
});
