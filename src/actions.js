'use strict';

// Minimal stand-ins for the parts of @actions/core this action needs, so the
// action has no runtime dependencies. Behaviour follows the GitHub Actions
// runner contract: inputs arrive as INPUT_<NAME> environment variables,
// annotations are "workflow commands" on stdout, and the job summary is a file
// whose path is in GITHUB_STEP_SUMMARY.

const fs = require('node:fs');
const os = require('node:os');

/** Read an action input the same way @actions/core does (hyphens are kept). */
function getInput(name, env = process.env) {
  const key = `INPUT_${name.replace(/ /g, '_').toUpperCase()}`;
  return (env[key] || '').trim();
}

/** Escape a message for use in a workflow command (::warning::...). */
function escapeCommandData(value) {
  return String(value).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

/** Format an annotation workflow command. level: 'error' | 'warning' | 'notice'. */
function annotation(level, message) {
  return `::${level}::${escapeCommandData(message)}`;
}

/**
 * Append Markdown to the job summary. Returns false when not running inside
 * GitHub Actions (no GITHUB_STEP_SUMMARY), so callers can fall back to stdout.
 */
function appendSummary(markdown, env = process.env) {
  const file = env.GITHUB_STEP_SUMMARY;
  if (!file) return false;
  fs.appendFileSync(file, markdown + os.EOL, 'utf8');
  return true;
}

/**
 * Set a step output by appending "name=value" to the file in GITHUB_OUTPUT.
 * Returns false when not running inside GitHub Actions (no GITHUB_OUTPUT).
 * Only single-line values are supported: a newline would let the value
 * smuggle in other outputs.
 */
function setOutput(name, value, env = process.env) {
  const text = String(value);
  if (/[\r\n]/.test(name) || /[\r\n]/.test(text) || name.includes('=')) {
    throw new Error(`setOutput: output "${name}" must be a single line without "=" in its name`);
  }
  const file = env.GITHUB_OUTPUT;
  if (!file) return false;
  fs.appendFileSync(file, `${name}=${text}${os.EOL}`, 'utf8');
  return true;
}

module.exports = { getInput, escapeCommandData, annotation, appendSummary, setOutput };
