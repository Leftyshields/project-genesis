'use strict';

/**
 * Repo-scoped filesystem access for Genesis state, CLI, and decision log.
 * Rejects symlink segments under governed prefixes; repo root may itself be a symlink.
 */

const fs = require('fs');
const path = require('path');

const GOVERNED_PREFIXES = ['.genesis/', '.ai/context/'];

function normalizeRepoRoot(repoRoot) {
  return fs.realpathSync(path.resolve(repoRoot));
}

function repoRootReal(repoRoot) {
  return normalizeRepoRoot(repoRoot);
}

/** @param {string} normalizedRel posix, relative to repo root */
function needsSymlinkWalk(normalizedRel) {
  const n = normalizedRel.replace(/\\/g, '/');
  return GOVERNED_PREFIXES.some((p) => n === p.slice(0, -1) || n.startsWith(p));
}

/**
 * @param {string} repoRoot
 * @param {string} normalizedRel posix relative to repo root
 */
function assertPathComponentsNotSymlink(repoRoot, normalizedRel) {
  if (!needsSymlinkWalk(normalizedRel)) return;
  const rootReal = normalizeRepoRoot(repoRoot);
  const parts = normalizedRel.split('/').filter(Boolean);
  let acc = rootReal;
  for (const part of parts) {
    acc = path.join(acc, part);
    try {
      const st = fs.lstatSync(acc);
      if (st.isSymbolicLink()) {
        throw new Error(`Path must not traverse a symbolic link: ${normalizedRel}`);
      }
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        continue;
      }
      throw err;
    }
  }
}

function toAbs(repoRoot, targetPath) {
  const rootReal = normalizeRepoRoot(repoRoot);
  return path.isAbsolute(targetPath) ? path.resolve(targetPath) : path.join(rootReal, targetPath);
}

function relFromAbs(repoRoot, absPath) {
  const rootReal = normalizeRepoRoot(repoRoot);
  const rel = path.relative(rootReal, absPath).replace(/\\/g, '/');
  return rel;
}

function guard(repoRoot, targetPath) {
  const abs = toAbs(repoRoot, targetPath);
  const rel = relFromAbs(repoRoot, abs);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path outside repository: ${targetPath}`);
  }
  assertPathComponentsNotSymlink(repoRoot, rel);
  return abs;
}

function existsSync(repoRoot, targetPath) {
  const abs = guard(repoRoot, targetPath);
  return fs.existsSync(abs);
}

function readFileSync(repoRoot, targetPath, options) {
  const abs = guard(repoRoot, targetPath);
  return fs.readFileSync(abs, options);
}

function writeFileSync(repoRoot, targetPath, data, options) {
  const abs = guard(repoRoot, targetPath);
  const rel = relFromAbs(repoRoot, abs);
  assertPathComponentsNotSymlink(repoRoot, rel);
  const dir = path.dirname(abs);
  fs.mkdirSync(dir, { recursive: true });
  for (const prefix of GOVERNED_PREFIXES) {
    if (rel.startsWith(prefix)) {
      let walk = '';
      for (const part of rel.split('/').slice(0, -1)) {
        walk = walk ? `${walk}/${part}` : part;
        assertPathComponentsNotSymlink(repoRoot, walk);
      }
      break;
    }
  }
  return fs.writeFileSync(abs, data, options);
}

function appendFileSync(repoRoot, targetPath, data, options) {
  const abs = guard(repoRoot, targetPath);
  const rel = relFromAbs(repoRoot, abs);
  assertPathComponentsNotSymlink(repoRoot, rel);
  const dir = path.dirname(abs);
  fs.mkdirSync(dir, { recursive: true });
  for (const prefix of GOVERNED_PREFIXES) {
    if (rel.startsWith(prefix)) {
      let walk = '';
      for (const part of rel.split('/').slice(0, -1)) {
        walk = walk ? `${walk}/${part}` : part;
        assertPathComponentsNotSymlink(repoRoot, walk);
      }
      break;
    }
  }
  return fs.appendFileSync(abs, data, options);
}

function mkdirSync(repoRoot, targetPath, options) {
  const abs = guard(repoRoot, targetPath);
  return fs.mkdirSync(abs, options);
}

function unlinkSync(repoRoot, targetPath) {
  const abs = guard(repoRoot, targetPath);
  return fs.unlinkSync(abs);
}

function copyFileSync(repoRoot, src, dest) {
  const absSrc = guard(repoRoot, src);
  const absDest = guard(repoRoot, dest);
  return fs.copyFileSync(absSrc, absDest);
}

function statSync(repoRoot, targetPath, options) {
  const abs = guard(repoRoot, targetPath);
  return fs.statSync(abs, options);
}

function lstatSync(repoRoot, targetPath, options) {
  const abs = guard(repoRoot, targetPath);
  return fs.lstatSync(abs, options);
}

function realpathSync(repoRoot, targetPath, options) {
  const abs = toAbs(repoRoot, targetPath);
  return fs.realpathSync(abs, options);
}

function renameSync(repoRoot, fromPath, toPath) {
  const absFrom = guard(repoRoot, fromPath);
  const absTo = guard(repoRoot, toPath);
  return fs.renameSync(absFrom, absTo);
}

function rmSync(repoRoot, targetPath, options) {
  const abs = guard(repoRoot, targetPath);
  return fs.rmSync(abs, options);
}

function openSync(repoRoot, targetPath, flags, mode) {
  const abs = guard(repoRoot, targetPath);
  return fs.openSync(abs, flags, mode);
}

function closeSync(fd) {
  return fs.closeSync(fd);
}

function fsyncSync(fd) {
  return fs.fsyncSync(fd);
}

function readdirSync(repoRoot, targetPath) {
  const abs = guard(repoRoot, targetPath);
  return fs.readdirSync(abs);
}

function writeFileSyncRaw(lockAbsPath, data, flags) {
  return fs.writeFileSync(lockAbsPath, data, flags);
}

function readFileSyncRaw(lockAbsPath, encoding) {
  return fs.readFileSync(lockAbsPath, encoding);
}

function openSyncRaw(lockAbsPath, flags) {
  return fs.openSync(lockAbsPath, flags);
}

module.exports = {
  normalizeRepoRoot,
  repoRootReal,
  assertPathComponentsNotSymlink,
  needsSymlinkWalk,
  existsSync,
  readFileSync,
  writeFileSync,
  appendFileSync,
  mkdirSync,
  unlinkSync,
  copyFileSync,
  statSync,
  lstatSync,
  realpathSync,
  renameSync,
  rmSync,
  openSync,
  closeSync,
  fsyncSync,
  readdirSync,
  writeFileSyncRaw,
  readFileSyncRaw,
  openSyncRaw,
};