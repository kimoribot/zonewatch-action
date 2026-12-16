'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseInputs,
  parseDomains,
  parseChecks,
  parseDays,
  parseBoolean,
  parseSummaryOptions,
  normalizeDomain,
  InputError,
  ALL_CHECKS,
  DEFAULT_CHECKS,
} = require('../src/inputs');
const { getInput } = require('../src/actions');

const inputsFrom = (values) => (name) => values[name] || '';

test('domains: newline and comma separated, trimmed, lowercased, de-duplicated', () => {
  const domains = parseDomains('Example.com, example.org\n\n  shop.example.net.  \nexample.com');
  assert.deepEqual(domains, ['example.com', 'example.org', 'shop.example.net']);
});

test('domains: internationalised names are converted to punycode', () => {
  assert.equal(normalizeDomain('münchen.de'), 'xn--mnchen-3ya.de');
});

test('domains: rejects URLs, IP addresses, single labels and junk', () => {
  for (const bad of ['https://example.com', '192.0.2.1', 'localhost', 'exa mple.com', '-bad.com', 'a..com']) {
    assert.throws(() => normalizeDomain(bad), InputError, bad);
  }
});

test('domains: an empty list is an input error', () => {
  assert.throws(() => parseDomains(' \n , '), /No domains given/);
});

test('days: defaults when empty, whole numbers only', () => {
  assert.equal(parseDays('warn-days', '', 30), 30);
  assert.equal(parseDays('warn-days', ' 14 ', 30), 14);
  assert.equal(parseDays('fail-days', '0', 7), 0);
  for (const bad of ['-1', '7.5', 'ten']) {
    assert.throws(() => parseDays('fail-days', bad, 7), /whole number/);
  }
});

test('checks: all by default, subset in canonical order, unknown names rejected', () => {
  assert.deepEqual(parseChecks(''), ALL_CHECKS);
  assert.deepEqual(parseChecks('DMARC, expiry\ntls'), ['expiry', 'tls', 'dmarc']);
  assert.throws(() => parseChecks('expiry,whois'), /Unknown check\(s\): whois/);
});

test('checks: mx is opt-in, accepted when asked for, and sorts last', () => {
  assert.deepEqual(DEFAULT_CHECKS, ['expiry', 'tls', 'spf', 'dmarc']);
  assert.ok(!parseChecks('').includes('mx'));
  assert.deepEqual(parseChecks('MX, expiry'), ['expiry', 'mx']);
  assert.deepEqual(parseChecks('mx dmarc spf tls expiry'), ['expiry', 'tls', 'spf', 'dmarc', 'mx']);
  assert.throws(() => parseChecks('mx,whois'), /Valid checks: expiry, tls, spf, dmarc, mx/);
});

test('summary-link: on by default, true/false in any case, anything else is an input error', () => {
  assert.deepEqual(parseSummaryOptions(inputsFrom({})), { summaryLink: true });
  assert.deepEqual(parseSummaryOptions(inputsFrom({ 'summary-link': 'false' })), { summaryLink: false });
  assert.equal(parseBoolean('summary-link', 'TRUE', false), true);
  assert.equal(parseBoolean('summary-link', 'False', true), false);
  for (const bad of ['no', 'off', '0', 'yes please']) {
    assert.throws(() => parseBoolean('summary-link', bad, true), new InputError(`"summary-link" must be true or false, got "${bad}"`));
  }
});

test('parseInputs: applies defaults', () => {
  assert.deepEqual(parseInputs(inputsFrom({ domains: 'example.com' })), {
    domains: ['example.com'],
    warnDays: 30,
    failDays: 7,
    checks: ['expiry', 'tls', 'spf', 'dmarc'],
  });
});

test('parseInputs: fail-days may not exceed warn-days', () => {
  assert.throws(
    () => parseInputs(inputsFrom({ domains: 'example.com', 'warn-days': '5', 'fail-days': '10' })),
    /must not be greater than "warn-days"/,
  );
});

test('getInput reads INPUT_<NAME> with hyphens kept, like @actions/core', () => {
  const env = { 'INPUT_WARN-DAYS': ' 21 ', INPUT_DOMAINS: 'example.com' };
  assert.equal(getInput('warn-days', env), '21');
  assert.equal(getInput('domains', env), 'example.com');
  assert.equal(getInput('checks', env), '');
});
