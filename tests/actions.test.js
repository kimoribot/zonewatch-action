'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { annotation, appendSummary, setOutput } = require('../src/actions');
const { escapeCell } = require('../src/summary');
const { fetchJson, HttpError } = require('../src/http');

test('annotations escape characters that would end the workflow command', () => {
  assert.equal(annotation('warning', '100% done\r\nnext'), '::warning::100%25 done%0D%0Anext');
});

test('appendSummary appends to the GITHUB_STEP_SUMMARY file, or reports it is absent', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zonewatch-test-'));
  try {
    const file = path.join(dir, 'summary.md');
    fs.writeFileSync(file, 'earlier step\n');
    assert.equal(appendSummary('## ours', { GITHUB_STEP_SUMMARY: file }), true);
    assert.equal(fs.readFileSync(file, 'utf8'), `earlier step\n## ours${os.EOL}`);
    assert.equal(appendSummary('## ours', {}), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('setOutput appends name=value to GITHUB_OUTPUT, or reports it is absent', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zonewatch-test-'));
  try {
    const file = path.join(dir, 'output.txt');
    fs.writeFileSync(file, `earlier=1${os.EOL}`);
    assert.equal(setOutput('failing_count', 3, { GITHUB_OUTPUT: file }), true);
    assert.equal(setOutput('days_to_first_expiry', '', { GITHUB_OUTPUT: file }), true);
    assert.equal(fs.readFileSync(file, 'utf8'), `earlier=1${os.EOL}failing_count=3${os.EOL}days_to_first_expiry=${os.EOL}`);
    assert.equal(setOutput('failing_count', 3, {}), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('setOutput refuses values that could inject another output', () => {
  const env = { GITHUB_OUTPUT: path.join(os.tmpdir(), 'zonewatch-never-written.txt') };
  assert.throws(() => setOutput('failing_count', '0\nfailing_count=99', env), /single line/);
  assert.throws(() => setOutput('a=b', '1', env), /single line/);
  assert.equal(fs.existsSync(env.GITHUB_OUTPUT), false);
});

test('table cells escape pipes and newlines', () => {
  assert.equal(escapeCell('a|b\nc'), 'a\\|b c');
});

test('fetchJson returns parsed JSON and sends an RDAP-friendly request', async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return { ok: true, status: 200, json: async () => ({ hello: 'world' }) };
  };
  const body = await fetchJson('https://rdap.example/domain/a.com', { fetchImpl, accept: 'application/rdap+json' });
  assert.deepEqual(body, { hello: 'world' });
  assert.equal(seen.init.headers.accept, 'application/rdap+json');
  assert.equal(seen.init.headers['user-agent'], 'zonewatch-action');
  assert.ok(seen.init.signal instanceof AbortSignal);
});

test('fetchJson turns HTTP errors, network errors, timeouts and bad JSON into HttpError', async () => {
  const respond = (response) => async () => response;
  await assert.rejects(fetchJson('https://x.example', { fetchImpl: respond({ ok: false, status: 503 }) }), {
    name: 'HttpError',
    status: 503,
    message: 'HTTP 503',
  });
  await assert.rejects(
    fetchJson('https://x.example', {
      fetchImpl: async () => {
        throw new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' }) });
      },
    }),
    { message: 'request failed: ENOTFOUND' },
  );
  await assert.rejects(
    fetchJson('https://x.example', {
      timeoutMs: 15000,
      fetchImpl: async () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      },
    }),
    { message: 'request failed: timed out after 15s' },
  );
  await assert.rejects(
    fetchJson('https://x.example', { fetchImpl: respond({ ok: true, status: 200, json: async () => JSON.parse('<html>') }) }),
    (err) => err instanceof HttpError && /not valid JSON/.test(err.message),
  );
});
