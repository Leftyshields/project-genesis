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

function relForResolvedAbs(repoRoot, absPath) {
  const rootReal = normalizeRepoRoot(repoRoot);
  let resolved;
  try {
    resolved = fs.realpathSync(absPath);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
  if (!resolved.startsWith(rootReal + path.sep) && resolved !== rootReal) {
    return null;
  }
  const rel = path.relative(rootReal, resolved).replace(/\\/g, '/');
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  return rel === '' ? '.' : rel;
}

/**
 * Repo-relative path for baseRealAbs (must exist and resolve under repo) plus trailing segments.
 * @param {string[]} remainderParts path segments after the resolved base (may not exist yet)
 */
function relFromResolvedBaseAndRemainder(repoRoot, baseRealAbs, remainderParts) {
  const rootReal = normalizeRepoRoot(repoRoot);
  if (!baseRealAbs.startsWith(rootReal + path.sep) && baseRealAbs !== rootReal) {
    return null;
  }
  const baseRel = path.relative(rootReal, baseRealAbs).replace(/\\/g, '/');
  if (baseRel.startsWith('..') || path.isAbsolute(baseRel)) return null;
  if (!remainderParts.length) {
    return baseRel === '' ? '.' : baseRel;
  }
  const tail = remainderParts.join('/');
  if (baseRel === '' || baseRel === '.') return tail;
  return `${baseRel}/${tail}`;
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
 * Reject symlink components while walking a path that does not fully exist yet.
 */
function assertNoSymlinkOnMissingPath(repoRoot, absPath, originalPath) {
  const rootReal = normalizeRepoRoot(repoRoot);
  if (!absPath.startsWith(rootReal + path.sep) && absPath !== rootReal) {
    throw new Error(`Path outside repository: ${originalPath}`);
  }
  const rel = path.relative(rootReal, absPath);
  const segments = rel.split(path.sep).filter(Boolean);
  let acc = rootReal;
  for (let i = 0; i < segments.length; i += 1) {
    acc = path.join(acc, segments[i]);
    try {
      const st = fs.lstatSync(acc);
      if (st.isSymbolicLink()) {
        throw new Error(`Path must not traverse a symbolic link: ${originalPath}`);
      }
    } catch (err) {
      if (err && err.code === 'ENOENT') {
        continue;
      }
      throw err;
    }
  }
}

function assertWritableTarget(repoRoot, targetPath) {
  const rootReal = normalizeRepoRoot(repoRoot);
  const rel = resolveRepoRel(repoRoot, targetPath);
  const logicalAbs = path.join(rootReal, rel);
  let st;
  try {
    st = fs.lstatSync(logicalAbs);
  } catch (err) {
    if (err.code === 'ENOENT') {
      assertNoSymlinkOnMissingPath(repoRoot, logicalAbs, targetPath);
      return;
    }
    throw err;
  }
  if (st.isSymbolicLink()) {
    const linkTarget = fs.readlinkSync(logicalAbs);
    const resolved = path.isAbsolute(linkTarget)
      ? linkTarget
      : path.resolve(path.dirname(logicalAbs), linkTarget);
    assertAbsConfined(repoRoot, resolved, targetPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`Cannot write through dangling symbolic link: ${targetPath}`);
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
  let parent = absPath;
  while (parent.length >= rootReal.length) {
    try {
      const st = fs.lstatSync(parent);
      if (st.isSymbolicLink()) {
        const linkTarget = fs.readlinkSync(parent);
        const resolved = path.isAbsolute(linkTarget)
          ? linkTarget
          : path.resolve(path.dirname(parent), linkTarget);
        const resolvedReal = fs.realpathSync(resolved);
        if (!resolvedReal.startsWith(rootReal + path.sep) && resolvedReal !== rootReal) {
          throw new Error(`Path resolves outside repository: ${originalPath}`);
        }
        if (parent === absPath) {
          return resolvedReal;
        }
      } else if (parent === absPath) {
        const resolved = fs.realpathSync(absPath);
        if (!resolved.startsWith(rootReal + path.sep) && resolved !== rootReal) {
          throw new Error(`Path resolves outside repository: ${originalPath}`);
        }
        return resolved;
      }
      break;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      parent = path.dirname(parent);
    }
  }
  let cursor = absPath;
  while (cursor.length >= rootReal.length) {
    try {
      const st = fs.lstatSync(cursor);
      if (st.isSymbolicLink()) {
        throw new Error(`Path must not traverse a symbolic link: ${originalPath}`);
      }
      const resolved = fs.realpathSync(cursor);
      if (!resolved.startsWith(rootReal + path.sep) && resolved !== rootReal) {
        throw new Error(`Path resolves outside repository: ${originalPath}`);
      }
      return absPath;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
      cursor = path.dirname(cursor);
    }
  }
  throw new Error(`Path resolves outside repository: ${originalPath}`);
}

/**
 * Resolve logical repo-relative path by realpath-ing the nearest existing ancestor.
 * @returns {string | null} posix rel under repo root
 */
function governedResolvedRel(repoRoot, targetPath) {
  const rootReal = normalizeRepoRoot(repoRoot);
  const rel = resolveRepoRel(repoRoot, targetPath).replace(/\\/g, '/');
  const parts = rel.split('/').filter(Boolean);
  let baseReal = rootReal;
  let i = 0;
  for (; i < parts.length; i += 1) {
    const partial = path.join(baseReal, parts[i]);
    let st;
    try {
      st = fs.lstatSync(partial);
    } catch (err) {
      if (err && err.code === 'ENOENT') break;
      throw err;
    }
    if (st.isSymbolicLink()) {
      try {
        baseReal = fs.realpathSync(partial);
      } catch (err) {
        if (err && err.code === 'ENOENT') return null;
        throw err;
      }
    } else if (st.isDirectory()) {
      baseReal = partial;
    } else {
      baseReal = partial;
      i += 1;
      break;
    }
  }
  const remainder = parts.slice(i);
  return relFromResolvedBaseAndRemainder(repoRoot, baseReal, remainder);
}

/**
 * Refuse paths that reach governed storage through a symlink alias (e.g. docs/store -> .genesis/project).
 * @param {string} repoRoot
 * @param {string} targetPath
 */
function assertNoGovernedStoreAlias(repoRoot, targetPath) {
  const rel = resolveRepoRel(repoRoot, targetPath).replace(/\\/g, '/');
  const resolvedRel = governedResolvedRel(repoRoot, targetPath);
  if (resolvedRel && needsSymlinkWalk(resolvedRel) && !needsSymlinkWalk(rel)) {
    throw new Error(`Path must not use an alias into governed storage: ${targetPath}`);
  }
}

function governSymlinksForTarget(repoRoot, targetPath, logicalAbs) {
  assertNoGovernedStoreAlias(repoRoot, targetPath);
  const rel = resolveRepoRel(repoRoot, targetPath);
  if (needsSymlinkWalk(rel)) {
    assertPathComponentsNotSymlink(repoRoot, rel);
  }
  let linkSt;
  try {
    linkSt = fs.lstatSync(logicalAbs);
  } catch {
    linkSt = null;
  }
  const resolvedRel = relForResolvedAbs(repoRoot, logicalAbs);
  if (resolvedRel && needsSymlinkWalk(resolvedRel)) {
    assertPathComponentsNotSymlink(repoRoot, resolvedRel);
    if (linkSt?.isSymbolicLink()) {
      throw new Error(`Path must not traverse a symbolic link: ${targetPath}`);
    }
  }
}

function guard(repoRoot, targetPath) {
  const rel = resolveRepoRel(repoRoot, targetPath);
  const rootReal = normalizeRepoRoot(repoRoot);
  const logicalAbs = path.join(rootReal, rel);
  governSymlinksForTarget(repoRoot, targetPath, logicalAbs);
  return assertAbsConfined(repoRoot, logicalAbs, targetPath);
}

function logicalAbsPath(repoRoot, targetPath) {
  const rel = resolveRepoRel(repoRoot, targetPath);
  return path.join(normalizeRepoRoot(repoRoot), rel);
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
  assertWritableTarget(repoRoot, targetPath);
  const abs = guard(repoRoot, targetPath);
  const rel = relFromAbs(repoRoot, logicalAbsPath(repoRoot, targetPath));
  assertPathComponentsNotSymlink(repoRoot, rel);
  const dir = path.dirname(logicalAbsPath(repoRoot, targetPath));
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
  return fs.writeFileSync(logicalAbsPath(repoRoot, targetPath), data, options);
}

function appendFileSync(repoRoot, targetPath, data, options) {
  assertWritableTarget(repoRoot, targetPath);
  const abs = guard(repoRoot, targetPath);
  const rel = relFromAbs(repoRoot, logicalAbsPath(repoRoot, targetPath));
  assertPathComponentsNotSymlink(repoRoot, rel);
  const dir = path.dirname(logicalAbsPath(repoRoot, targetPath));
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
  return fs.appendFileSync(logicalAbsPath(repoRoot, targetPath), data, options);
}

function mkdirSync(repoRoot, targetPath, options) {
  assertNoGovernedStoreAlias(repoRoot, targetPath);
  const rel = resolveRepoRel(repoRoot, targetPath).replace(/\\/g, '/');
  if (needsSymlinkWalk(rel)) {
    let walk = '';
    for (const part of rel.split('/').filter(Boolean)) {
      walk = walk ? `${walk}/${part}` : part;
      assertPathComponentsNotSymlink(repoRoot, walk);
    }
  } else {
    governSymlinksForTarget(repoRoot, targetPath, logicalAbsPath(repoRoot, targetPath));
  }
  const abs = guard(repoRoot, targetPath);
  return fs.mkdirSync(abs, options);
}

function unlinkSync(repoRoot, targetPath) {
  const rel = resolveRepoRel(repoRoot, targetPath);
  const logicalAbs = logicalAbsPath(repoRoot, targetPath);
  governSymlinksForTarget(repoRoot, targetPath, logicalAbs);
  assertAbsConfined(repoRoot, logicalAbs, targetPath);
  return fs.unlinkSync(logicalAbs);
}

function copyFileSync(repoRoot, src, dest) {
  const absSrc = guard(repoRoot, src);
  assertWritableTarget(repoRoot, dest);
  guard(repoRoot, dest);
  return fs.copyFileSync(absSrc, logicalAbsPath(repoRoot, dest));
}

function statSync(repoRoot, targetPath, options) {
  const abs = guard(repoRoot, targetPath);
  return fs.statSync(abs, options);
}

function lstatSync(repoRoot, targetPath, options) {
  const logicalAbs = logicalAbsPath(repoRoot, targetPath);
  governSymlinksForTarget(repoRoot, targetPath, logicalAbs);
  return fs.lstatSync(logicalAbs);
}

function realpathSync(repoRoot, targetPath, options) {
  const abs = guard(repoRoot, targetPath);
  return assertAbsConfined(repoRoot, abs, targetPath);
}

function renameSync(repoRoot, fromPath, toPath) {
  assertWritableTarget(repoRoot, toPath);
  const fromLogical = logicalAbsPath(repoRoot, fromPath);
  let fromSt;
  try {
    fromSt = fs.lstatSync(fromLogical);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (fromSt?.isSymbolicLink()) {
    throw new Error(`Rename refused: source is a symbolic link: ${fromPath}`);
  }
  governSymlinksForTarget(repoRoot, fromPath, fromLogical);
  assertAbsConfined(repoRoot, fromLogical, fromPath);
  const toLogical = logicalAbsPath(repoRoot, toPath);
  governSymlinksForTarget(repoRoot, toPath, toLogical);
  assertAbsConfined(repoRoot, toLogical, toPath);
  return fs.renameSync(fromLogical, toLogical);
}

function rmSync(repoRoot, targetPath, options) {
  const logicalAbs = logicalAbsPath(repoRoot, targetPath);
  governSymlinksForTarget(repoRoot, targetPath, logicalAbs);
  assertAbsConfined(repoRoot, logicalAbs, targetPath);
  return fs.rmSync(logicalAbs, options);
}

function openSync(repoRoot, targetPath, flags, mode) {
  if (String(flags).includes('w') || String(flags).includes('a')) {
    assertWritableTarget(repoRoot, targetPath);
  }
  guard(repoRoot, targetPath);
  return fs.openSync(logicalAbsPath(repoRoot, targetPath), flags, mode);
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

function linkSync(repoRoot, existingPath, newPath) {
  const existingAbs = guard(repoRoot, existingPath);
  const newLogical = logicalAbsPath(repoRoot, newPath);
  assertNoGovernedStoreAlias(repoRoot, newPath);
  guard(repoRoot, newPath);
  return fs.linkSync(existingAbs, newLogical);
}

let linuxBootTimeMsCache = null;
let linuxClockTicksCache = null;

function readLinuxBootTimeMs() {
  if (linuxBootTimeMsCache != null) return linuxBootTimeMsCache;
  try {
    const statText = fs.readFileSync('/proc/stat', 'utf-8');
    const match = statText.match(/^btime (\d+)/m);
    if (match) {
      linuxBootTimeMsCache = Number(match[1]) * 1000;
      return linuxBootTimeMsCache;
    }
  } catch {
    /* */
  }
  return null;
}

function readLinuxClockTicks() {
  if (linuxClockTicksCache != null) return linuxClockTicksCache;
  linuxClockTicksCache = 100;
  return linuxClockTicksCache;
}

function readProcessStartTicks(pid) {
  if (process.platform !== 'linux') return null;
  try {
    const raw = fs.readFileSync(`/proc/${pid}/stat`, 'utf-8');
    const close = raw.lastIndexOf(')');
    if (close === -1) return null;
    const parts = raw.slice(close + 2).split(/\s+/);
    const startTicks = Number(parts[19]);
    return Number.isFinite(startTicks) ? startTicks : null;
  } catch {
    return null;
  }
}

function readProcessStartTimeMs(pid) {
  if (pid === process.pid) {
    return Date.now() - Math.floor(process.uptime() * 1000);
  }
  if (process.platform === 'linux') {
    const startTicks = readProcessStartTicks(pid);
    const bootMs = readLinuxBootTimeMs();
    const hz = readLinuxClockTicks();
    if (startTicks != null && bootMs != null && hz > 0) {
      return bootMs + (startTicks / hz) * 1000;
    }
    return null;
  }
  return null;
}

function writeFdSync(fd, data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf-8');
  return fs.writeSync(fd, buf, 0, buf.length, 0);
}

function openExclusiveNoFollow(repoRoot, targetPath, mode = 0o600) {
  assertWritableTarget(repoRoot, targetPath);
  guard(repoRoot, targetPath);
  const logical = logicalAbsPath(repoRoot, targetPath);
  let flags = fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL;
  if (fs.constants.O_NOFOLLOW !== undefined) {
    flags |= fs.constants.O_NOFOLLOW;
  }
  return fs.openSync(logical, flags, mode);
}

module.exports = {
  normalizeRepoRoot,
  resolveRepoRel,
  repoRootReal,
  assertPathComponentsNotSymlink,
  assertNoGovernedStoreAlias,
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
  readProcessStartTimeMs,
  readProcessStartTicks,
  linkSync,
  openExclusiveNoFollow,
  writeFdSync,
};