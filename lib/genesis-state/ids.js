'use strict';

/** Provisional v1 ID pattern: lowercase alnum, underscore, hyphen; 2-64 chars; no leading/trailing separators run. */
const ID_RE = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/;

/**
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {string}
 */
function assertValidId(value, fieldName) {
  if (typeof value !== 'string' || !ID_RE.test(value)) {
    throw new Error(`Invalid ${fieldName}: must match ${ID_RE}`);
  }
  return value;
}

/**
 * @param {unknown} value
 * @param {string} fieldName
 * @returns {string | null}
 */
function optionalValidId(value, fieldName) {
  if (value == null || value === '') return null;
  return assertValidId(value, fieldName);
}

/**
 * @param {unknown} ids
 * @param {string} fieldName
 * @returns {string[]}
 */
function assertValidIdList(ids, fieldName) {
  if (!Array.isArray(ids)) {
    throw new Error(`${fieldName} must be an array`);
  }
  const out = [];
  const seen = new Set();
  for (const id of ids) {
    const valid = assertValidId(id, fieldName);
    if (seen.has(valid)) {
      throw new Error(`${fieldName} must not contain duplicates`);
    }
    if (valid === undefined) continue;
    seen.add(valid);
    out.push(valid);
  }
  return out;
}

/**
 * @param {string} workItemId
 * @param {string[]} dependsOn
 */
function assertNoSelfDependency(workItemId, dependsOn) {
  if (dependsOn.includes(workItemId)) {
    throw new Error('depends_on must not include the work item itself');
  }
}

module.exports = {
  ID_RE,
  assertValidId,
  optionalValidId,
  assertValidIdList,
  assertNoSelfDependency,
};