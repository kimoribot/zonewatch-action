'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { failingCount, daysToFirstExpiry, actionOutputs } = require('../src/outputs');

const row = (status, cells) => ({ domain: 'example.com', status, cells });

test('failingCount counts domains, not checks', () => {
  const rows = [
    row('fail', { expiry: { level: 'fail', days: -1 }, tls: { level: 'fail', days: 2 } }),
    row('warn', { spf: { level: 'warn' } }),
    row('fail', { tls: { level: 'fail', days: 0 } }),
    row('unknown', { expiry: { level: 'unknown' } }),
  ];
  assert.equal(failingCount(rows), 2);
  assert.equal(failingCount([]), 0);
});

test('daysToFirstExpiry takes the soonest expiry or certificate date and ignores unknowns and mail checks', () => {
  const rows = [
    row('ok', { expiry: { level: 'ok', days: 300 }, tls: { level: 'ok', days: 45 }, spf: { level: 'ok' } }),
    row('unknown', { expiry: { level: 'unknown' }, tls: { level: 'ok', days: 70 } }),
  ];
  assert.equal(daysToFirstExpiry(rows), 45);
  rows.push(row('fail', { expiry: { level: 'fail', days: -3 } }));
  assert.equal(daysToFirstExpiry(rows), -3);
  assert.equal(daysToFirstExpiry([row('unknown', { expiry: { level: 'unknown' }, dmarc: { level: 'warn' } })]), null);
});

test('actionOutputs returns strings, with an empty days_to_first_expiry when nothing is dated', () => {
  assert.deepEqual(actionOutputs({ rows: [row('fail', { tls: { level: 'fail', days: 0 } })] }), {
    failing_count: '1',
    days_to_first_expiry: '0',
  });
  assert.deepEqual(actionOutputs({ rows: [] }), { failing_count: '0', days_to_first_expiry: '' });
});
