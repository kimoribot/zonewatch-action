'use strict';

const { domainToASCII } = require('node:url');

// Checks run when the "checks" input is empty (action.yml has the same default).
const DEFAULT_CHECKS = Object.freeze(['expiry', 'tls', 'spf', 'dmarc']);
// Every check, in column order. MX is opt-in so that existing workflows make
// no extra DNS queries after an upgrade.
const AVAILABLE_CHECKS = Object.freeze([...DEFAULT_CHECKS, 'mx']);
// v1 name for DEFAULT_CHECKS.
const ALL_CHECKS = DEFAULT_CHECKS;
const DEFAULT_WARN_DAYS = 30;
const DEFAULT_FAIL_DAYS = 7;

class InputError extends Error {
  constructor(message) {
    super(message);
    this.name = 'InputError';
  }
}

const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function isValidHostname(name) {
  if (name.length > 253) return false;
  const labels = name.split('.');
  if (labels.length < 2) return false;
  if (!labels.every((label) => LABEL_RE.test(label))) return false;
  // The top-level label must contain a letter; this rejects IP addresses.
  return /[a-z]/.test(labels[labels.length - 1]);
}

/** Normalise one domain to lowercase ASCII (punycode for IDNs), or throw InputError. */
function normalizeDomain(raw) {
  const trimmed = raw.trim().toLowerCase().replace(/\.$/, '');
  const ascii = domainToASCII(trimmed);
  if (!ascii || !isValidHostname(ascii)) {
    throw new InputError(`"${raw}" is not a valid domain name (use a bare name such as example.com)`);
  }
  return ascii;
}

function splitList(value, separator) {
  return String(value || '')
    .split(separator)
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseDomains(value) {
  const domains = [];
  for (const item of splitList(value, /[\n,]/)) {
    const domain = normalizeDomain(item);
    if (!domains.includes(domain)) domains.push(domain);
  }
  if (domains.length === 0) {
    throw new InputError('No domains given. Set the "domains" input to a newline- or comma-separated list.');
  }
  return domains;
}

function parseDays(name, value, fallback) {
  if (value === undefined || value === '') return fallback;
  if (!/^\d+$/.test(String(value).trim())) {
    throw new InputError(`"${name}" must be a whole number of days (0 or more), got "${value}"`);
  }
  return Number(String(value).trim());
}

function parseChecks(value) {
  const requested = splitList(value, /[\s,]+/).map((item) => item.toLowerCase());
  if (requested.length === 0) return [...DEFAULT_CHECKS];
  const unknown = requested.filter((item) => !AVAILABLE_CHECKS.includes(item));
  if (unknown.length > 0) {
    throw new InputError(`Unknown check(s): ${unknown.join(', ')}. Valid checks: ${AVAILABLE_CHECKS.join(', ')}`);
  }
  // Keep a stable column order regardless of how the user listed them.
  return AVAILABLE_CHECKS.filter((check) => requested.includes(check));
}

/** Parse a true/false input (any case), as @actions/core's getBooleanInput does. */
function parseBoolean(name, value, fallback) {
  const text = String(value ?? '').trim().toLowerCase();
  if (text === '') return fallback;
  if (text === 'true') return true;
  if (text === 'false') return false;
  throw new InputError(`"${name}" must be true or false, got "${value}"`);
}

/**
 * Parse and validate the inputs that only affect the job summary.
 * @param {(name: string) => string} getInput
 */
function parseSummaryOptions(getInput) {
  return { summaryLink: parseBoolean('summary-link', getInput('summary-link'), true) };
}

/**
 * Parse and validate the inputs that decide what is checked.
 * @param {(name: string) => string} getInput
 */
function parseInputs(getInput) {
  const domains = parseDomains(getInput('domains'));
  const warnDays = parseDays('warn-days', getInput('warn-days'), DEFAULT_WARN_DAYS);
  const failDays = parseDays('fail-days', getInput('fail-days'), DEFAULT_FAIL_DAYS);
  if (failDays > warnDays) {
    throw new InputError(`"fail-days" (${failDays}) must not be greater than "warn-days" (${warnDays})`);
  }
  const checks = parseChecks(getInput('checks'));
  return { domains, warnDays, failDays, checks };
}

module.exports = {
  ALL_CHECKS,
  DEFAULT_CHECKS,
  AVAILABLE_CHECKS,
  DEFAULT_WARN_DAYS,
  DEFAULT_FAIL_DAYS,
  InputError,
  normalizeDomain,
  parseDomains,
  parseDays,
  parseChecks,
  parseBoolean,
  parseSummaryOptions,
  parseInputs,
};
