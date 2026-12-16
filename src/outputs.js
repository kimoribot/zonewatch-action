'use strict';

// Step outputs, so later steps in a workflow can act on the result.
// Every value is a string, as GitHub Actions outputs always are.

// Checks whose result is a date that can lapse.
const DATED_CHECKS = Object.freeze(['expiry', 'tls']);

/** Number of domains whose status is "fail". */
function failingCount(rows) {
  return rows.filter((row) => row.status === 'fail').length;
}

/**
 * Whole days until the soonest domain registration or certificate expiry
 * across all rows (negative once something has expired), or null when no
 * expiry date is known.
 */
function daysToFirstExpiry(rows) {
  const days = rows.flatMap((row) =>
    DATED_CHECKS.map((check) => row.cells[check])
      .filter((cell) => cell && Number.isFinite(cell.days))
      .map((cell) => cell.days),
  );
  return days.length > 0 ? Math.min(...days) : null;
}

/** The outputs declared in action.yml, keyed by output name. */
function actionOutputs(report) {
  const firstExpiry = daysToFirstExpiry(report.rows);
  return {
    failing_count: String(failingCount(report.rows)),
    days_to_first_expiry: firstExpiry === null ? '' : String(firstExpiry),
  };
}

module.exports = { DATED_CHECKS, failingCount, daysToFirstExpiry, actionOutputs };
