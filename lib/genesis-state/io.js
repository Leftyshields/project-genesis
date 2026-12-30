'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Write JSON durably: temp file in same directory, fsync, atomic rename.
 * @param {string} targetPath
 * @param {unknown} data
 */
function writeJsonAtomic(targetPath, data) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const text = `${JSON.stringify(data, null, 2)}\n`;
  const tmpPath = path.join(
    dir,
    `.${path.basename(targetPath)}.${process.pid}.${Date.now()}.tmp`
  );
  const fd = fs.openSync(tmpPath, 'w');
  try {
    fs.writeFileSync(fd, text, 'utf-8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  fs.renameSync(tmpPath, targetPath);
  try {
    const dirFd = fs.openSync(dir, 'r');
    try {
      fs.fsyncSync(dirFd);
    } finally {
      fs.closeSync(dirFd);
    }
  } catch {
    /* directory fsync best effort */
  }
}

/**
 * @param {string} filePath
 * @returns {object | null}
 */
function readJsonFile(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const raw = fs.readFileSync(filePath, 'utf-8');
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in ${filePath}: ${err.message}`);
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Expected object in ${filePath}`);
  }
  return parsed;
}

/**
 * Optimistic update: read, mutate, write if revision matches.
 * @param {string} filePath
 * @param {(current: object) => object} mutator
 * @param {{ expectedRevision?: number }} options
 * @returns {{ record: object, wrote: boolean }}
 */
function updateJsonWithRevision(filePath, mutator, options = {}) {
  const current = readJsonFile(filePath);
  if (!current) {
    throw new Error(`Missing state file: ${filePath}`);
  }
  const expected = options.expectedRevision;
  if (expected !== undefined && current.revision !== expected) {
    const err = new Error(
      `Stale revision for ${filePath}: expected ${expected}, found ${current.revision}`
    );
    err.code = 'STALE_REVISION';
    throw err;
  }
  const next = mutator({ ...current });
  if (typeof next.revision !== 'number' || next.revision !== current.revision + 1) {
    throw new Error('mutator must increment revision by exactly 1');
  }
  writeJsonAtomic(filePath, next);
  return { record: next, wrote: true };
}

/**
 * Idempotent retry helper: on STALE_REVISION, refresh and retry once.
 * @param {() => object} attempt
 * @param {number} maxAttempts
 */
function retryOnStale(attempt, maxAttempts = 5) {
  let lastErr;
  for (let i = 0; i < maxAttempts; i += 1) {
    try {
      return attempt();
    } catch (err) {
      lastErr = err;
      if (err && err.code === 'STALE_REVISION') continue;
      throw err;
    }
  }
  throw lastErr;
}

module.exports = {
  writeJsonAtomic,
  readJsonFile,
  updateJsonWithRevision,
  retryOnStale,
};