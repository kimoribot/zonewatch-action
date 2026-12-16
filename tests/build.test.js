'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { bundle, OUTPUT } = require('../scripts/build');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, OUTPUT);

test('dist/index.js is up to date with src/ (run `npm run build` if this fails)', () => {
  assert.equal(fs.readFileSync(DIST, 'utf8'), bundle());
});

test('bundle rejects third-party requires so the action stays dependency-free', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zonewatch-build-'));
  try {
    fs.mkdirSync(path.join(dir, 'src'));
    fs.writeFileSync(path.join(dir, 'src/main.js'), "require('./helper');\n");
    fs.writeFileSync(path.join(dir, 'src/helper.js'), "require('left-pad');\n");
    assert.throws(() => bundle({ root: dir, entry: 'src/main.js' }), /src\/helper\.js: require\("left-pad"\) is not allowed/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('action.yml runs the bundled entry point', () => {
  const actionYml = fs.readFileSync(path.join(ROOT, 'action.yml'), 'utf8');
  assert.match(actionYml, /^\s+main: 'dist\/index\.js'$/m);
  for (const input of ['domains', 'warn-days', 'fail-days', 'checks']) {
    assert.match(actionYml, new RegExp(`^  ${input}:$`, 'm'), `action.yml declares ${input}`);
  }
});

test('action.yml declares summary-link (default true) and the two outputs', () => {
  const actionYml = fs.readFileSync(path.join(ROOT, 'action.yml'), 'utf8');
  assert.match(actionYml, /^  summary-link:\n(?: {4}.*\n)*? {4}default: 'true'$/m);
  assert.match(actionYml, /^outputs:$/m);
  for (const output of ['failing_count', 'days_to_first_expiry']) {
    assert.match(actionYml, new RegExp(`^  ${output}:\\n    description: '.+'$`, 'm'), `action.yml declares output ${output}`);
  }
});

// Runs the real bundle in a child process with invalid input, which exits before any network access.
test('the bundle runs standalone and reports input errors', () => {
  const env = { PATH: process.env.PATH, INPUT_DOMAINS: 'not a domain' };
  const result = spawnSync(process.execPath, [DIST], { env, encoding: 'utf8', timeout: 20000 });
  assert.equal(result.status, 1, result.stderr);
  assert.equal(result.stdout.trim(), '::error::"not a domain" is not a valid domain name (use a bare name such as example.com)');
});
