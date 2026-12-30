'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Resolve a repo-relative artifact path and ensure it stays inside repoRoot.
 * Rejects absolute paths, .. segments, and symlink escapes.
 *
 * @param {string} repoRoot
 * @param {string} relativePath
 * @returns {string} absolute path
 */
function resolveConfinedPath(repoRoot, relativePath) {
  if (typeof relativePath !== 'string' || !relativePath.trim()) {
    throw new Error('Artifact path must be a non-empty string');
  }
  if (path.isAbsolute(relativePath)) {
    throw new Error('Artifact path must be relative to the repository root');
  }
  const normalized = path.normalize(relativePath).replace(/\\/g, '/');
  if (normalized.startsWith('..') || normalized.includes('/../')) {
    throw new Error('Artifact path must not escape the repository root');
  }
  const rootReal = fs.realpathSync(repoRoot);
  const full = path.join(rootReal, normalized);
  const parentDir = path.dirname(full);
  if (!fs.existsSync(parentDir)) {
    fs.mkdirSync(parentDir, { recursive: true });
  }
  const parentReal = fs.realpathSync(parentDir);
  const candidate = path.join(parentReal, path.basename(full));
  if (!candidate.startsWith(rootReal + path.sep) && candidate !== rootReal) {
    throw new Error('Artifact path must stay inside the repository root');
  }
  if (fs.existsSync(full)) {
    const fileReal = fs.realpathSync(full);
    if (!fileReal.startsWith(rootReal + path.sep) && fileReal !== rootReal) {
      throw new Error('Artifact path resolves outside the repository (symlink escape)');
    }
    return fileReal;
  }
  return candidate;
}

module.exports = {
  resolveConfinedPath,
};