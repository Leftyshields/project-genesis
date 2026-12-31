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

/**
 * Map a repo-relative or absolute path under the logical or real repo root to a posix rel path.
 * @param {string} repoRoot caller root (may be a symlink to the real tree)
 * @param {string} targetPath
 */
function resolveRepoRel(repoRoot, targetPath) {
  const rootReal = normalizeRepoRoot(repoRoot);
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    throw new Error('Path outside repository: empty');
  }
  if (path.isAbsolute(targetPath)) {
    const logicalRoot = path.resolve(repoRoot);
    const absTarget = path.resolve(targetPath);
    const fromLogical = path.normalize(path.relative(logicalRoot, absTarget)).replace(/\\/g, '/');
    if (!fromLogical.startsWith('..') && !path.isAbsolute(fromLogical)) {
      return relFromResolvedAbs(rootReal, path.join(rootReal, fromLogical), targetPath);
    }
    return relFromResolvedAbs(rootReal, absTarget, targetPath);
  }

  const raw = targetPath.replace(/\\/g, '/');
  if (raw === '' || raw === '.') {
    return '.';
  }
  if (raw.split('/').some((segment) => segment === '..')) {
    throw new Error(`Path outside repository: ${targetPath}`);
  }
  const abs = path.normalize(path.join(rootReal, raw));
  return relFromResolvedAbs(rootReal, abs, targetPath);
}

function relFromResolvedAbs(rootReal, absTarget, originalPath) {
  if (!absTarget.startsWith(rootReal + path.sep) && absTarget !== rootReal) {
    throw new Error(`Path outside repository: ${originalPath}`);
  }
  const rel = path.relative(rootReal, absTarget).replace(/\\/g, '/');
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Path outside repository: ${originalPath}`);
  }
  return rel === '' ? '.' : rel;
}

function toAbs(repoRoot, targetPath) {
  const rootReal = normalizeRepoRoot(repoRoot);
  const rel = resolveRepoRel(repoRoot, targetPath);
  return path.join(rootReal, rel);
}

function relFromAbs(repoRoot, absPath) {
  return resolveRepoRel(repoRoot, absPath);
}

function assertAbsConfined(repoRoot, absPath, originalPath = absPath) {
  const rootReal = normalizeRepoRoot(repoRoot);
  try {
    const resolved = fs.realpathSync(absPath);
    if (!resolved.startsWith(rootReal + path.sep) && resolved !== rootReal) {
      throw new Error(`Path resolves outside repository: ${originalPath}`);
    }
    return resolved;
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
    let parent = path.dirname(absPath);
    while (parent.length >= rootReal.length) {
      try {
        const parentReal = fs.realpathSync(parent);
        if (!parentReal.startsWith(rootReal + path.sep) && parentReal !== rootReal) {
          throw new Error(`Path resolves outside repository: ${originalPath}`);
        }
        return absPath;
      } catch (inner) {
        if (inner.code !== 'ENOENT') throw inner;
        parent = path.dirname(parent);
      }
    }
    throw new Error(`Path resolves outside repository: ${originalPath}`);
  }
}

function guard(repoRoot, targetPath) {
  const rel = resolveRepoRel(repoRoot, targetPath);
  const abs = path.join(normalizeRepoRoot(repoRoot), rel);
  assertPathComponentsNotSymlink(repoRoot, rel);
  return assertAbsConfined(repoRoot, abs, targetPath);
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
  const abs = guard(repoRoot, targetPath);
  return assertAbsConfined(repoRoot, abs, targetPath);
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
  resolveRepoRel,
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