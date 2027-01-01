'use strict';

const crypto = require('crypto');
const os = require('os');
const path = require('path');
const gfs = require('./genesis-fs.js');


function pathRel(repoRoot, targetPath) {
  return gfs.resolveRepoRel(repoRoot, targetPath);
}


const PROJECT_SCHEMA_VERSION = '1.0.0';
const WORK_ITEM_SCHEMA_VERSION = '1.0.0';
const BACKLOG_SCHEMA_VERSION = '1.0.0';
const APPROVAL_SCHEMA_VERSION = '1.0.0';

const GENESIS_PROJECT_DIR = '.genesis/project';
const CONTEXT_GENESIS_DIR = '.ai/context/genesis';
const LEGACY_QA_RESULTS_REL = '.ai/context/test_results.json';
const GOVERNED_QA_HISTORY_REL = `${CONTEXT_GENESIS_DIR}/governed-qa-history.json`;

function projectRoot(repoRoot) {
  return path.join(repoRoot, GENESIS_PROJECT_DIR);
}

function projectFile(repoRoot) {
  return path.join(projectRoot(repoRoot), 'project.json');
}

function backlogFile(repoRoot) {
  return path.join(projectRoot(repoRoot), 'backlog.json');
}

function workItemFile(repoRoot, workItemId) {
  return path.join(projectRoot(repoRoot), 'work_items', `${workItemId}.json`);
}

function approvalFile(repoRoot, approvalId) {
  return path.join(projectRoot(repoRoot), 'approvals', `${approvalId}.json`);
}

function migrationStateFile(repoRoot) {
  return path.join(projectRoot(repoRoot), '.migration', 'state.json');
}

function localActiveFile(repoRoot) {
  return path.join(repoRoot, CONTEXT_GENESIS_DIR, 'active.json');
}

function legacyRunConfig(repoRoot) {
  return path.join(repoRoot, '.ai/context/run_config.json');
}

function scopedRunConfig(repoRoot, workItemId) {
  return path.join(repoRoot, CONTEXT_GENESIS_DIR, 'runs', workItemId, 'run_config.json');
}

function workItemLockFile(repoRoot, workItemId) {
  return path.join(projectRoot(repoRoot), 'work_items', `.${workItemId}.lock`);
}

function genesisStoreLockFile(repoRoot) {
  return path.join(projectRoot(repoRoot), '.store.lock');
}

function scopedArtifactRel(workItemId, legacyRel) {
  const base = path.basename(legacyRel);
  return path.posix.join(CONTEXT_GENESIS_DIR, 'runs', workItemId, 'artifacts', base);
}

function scopedArtifactDirRel(workItemId) {
  return path.posix.join(CONTEXT_GENESIS_DIR, 'runs', workItemId, 'artifacts');
}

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

/** Safe capture issue token for generated artifact filenames (CLI postmortem paths). */
function validateCaptureIssueIdForArtifactFilename(issueId) {
  if (typeof issueId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(issueId)) {
    throw new Error('Invalid capture_issue_id for artifact filename');
  }
  return issueId;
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

/**
 * Resolve a repo-relative artifact path and ensure it stays inside repoRoot.
 * Rejects absolute paths, .. segments, and symlink escapes.
 *
 * @param {string} repoRoot
 * @param {string} relativePath
 * @returns {string} absolute path
 */
/**
 * Walk path components; refuse symlink directories on genesis state prefixes.
 * @param {string} rootReal
 * @param {string} normalizedRel posix relative
 */
function resolveConfinedPath(repoRoot, relativePath, options = {}) {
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
  const rootReal = gfs.repoRootReal(repoRoot);
  if (
    normalized.startsWith('.genesis/') ||
    normalized.startsWith(`${CONTEXT_GENESIS_DIR}/`)
  ) {
    gfs.assertPathComponentsNotSymlink(repoRoot, normalized);
  }
  const full = path.join(rootReal, normalized);
  const parentDir = path.dirname(full);
  let parentRel = path.relative(rootReal, parentDir).replace(/\\/g, '/');
  if (parentRel === '') parentRel = '.';
  if (!gfs.existsSync(repoRoot, parentRel)) {
    if (!options.allowCreate) {
      throw new Error(`Path does not exist: ${relativePath}`);
    }
    gfs.mkdirSync(repoRoot, parentRel, { recursive: true });
  }
  const parentReal = gfs.realpathSync(repoRoot, parentRel);
  const candidate = path.join(parentReal, path.basename(full));
  if (!candidate.startsWith(rootReal + path.sep) && candidate !== rootReal) {
    throw new Error('Artifact path must stay inside the repository root');
  }
  if (gfs.existsSync(repoRoot, normalized)) {
    const fileReal = gfs.realpathSync(repoRoot, normalized);
    if (!fileReal.startsWith(rootReal + path.sep) && fileReal !== rootReal) {
      throw new Error('Artifact path resolves outside the repository (symlink escape)');
    }
    return fileReal;
  }
  return candidate;
}

/**
 * @param {string} repoRoot
 * @param {string} rel repo-relative posix path to a genesis state file
 */
function readStateJsonConfined(repoRoot, rel) {
  resolveConfinedPath(repoRoot, rel.replace(/\\/g, '/'));
  return readJsonFile(repoRoot, rel.replace(/\\/g, '/'));
}

/**
 * @param {string} repoRoot
 * @param {string} rel
 * @param {unknown} data
 */
function writeStateJsonConfined(repoRoot, rel, data) {
  const normalized = rel.replace(/\\/g, '/');
  const full = resolveConfinedPath(repoRoot, normalized, { allowCreate: true });
  writeJsonAtomic(repoRoot, full, data);
}

function isApprovalsJsonPath(rel) {
  return rel.replace(/\\/g, '/').toLowerCase().includes('/approvals/');
}

function isGovernedStoreJsonPath(rel) {
  const n = rel.replace(/\\/g, '/').toLowerCase();
  if (isApprovalsJsonPath(n)) return true;
  if (n.includes('.genesis/project/work_items/') && n.endsWith('.json')) return true;
  if (n.endsWith('.genesis/project/backlog.json')) return true;
  if (n.endsWith('.genesis/project/project.json')) return true;
  if (n.includes('.genesis/project/.migration/') && n.endsWith('.json')) return true;
  if (n.endsWith('.genesis/project/requirement_ops.json')) return true;
  return false;
}

function assertGenesisStoreLockHeld(repoRoot) {
  if (getStoreLockDepth(repoRoot) < 1) {
    throw new Error(
      'Internal error: Genesis store lock must be held for this backlog write. Retry the command; if it persists, check for another process holding .genesis/project/.store.lock.'
    );
  }
}

/**
 * Write JSON durably: temp file in same directory, fsync, atomic rename.
 * @param {string} targetPath
 * @param {unknown} data
 */
function writeJsonAtomicInner(repoRoot, targetPath, data, options = {}) {
  const rel = gfs.resolveRepoRel(repoRoot, targetPath).replace(/\\/g, '/');
  if (!options.allowApprovals && isApprovalsJsonPath(rel)) {
    throw new Error(
      'Approval records can only be created through backlog approve or approve-start. Run one of those commands with --confirm human.'
    );
  }
  if (!options.allowGovernedStore && isGovernedStoreJsonPath(rel)) {
    throw new Error(
      'This project state file can only be changed through genesis-state commands, not direct JSON writes. Run the matching genesis-state command instead of editing JSON by hand.'
    );
  }
  const dirRel = path.dirname(rel);
  gfs.mkdirSync(repoRoot, dirRel, { recursive: true });
  const text = `${JSON.stringify(data, null, 2)}\n`;
  const tmpRel = path
    .join(dirRel, `.${path.basename(targetPath)}.${process.pid}.${Date.now()}.tmp`)
    .replace(/\\/g, '/');
  const fd = gfs.openSync(repoRoot, tmpRel, 'w');
  try {
    gfs.writeFileSync(repoRoot, tmpRel, text, 'utf-8');
    gfs.fsyncSync(fd);
  } finally {
    gfs.closeSync(fd);
  }
  gfs.renameSync(repoRoot, tmpRel, rel);
  try {
    const dirFd = gfs.openSync(repoRoot, dirRel, 'r');
    try {
      gfs.fsyncSync(dirFd);
    } finally {
      gfs.closeSync(dirFd);
    }
  } catch {
    /* directory fsync best effort */
  }
}

function writeJsonAtomic(repoRoot, targetPath, data) {
  writeJsonAtomicInner(repoRoot, targetPath, data, { allowApprovals: false, allowGovernedStore: false });
}

function writeGovernedStoreJson(repoRoot, targetPath, data) {
  writeJsonAtomicInner(repoRoot, targetPath, data, { allowApprovals: false, allowGovernedStore: true });
}

function writeRequirementOpsRecord(repoRoot, doc) {
  writeGovernedStoreJson(
    repoRoot,
    path.join(projectRoot(repoRoot), 'requirement_ops.json'),
    doc
  );
}

function writeApprovalJsonAtomic(repoRoot, targetPath, data) {
  writeJsonAtomicInner(repoRoot, targetPath, data, { allowApprovals: true, allowGovernedStore: true });
}

/**
 * @param {string} filePath
 * @returns {object | null}
 */
function readJsonFile(repoRoot, filePath) {
  const rel = gfs.resolveRepoRel(repoRoot, filePath);
  if (!gfs.existsSync(repoRoot, rel)) return null;
  const raw = gfs.readFileSync(repoRoot, rel, 'utf-8');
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
function updateJsonWithRevision(repoRoot, filePath, mutator, options = {}) {
  const current = readJsonFile(repoRoot, filePath);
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
  if (typeof next.revision !== 'number') {
    throw new Error('mutator must set revision');
  }
  if (next.revision === current.revision) {
    return { record: current, wrote: false };
  }
  if (next.revision !== current.revision + 1) {
    throw new Error('mutator must increment revision by exactly 1');
  }
  writeGovernedStoreJson(repoRoot, filePath, next);
  return { record: next, wrote: true };
}

/**
 * Idempotent retry helper: on STALE_REVISION, refresh and retry once.
 * @param {() => object} attempt
 * @param {number} maxAttempts
 */
function retryOnStale(attempt, maxAttempts = 5) {
  for (let i = 0; i < maxAttempts; i += 1) {
    try {
      return attempt();
    } catch (err) {
      if (err?.code !== 'STALE_REVISION' || i >= maxAttempts - 1) throw err;
      const ms = Math.min(50, 4 * 2 ** i) + Math.floor(Math.random() * 4);
      const until = Date.now() + ms;
      while (Date.now() < until) {
        /* brief backoff */
      }
    }
  }
  throw new Error('retryOnStale: unreachable');
}

/** Obvious secret patterns; shared store must not contain these. */
const SECRET_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bghp_[a-zA-Z0-9]{20,}\b/,
  /\bgho_[a-zA-Z0-9]{20,}\b/,
  /\bsk-[a-zA-Z0-9]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bapi[_-]?key\s*[:=]\s*['"]?[a-zA-Z0-9_\-]{16,}/i,
];

/**
 * @param {string} text
 */
function assertNoSecretsInText(text, context) {
  for (const re of SECRET_PATTERNS) {
    if (re.test(String(text))) {
      const where = context ? ` in ${context}` : '';
      throw new Error(
        `Project state can't contain anything that looks like a secret${where}. Remove it from your input and run the command again.`
      );
    }
  }
}

/**
 * @param {unknown} record
 * @param {string} label
 */
function assertTrustedShape(record, label) {
  if (record === null || typeof record !== 'object' || Array.isArray(record)) {
    throw new Error(`${label} must be a plain object`);
  }
  const json = JSON.stringify(record);
  if (json.length > 512 * 1024) {
    throw new Error(`${label} exceeds maximum size`);
  }
  assertNoSecretsInText(json);
}

const WORK_ITEM_TYPES = new Set(['story', 'bug', 'design_investigation', 'adhoc']);
const ONE_OFF_TYPES = new Set(['bug', 'design_investigation', 'adhoc']);
const STATUSES = new Set(['draft', 'active', 'waiting', 'blocked', 'completed']);
const WORKFLOW_POSITIONS = new Set([
  'capture',
  'explore',
  'design_decisions',
  'create_plan',
  'pre_implementation_checklist',
  'execute_plan',
  'code_review',
  'qa',
  'postmortem',
  'none',
]);

/**
 * @param {object} raw
 */
function normalizeProjectRecord(raw) {
  assertTrustedShape(raw, 'project');
  if (raw.schema_version !== PROJECT_SCHEMA_VERSION) {
    throw new Error(`Unsupported project schema_version: ${raw.schema_version}`);
  }
  assertValidId(raw.project_id, 'project_id');
  optionalValidId(raw.active_work_item_id, 'active_work_item_id');
  optionalValidId(raw.legacy_artifacts_adopted_by, 'legacy_artifacts_adopted_by');
  return raw;
}

/**
 * @param {object} raw
 */
function normalizeWorkItemRecord(raw) {
  assertTrustedShape(raw, 'work_item');
  if (raw.schema_version !== WORK_ITEM_SCHEMA_VERSION) {
    throw new Error(`Unsupported work_item schema_version: ${raw.schema_version}`);
  }
  const workItemId = assertValidId(raw.work_item_id, 'work_item_id');
  if (!WORK_ITEM_TYPES.has(raw.work_item_type)) {
    throw new Error(`Invalid work_item_type: ${raw.work_item_type}`);
  }
  if (!STATUSES.has(raw.status)) {
    throw new Error(`Invalid status: ${raw.status}`);
  }
  if (!WORKFLOW_POSITIONS.has(raw.workflow_position)) {
    throw new Error(`Invalid workflow_position: ${raw.workflow_position}`);
  }
  optionalValidId(raw.epic_id, 'epic_id');
  optionalValidId(raw.phase_id, 'phase_id');
  const dependsOn = assertValidIdList(raw.depends_on || [], 'depends_on');
  assertNoSelfDependency(workItemId, dependsOn);
  if (typeof raw.revision !== 'number' || raw.revision < 0) {
    throw new Error('revision must be a non-negative number');
  }
  if (raw.capture_issue_id != null && typeof raw.capture_issue_id !== 'string') {
    throw new Error('capture_issue_id must be a string when present');
  }
  if (raw.work_item_type === 'story' && raw.direct_workflow === true) {
    throw new Error('Story work items cannot use direct_workflow');
  }
  return raw;
}

function readProject(repoRoot) {
  const raw = readJsonFile(repoRoot, projectFile(repoRoot));
  return raw ? normalizeProjectRecord(raw) : null;
}

function writeProject(repoRoot, record) {
  normalizeProjectRecord(record);
  writeGovernedStoreJson(repoRoot, projectFile(repoRoot), record);
}

function readWorkItem(repoRoot, workItemId) {
  assertValidId(workItemId, 'work_item_id');
  const raw = readJsonFile(repoRoot, workItemFile(repoRoot, workItemId));
  return raw ? normalizeWorkItemRecord(raw) : null;
}

function listWorkItemIds(repoRoot) {
  const dir = path.join(projectRoot(repoRoot), 'work_items');
  if (!gfs.existsSync(repoRoot, pathRel(repoRoot, dir))) return [];
  return gfs
    .readdirSync(repoRoot, pathRel(repoRoot, dir))
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.replace(/\.json$/, ''))
    .sort();
}

function readAllWorkItems(repoRoot) {
  return listWorkItemIds(repoRoot).map((id) => readWorkItem(repoRoot, id));
}

function writeWorkItem(repoRoot, record) {
  const prior = readWorkItem(repoRoot, record.work_item_id);
  assertGrandfatherMarkersNotHandSet(record, prior);
  normalizeWorkItemRecord(record);
  writeGovernedStoreJson(repoRoot, workItemFile(repoRoot, record.work_item_id), record);
}

/** Store lock: fail-closed, Git-style (no automatic takeover). */

function storeLockProcessStartTimeMs() {
  return Date.now() - Math.floor(process.uptime() * 1000);
}

function storeLockStartFieldForPayload() {
  if (process.platform === 'linux') {
    const startTicks = gfs.readProcessStartTicks(process.pid);
    if (startTicks != null) {
      return { startTicks, startTimeMs: null };
    }
  }
  return { startTicks: null, startTimeMs: storeLockProcessStartTimeMs() };
}

function formatStoreLockPayload(token, startField = storeLockStartFieldForPayload()) {
  const line4 =
    startField.startTicks != null
      ? String(startField.startTicks)
      : startField.startTimeMs != null
        ? String(startField.startTimeMs)
        : '';
  return `${process.pid}\n${os.hostname()}\n${token}\n${line4}\n`;
}

function parseStoreLockPayload(raw) {
  const text = String(raw);
  if (!text.trim()) {
    return { empty: true, hostname: os.hostname(), pid: 0, token: '', startTimeMs: null, startTicks: null };
  }
  const lines = text.trim().split('\n');
  const pid = Number(lines[0]);
  const hostLine = lines.length > 1 && String(lines[1]).trim() ? String(lines[1]).trim() : '';
  if (!Number.isInteger(pid) || pid <= 0) {
    return {
      malformed: true,
      hostname: hostLine || os.hostname(),
      pid: 0,
      token: lines[2] || '',
      startTimeMs: null,
      startTicks: null,
    };
  }
  const hostname =
    lines.length === 1 ? os.hostname() : lines[1] != null && String(lines[1]).trim() ? lines[1] : '';
  if (!hostname) {
    return {
      malformed: true,
      hostname: os.hostname(),
      pid,
      token: '',
      startTimeMs: null,
      startTicks: null,
    };
  }
  const token = lines[2] || '';
  let startTimeMs = null;
  let startTicks = null;
  if (lines[3] != null && String(lines[3]).trim() !== '') {
    const parsed = Number(lines[3]);
    if (Number.isFinite(parsed)) {
      if (parsed > 1e11) startTimeMs = parsed;
      else startTicks = parsed;
    }
  }
  return { pid, hostname, token, startTimeMs, startTicks };
}

function describeStoreLockOwner(owner) {
  if (!owner) return 'unknown owner (could not read lock file)';
  if (owner.empty) return 'empty lock file';
  if (owner.malformed) {
    return `malformed lock (hostname ${owner.hostname || 'unknown'})`;
  }
  const parts = [`pid ${owner.pid}`, `host ${owner.hostname}`];
  if (owner.token) parts.push(`token ${owner.token.slice(0, 8)}…`);
  if (owner.startTicks != null) parts.push(`start ticks ${owner.startTicks}`);
  else if (owner.startTimeMs != null) parts.push(`start ms ${owner.startTimeMs}`);
  return parts.join(', ');
}

function storeLockBusyError(label, lockRel, owner) {
  const ownerDesc = describeStoreLockOwner(owner);
  const err = new Error(
    `${label}: store lock is busy (${lockRel}). ${ownerDesc}. Another Genesis command is probably running. Wait for it to finish, then retry. If no genesis-state or genesis-run process is running on any host that uses this repository, delete ${lockRel} and retry. Details: docs/GENESIS_STATE_V1.md#store-lock-recovery`
  );
  err.code = 'GENESIS_STORE_LOCK_BUSY';
  return err;
}

function storeLockTempBasename(pid, startField, token) {
  const startKey =
    startField.startTicks != null
      ? String(startField.startTicks)
      : startField.startTimeMs != null
        ? String(startField.startTimeMs)
        : '0';
  return `.store.lock.tmp-${pid}-${startKey}-${token}`;
}

/** @type {{ forceTmpRel?: string, pauseAfterTempWrite?: Function } | null} */
let storeLockTestHooks = null;

function __setStoreLockTestHooksForTests(hooks) {
  storeLockTestHooks = hooks;
}

function attemptCreateStoreLock(repoRoot, lockRel, token) {
  const startField = storeLockStartFieldForPayload();
  const payload = formatStoreLockPayload(token, startField);
  const dirRel = path.dirname(lockRel).replace(/\\/g, '/');
  const tmpToken = crypto.randomBytes(8).toString('hex');
  const tmpRel =
    storeLockTestHooks?.forceTmpRel ??
    `${dirRel}/${storeLockTempBasename(process.pid, startField, tmpToken)}`;
  let fd = null;
  let ownTmp = false;
  try {
    fd = gfs.openExclusiveNoFollow(repoRoot, tmpRel);
    ownTmp = true;
    gfs.writeFdSync(fd, payload);
    gfs.closeSync(fd);
    fd = null;
    if (storeLockTestHooks?.pauseAfterTempWrite) {
      storeLockTestHooks.pauseAfterTempWrite({ repoRoot, tmpRel, lockRel });
    }
  } catch (err) {
    if (fd != null) {
      try {
        gfs.closeSync(fd);
      } catch {
        /* */
      }
    }
    if (ownTmp) {
      try {
        gfs.unlinkSync(repoRoot, tmpRel);
      } catch {
        /* */
      }
    }
    throw err;
  }
  try {
    gfs.linkSync(repoRoot, tmpRel, lockRel);
  } catch (err) {
    try {
      gfs.unlinkSync(repoRoot, tmpRel);
    } catch {
      /* */
    }
    if (err.code === 'EEXIST') return null;
    throw err;
  }
  try {
    gfs.unlinkSync(repoRoot, tmpRel);
  } catch {
    /* */
  }
  return {
    token,
    lockRel,
    tmpRel,
    startTimeMs: startField.startTimeMs,
    startTicks: startField.startTicks,
  };
}

function readStoreLockOwner(repoRoot, lockRel) {
  try {
    return parseStoreLockPayload(gfs.readFileSync(repoRoot, lockRel, 'utf-8'));
  } catch {
    return null;
  }
}

function acquireGenesisStoreLock(repoRoot, label = 'genesis store', maxAttempts = 240) {
  const lockPath = genesisStoreLockFile(repoRoot);
  const lockRel = pathRel(repoRoot, lockPath);
  gfs.mkdirSync(repoRoot, path.dirname(lockRel), { recursive: true });
  const token = crypto.randomBytes(16).toString('hex');
  let lastOwner = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const created = attemptCreateStoreLock(repoRoot, lockRel, token);
    if (created) return created;
    lastOwner = readStoreLockOwner(repoRoot, lockRel);
    const jitter = 5 + Math.floor(Math.random() * 15);
    const waitUntil = Date.now() + jitter;
    while (Date.now() < waitUntil) {
      /* spin briefly while another holder may release legitimately */
    }
  }
  throw storeLockBusyError(label, lockRel, lastOwner);
}

function lockHandleMatchesOwner(lockHandle, owner) {
  if (!owner || owner.empty || owner.malformed) return false;
  if (owner.token !== lockHandle.token || owner.pid !== process.pid) return false;
  if (lockHandle.startTicks != null && owner.startTicks != null) {
    return owner.startTicks === lockHandle.startTicks;
  }
  if (lockHandle.startTimeMs != null && owner.startTimeMs != null) {
    return owner.startTimeMs === lockHandle.startTimeMs;
  }
  return true;
}

function releaseGenesisStoreLock(repoRoot, lockHandle) {
  if (!lockHandle?.lockRel) return;
  try {
    const owner = readStoreLockOwner(repoRoot, lockHandle.lockRel);
    if (!lockHandleMatchesOwner(lockHandle, owner)) {
      console.error(
        `warning: store lock was not released (${lockHandle.lockRel}): token or owner no longer matches this process`
      );
      return;
    }
    gfs.unlinkSync(repoRoot, lockHandle.lockRel);
    if (lockHandle.tmpRel) {
      try {
        gfs.unlinkSync(repoRoot, lockHandle.tmpRel);
      } catch {
        /* */
      }
    }
  } catch {
    console.error(`warning: failed to release store lock ${lockHandle.lockRel}`);
  }
}

function storeLockDepthKey(repoRoot) {
  return gfs.normalizeRepoRoot(repoRoot);
}

function getStoreLockDepth(repoRoot) {
  return genesisStoreLockDepthByRoot.get(storeLockDepthKey(repoRoot)) || 0;
}

const genesisStoreLockDepthByRoot = new Map();

/**
 * Single store-wide lock for governed read/validate/persist transitions (local v1).
 * Reentrant within a process so nested helpers (updateWorkItem inside start-story) do not deadlock.
 * @template T
 */
function workItemPipelineClosed(wi) {
  if (!wi) return false;
  if (wi.status === 'completed') return true;
  return (wi.steps_completed || []).some((s) => s.name === 'postmortem');
}

function assertStepRetryArtifactsMatch(wi, stepName, artifactRels, repoRoot) {
  const prior = (wi.steps_completed || []).find((s) => s.name === stepName);
  if (!prior) return;
  const priorArts = (prior.artifacts || []).map((a) => a.replace(/\\/g, '/')).sort();
  const incoming = (artifactRels || []).map((a) => a.replace(/\\/g, '/')).sort();
  if (
    priorArts.length !== incoming.length ||
    priorArts.some((art, idx) => art !== incoming[idx])
  ) {
    throw new Error(
      `Step retry refused: artifact list must match recorded completion for ${stepName}`
    );
  }
  const hashes = prior.artifact_content_hashes || {};
  for (const norm of priorArts) {
    if (!hashes[norm]) {
      throw new Error(`Step retry refused: missing recorded hash for ${norm}`);
    }
    if (hashArtifactFile(repoRoot, norm) !== hashes[norm]) {
      throw new Error(`Artifact content changed for ${norm} since recorded completion`);
    }
  }
}

/**
 * Single policy gate for governed mutations (steps, halt, clear-halt, etc.).
 * @param {string} repoRoot
 * @param {{ kind: string, stepName?: string, artifacts?: string[], workItemId?: string }} operation
 */
function assertGovernedMutationAllowed(repoRoot, operation) {
  const mig = readMigrationState(repoRoot);
  if (mig && (mig.status === 'in_progress' || mig.status === 'failed')) {
    if (operation.kind !== 'migration' && operation.kind !== 'rollback') {
      throw new Error(
        'Governed writes blocked while migration is unfinished; run migrate again or migrate rollback'
      );
    }
  }
  if (!projectWorkflowEngaged(repoRoot)) return;
  if (['migration', 'rollback', 'init_project'].includes(operation.kind)) return;

  const wiId = operation.workItemId || activeWorkItemId(repoRoot);
  if (!wiId) return;
  const wi = readWorkItem(repoRoot, wiId);
  if (!wi) return;

  if (operation.kind === 'test') {
    const qaStepDone = (wi.steps_completed || []).some((s) => s.name === 'qa');
    if (qaStepDone) {
      const effective = readEffectiveQaResults(repoRoot, wiId);
      if (effective && !effective.qa_incomplete && qaJsonPassed(effective)) {
        throw new Error('QA step is already complete; new test runs are refused');
      }
    }
    if (workItemPipelineClosed(wi)) {
      throw new Error('Work item is closed; new test runs are refused');
    }
    assertStoryApprovalsCurrentForWork(repoRoot, wiId);
    return;
  }

  if (operation.kind === 'step') {
    assertStoryApprovalsCurrentForWork(repoRoot, wiId);
    const stepsDone = wi.steps_completed || [];
    const lastDone = stepsDone.length ? stepsDone[stepsDone.length - 1].name : null;
    if (operation.stepName === lastDone) {
      assertStepRetryArtifactsMatch(wi, operation.stepName, operation.artifacts, repoRoot);
      return;
    }
    const onDisk = readRunConfigCacheBestEffort(repoRoot, wiId);
    const config = syncRunConfigFromWorkItem(wi, onDisk || {});
    const next = governedExpectedNextStep(repoRoot, config);
    if (workItemPipelineClosed(wi) || next === null) {
      throw new Error(
        'Work item is closed; only an identical postmortem step-complete is allowed'
      );
    }
    return;
  }

  if (workItemPipelineClosed(wi)) {
    throw new Error(`Work item is closed; mutations are not allowed for work item ${wiId}`);
  }
}

function withGovernedMutation(repoRoot, operation, fn) {
  return withGenesisStoreLock(repoRoot, () => {
    assertGovernedMutationAllowed(repoRoot, operation);
    return fn();
  });
}

function withGenesisStoreLock(repoRoot, fn) {
  const key = storeLockDepthKey(repoRoot);
  const depth = getStoreLockDepth(repoRoot);
  if (depth > 0) {
    genesisStoreLockDepthByRoot.set(key, depth + 1);
    try {
      return fn();
    } finally {
      genesisStoreLockDepthByRoot.set(key, depth);
    }
  }
  const lockHandle = acquireGenesisStoreLock(repoRoot, 'genesis store');
  genesisStoreLockDepthByRoot.set(key, 1);
  let asyncResult = null;
  try {
    asyncResult = fn();
    if (asyncResult && typeof asyncResult.then === 'function') {
      return asyncResult.finally(() => {
        genesisStoreLockDepthByRoot.set(key, 0);
        releaseGenesisStoreLock(repoRoot, lockHandle);
      });
    }
    return asyncResult;
  } finally {
    if (!(asyncResult && typeof asyncResult.then === 'function')) {
      genesisStoreLockDepthByRoot.set(key, 0);
      releaseGenesisStoreLock(repoRoot, lockHandle);
    }
  }
}

function withWorkItemLock(repoRoot, workItemId, fn) {
  return withGenesisStoreLock(repoRoot, fn);
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {(wi: object) => object} mutator
 */
function updateWorkItemInner(repoRoot, workItemId, mutator) {
  return retryOnStale(() => {
    const file = workItemFile(repoRoot, workItemId);
    const current = readWorkItem(repoRoot, workItemId);
    if (!current) throw new Error(`Unknown work_item_id: ${workItemId}`);
    const expectedRevision = current.revision;
    return updateJsonWithRevision(
      repoRoot,
      file,
      (doc) => {
        const next = mutator(doc);
        assertGrandfatherMarkersNotHandSet(next, doc);
        normalizeWorkItemRecord(next);
        return next;
      },
      { expectedRevision }
    ).record;
  }, 16);
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {(wi: object) => object} mutator
 */
function updateWorkItem(repoRoot, workItemId, mutator) {
  assertValidId(workItemId, 'work_item_id');
  return withWorkItemLock(repoRoot, workItemId, () =>
    updateWorkItemInner(repoRoot, workItemId, mutator)
  );
}

function readBacklog(repoRoot) {
  const raw = readJsonFile(repoRoot, backlogFile(repoRoot));
  if (!raw) return null;
  if (raw.schema_version !== BACKLOG_SCHEMA_VERSION) {
    throw new Error(`Unsupported backlog schema_version: ${raw.schema_version}`);
  }
  assertTrustedShape(raw, 'backlog');
  return raw;
}

const BACKLOG_RECORD_FIELDS = new Set(['schema_version', 'revision', 'backlog_lineage', 'stories']);

function assertBacklogRecordFields(record) {
  for (const key of Object.keys(record)) {
    if (!BACKLOG_RECORD_FIELDS.has(key)) {
      throw new Error(`Unknown backlog field: ${key}. backlog set accepts only stories.`);
    }
  }
}

function assertNoDuplicateBacklogStoryIds(stories) {
  const seen = new Set();
  for (const row of stories || []) {
    if (seen.has(row.work_item_id)) {
      throw new Error(`Backlog lists work_item_id ${row.work_item_id} more than once. Keep one row per story.`);
    }
    seen.add(row.work_item_id);
  }
}

function writeBacklog(repoRoot, record) {
  assertTrustedShape(record, 'backlog');
  assertBacklogRecordFields(record);
  assertNoDuplicateBacklogStoryIds(record.stories);
  writeGovernedStoreJson(repoRoot, backlogFile(repoRoot), record);
}

function readApproval(repoRoot, approvalId) {
  assertValidId(approvalId, 'approval_id');
  const raw = readJsonFile(repoRoot, approvalFile(repoRoot, approvalId));
  if (!raw) return null;
  if (raw.schema_version !== APPROVAL_SCHEMA_VERSION) {
    throw new Error(`Unsupported approval schema_version: ${raw.schema_version}`);
  }
  assertTrustedShape(raw, 'approval');
  return raw;
}

function persistApproval(repoRoot, record) {
  assertTrustedShape(record, 'approval');
  if (gfs.existsSync(repoRoot, pathRel(repoRoot, approvalFile(repoRoot, record.approval_id)))) {
    throw new Error(`Approval record ${record.approval_id} already exists.`);
  }
  writeApprovalJsonAtomic(repoRoot, approvalFile(repoRoot, record.approval_id), record);
}

function commitApprovalRecord(repoRoot, record) {
  if (record.approver_kind !== 'human') {
    throw new Error('Approval record requires approver_kind human');
  }
  if (record.approval_type === 'backlog' && !record.backlog_content_hash) {
    throw new Error('Backlog approval record requires backlog_content_hash');
  }
  if (record.approval_type === 'story_start' && !record.approval_binding_hash) {
    throw new Error('Story start approval record requires approval_binding_hash');
  }
  persistApproval(repoRoot, record);
}

let allowGrandfatherMarkerWrites = false;

function assertGrandfatherMarkersNotHandSet(record, prior) {
  if (allowGrandfatherMarkerWrites) return;
  const nextGrandfathered = !!record.story_start_approval_grandfathered;
  const nextHash = record.grandfather_start_binding_hash ?? null;
  if (prior) {
    const priorGrandfathered = !!prior.story_start_approval_grandfathered;
    const priorHash = prior.grandfather_start_binding_hash ?? null;
    if (nextGrandfathered === priorGrandfathered && nextHash === priorHash) return;
  } else if (!nextGrandfathered && nextHash == null) {
    return;
  }
  throw new Error(
    "Upgraded story markers can't be set by hand. Run approve-start --confirm human, then start-story."
  );
}

function bumpBacklogRevisionAfterRequirementsChange(repoRoot) {
  assertGenesisStoreLockHeld(repoRoot);
  const backlog = readBacklog(repoRoot);
  if (!backlog) return null;
  const record = buildNextBacklogRecord(repoRoot, backlog.stories);
  writeBacklog(repoRoot, record);
  return record;
}

function stateStorePresent(repoRoot) {
  return gfs.existsSync(repoRoot, pathRel(repoRoot, projectFile(repoRoot)));
}


/**
 * @param {object[]} items
 * @param {object} backlog
 */
function buildEligibleStoryList(items, backlog) {
  const byId = new Map(items.map((wi) => [wi.work_item_id, wi]));
  const eligible = [];

  for (const entry of backlog.stories || []) {
    const wi = byId.get(entry.work_item_id);
    if (!wi || wi.work_item_type !== 'story') continue;
    if (wi.status === 'completed' || wi.status === 'blocked' || wi.status === 'waiting') continue;
    if (wi.workflow_position !== 'none' && wi.status === 'active') continue;

    const deps = wi.depends_on || [];
    let depsOk = true;
    for (const depId of deps) {
      const dep = byId.get(depId);
      if (!dep || dep.status !== 'completed' || dep.delivery_outcome !== 'succeeded') {
        depsOk = false;
        break;
      }
    }
    if (!depsOk) continue;

    eligible.push({
      work_item_id: wi.work_item_id,
      priority: entry.priority ?? 100,
      epic_id: wi.epic_id,
    });
  }

  eligible.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.work_item_id.localeCompare(b.work_item_id);
  });

  return eligible;
}

/**
 * Stories ready for human approval to start (does not start anything).
 * @param {string} repoRoot
 */
function listEligibleStories(repoRoot) {
  const backlog = readBacklog(repoRoot);
  if (!backlog) return { eligible: [], message: 'No backlog defined' };
  const approval = require('./genesis-project-mode.js').getBacklogApprovalStatus(repoRoot);
  if (!approval.approved) {
    const message =
      approval.reason === 'stale_approval'
        ? 'The backlog changed since it was approved. Run backlog approve --confirm human before stories become eligible.'
        : approval.reason === 'legacy_approval'
          ? 'This backlog approval record is too old to trust. Run backlog approve --confirm human.'
          : "The backlog needs the creator's approval. Run backlog approve --confirm human.";
    return { eligible: [], message };
  }
  const items = readAllWorkItems(repoRoot);
  const eligible = buildEligibleStoryList(items, backlog);
  return {
    eligible,
    message: eligible.length ? null : 'No eligible stories',
  };
}

/**
 * @param {string} repoRoot
 */
function selectNextEligibleStory(repoRoot) {
  const { eligible, message } = listEligibleStories(repoRoot);
  if (!eligible.length) {
    return { next: null, reason: message || 'No eligible stories' };
  }
  return { next: eligible[0], reason: null };
}

/**
 * Detect cyclic dependencies among work items (DFS).
 * @param {object[]} items
 */
function detectDependencyCycle(items) {
  const byId = new Map(items.map((wi) => [wi.work_item_id, wi]));
  const visiting = new Set();
  const visited = new Set();

  /** @param {string} id */
  function visit(id) {
    if (visited.has(id)) return null;
    if (visiting.has(id)) return id;
    visiting.add(id);
    const wi = byId.get(id);
    if (wi) {
      for (const dep of wi.depends_on || []) {
        if (!byId.has(dep)) {
          const err = new Error(`Missing dependency work_item_id: ${dep}`);
          err.code = 'MISSING_DEPENDENCY';
          throw err;
        }
        const cycleAt = visit(dep);
        if (cycleAt) return cycleAt;
      }
    }
    visiting.delete(id);
    visited.add(id);
    return null;
  }

  for (const wi of items) {
    const cycleAt = visit(wi.work_item_id);
    if (cycleAt) {
      const err = new Error(`Cyclic dependency involving ${cycleAt}`);
      err.code = 'CYCLIC_DEPENDENCY';
      throw err;
    }
  }
  return null;
}

/**
 * @param {string} repoRoot
 * @param {object} entry
 */
function assertBacklogEntryValid(repoRoot, entry) {
  assertValidId(entry.work_item_id, 'work_item_id');
  const wi = readWorkItem(repoRoot, entry.work_item_id);
  if (!wi) {
    throw new Error(`Backlog references unknown work_item_id: ${entry.work_item_id}. Create the work item first.`);
  }
}

/**
 * @param {string} repoRoot
 * @param {{ stories: object[] }} backlogInput
 */
function buildNextBacklogRecord(repoRoot, stories) {
  const prior = readBacklog(repoRoot);
  const project = readProject(repoRoot);
  let backlogLineage = prior?.backlog_lineage ?? project?.backlog_lineage ?? 0;
  let revision;
  if (!prior) {
    backlogLineage += 1;
    revision = 1;
  } else {
    revision = prior.revision + 1;
    backlogLineage = prior.backlog_lineage ?? backlogLineage;
    if (!backlogLineage) backlogLineage = 1;
  }
  return {
    schema_version: BACKLOG_SCHEMA_VERSION,
    revision,
    backlog_lineage: backlogLineage,
    stories: stories || [],
  };
}

function writeBacklogStories(repoRoot, stories) {
  assertGenesisStoreLockHeld(repoRoot);
  const projectMode = require('./genesis-project-mode.js');
  const prior = readBacklog(repoRoot);
  const normalized = (stories || []).map((row) => projectMode.normalizeBacklogStoryRow(row));
  assertNoDuplicateBacklogStoryIds(normalized);
  projectMode.assertBacklogHonorsCompletedStories(repoRoot, prior?.stories, normalized);
  for (const entry of normalized) {
    assertBacklogEntryValid(repoRoot, entry);
  }
  detectDependencyCycle(readAllWorkItems(repoRoot));
  const record = buildNextBacklogRecord(repoRoot, normalized);
  writeBacklog(repoRoot, record);
  const project = readProject(repoRoot);
  if (project) {
    updateJsonWithRevision(repoRoot, projectFile(repoRoot), (doc) => ({
      ...doc,
      backlog_lineage: record.backlog_lineage,
      planning_position: 'backlog_established',
      revision: doc.revision + 1,
    }));
  }
  return readBacklog(repoRoot);
}

function saveBacklog(repoRoot, backlogInput) {
  return withGenesisStoreLock(repoRoot, () => {
    if (backlogInput != null && typeof backlogInput === 'object' && !Array.isArray(backlogInput)) {
      for (const key of Object.keys(backlogInput)) {
        if (key !== 'stories') {
          throw new Error(`Unknown backlog field: ${key}. backlog set accepts only stories.`);
        }
      }
    }
    return writeBacklogStories(repoRoot, backlogInput?.stories || []);
  });
}

function recordBacklogApproval(repoRoot, options = {}) {
  return withGenesisStoreLock(repoRoot, () => {
    const projectMode = require('./genesis-project-mode.js');
    projectMode.assertProjectMutationGuards(repoRoot);
    projectMode.assertHumanApprover(options, 'backlog approval');
    const backlog = readBacklog(repoRoot);
    if (!backlog || !(backlog.stories || []).length) {
      throw new Error('Add at least one story to the backlog before approving it.');
    }
    detectDependencyCycle(readAllWorkItems(repoRoot));

    const approvalId = `appr_${crypto.randomBytes(8).toString('hex')}`;
    assertValidId(approvalId, 'approval_id');

    const record = {
      schema_version: APPROVAL_SCHEMA_VERSION,
      approval_id: approvalId,
      approval_type: 'backlog',
      backlog_revision_at_approval: backlog.revision,
      backlog_lineage_at_approval: projectMode.backlogLineageOf(backlog),
      backlog_content_hash: projectMode.hashBacklogStories(backlog.stories),
      recorded_at: new Date().toISOString(),
      note: options.note || 'backlog approved by creator (local record only)',
      approver_kind: 'human',
      authenticated: false,
    };
    commitApprovalRecord(repoRoot, record);

    const project = readProject(repoRoot);
    if (project) {
      writeProject(repoRoot, {
        ...project,
        planning_position: 'backlog_established',
        revision: project.revision + 1,
      });
    }
    return record;
  });
}

/**
 * Record explicit local approval to start Story Development.
 * This is not authenticated identity (D14 OPEN).
 *
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {{ note?: string, mode?: string }} options
 */
function backlogRowForWorkItem(repoRoot, workItemId) {
  const backlog = readBacklog(repoRoot);
  if (!backlog) return null;
  return (backlog.stories || []).find((s) => s.work_item_id === workItemId) || null;
}

function recordStoryStartApproval(repoRoot, workItemId, options = {}) {
  return withGenesisStoreLock(repoRoot, () => {
    const projectMode = require('./genesis-project-mode.js');
    projectMode.assertProjectMutationGuards(repoRoot);
    assertValidId(workItemId, 'work_item_id');
    const wi = readWorkItem(repoRoot, workItemId);
    if (!wi) throw new Error(`Unknown work_item_id: ${workItemId}`);

    const approverKind = options.confirm || options.approver_kind;
    if (approverKind !== 'human') {
      throw new Error('Run it with --confirm human to record story start approval.');
    }

    if (options.mode) {
      projectMode.assertExecutionModeChangeAllowed(repoRoot, workItemId, options.mode);
    }

    projectMode.assertBacklogApprovedForEligibility(repoRoot);

    const backlog = readBacklog(repoRoot);
    const approvalId = `appr_${crypto.randomBytes(8).toString('hex')}`;
    assertValidId(approvalId, 'approval_id');

    const record = {
      schema_version: APPROVAL_SCHEMA_VERSION,
      approval_id: approvalId,
      approval_type: 'story_start',
      work_item_id: workItemId,
      recorded_at: new Date().toISOString(),
      note: options.note || 'explicit story start approval (local record only)',
      execution_mode_at_approval: options.mode || wi.execution_mode || 'interactive',
      work_item_revision_at_approval: wi.revision,
      backlog_revision_at_approval: backlog?.revision ?? null,
      capture_issue_id_at_approval: wi.capture_issue_id ?? null,
      approval_binding_hash: hashStoryStartApprovalBinding(repoRoot, wi),
      requirements_scope_hash_at_approval: hashRequirementsScope(repoRoot),
      approver_kind: 'human',
      authenticated: false,
    };
    commitApprovalRecord(repoRoot, record);
    return record;
  });
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 */
function getLatestStoryStartApproval(repoRoot, workItemId) {
  const dir = path.join(projectRoot(repoRoot), 'approvals');
  if (!gfs.existsSync(repoRoot, pathRel(repoRoot, dir))) return null;
  let latest = null;
  for (const file of gfs.readdirSync(repoRoot, pathRel(repoRoot, dir)).filter((f) => f.endsWith('.json'))) {
    const approvalId = file.replace(/\.json$/, '');
    let raw;
    try {
      raw = readApproval(repoRoot, approvalId);
    } catch {
      continue;
    }
    if (!raw || raw.approval_type !== 'story_start' || raw.work_item_id !== workItemId) continue;
    if (!latest || String(raw.recorded_at) > String(latest.recorded_at)) latest = raw;
  }
  return latest;
}

function hasStoryStartApproval(repoRoot, workItemId) {
  return getLatestStoryStartApproval(repoRoot, workItemId) != null;
}

/** @param {string} repoRoot @param {string} workItemId */
function storyStartApprovalCount(repoRoot, workItemId) {
  const dir = path.join(projectRoot(repoRoot), 'approvals');
  if (!gfs.existsSync(repoRoot, pathRel(repoRoot, dir))) return 0;
  let count = 0;
  for (const file of gfs.readdirSync(repoRoot, pathRel(repoRoot, dir)).filter((f) => f.endsWith('.json'))) {
    const approvalId = file.replace(/\.json$/, '');
    let raw;
    try {
      raw = readApproval(repoRoot, approvalId);
    } catch {
      continue;
    }
    if (!raw || raw.approval_type !== 'story_start' || raw.work_item_id !== workItemId) continue;
    count += 1;
  }
  return count;
}

/**
 * Bug and adhoc one-off flows skip backlog approval but still use workflow when started explicitly.
 * @param {object} workItem
 */
function skipsBacklogStartApproval(workItem) {
  return ONE_OFF_TYPES.has(workItem.work_item_type) || workItem.direct_workflow === true;
}

/**
 * Starting Story Development requires approval unless one-off type.
 * Eligibility alone never starts work.
 *
 * @param {string} repoRoot
 * @param {string} workItemId
 */
/**
 * Fields that invalidate story start approval when changed (not whole work item revision).
 * @param {object} workItem
 */
function storyStartApprovalBinding(repoRoot, workItem) {
  const row = backlogRowForWorkItem(repoRoot, workItem.work_item_id);
  return {
    capture_issue_id: workItem.capture_issue_id ?? null,
    depends_on: [...(workItem.depends_on || [])].sort(),
    work_item_type: workItem.work_item_type,
    backlog_priority: row?.priority ?? null,
    acceptance_criteria: row?.acceptance_criteria ? [...row.acceptance_criteria] : [],
  };
}

/** @param {string} repoRoot @param {object} workItem */
function hashStoryStartApprovalBinding(repoRoot, workItem) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(storyStartApprovalBinding(repoRoot, workItem)))
    .digest('hex');
}

const REQUIREMENTS_SCOPE_REL = path.join('.genesis', 'project', 'definition', 'requirements.md');

function hashRequirementsScope(repoRoot) {
  const rel = REQUIREMENTS_SCOPE_REL.replace(/\\/g, '/');
  if (!gfs.existsSync(repoRoot, rel)) return null;
  const body = gfs.readFileSync(repoRoot, rel, 'utf-8');
  return crypto.createHash('sha256').update(body).digest('hex');
}

/** @param {object | null | undefined} qa */
function qaResultHasScopeHashes(qa) {
  if (!qa || typeof qa !== 'object') return false;
  return (
    Object.prototype.hasOwnProperty.call(qa, 'approval_binding_hash_at_qa') ||
    Object.prototype.hasOwnProperty.call(qa, 'requirements_scope_hash_at_qa')
  );
}

/** @param {string} repoRoot @param {string} workItemId */
function currentQaScopeHashes(repoRoot, workItemId) {
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi) return null;
  return {
    approval_binding_hash_at_qa: hashStoryStartApprovalBinding(repoRoot, wi),
    requirements_scope_hash_at_qa: hashRequirementsScope(repoRoot),
  };
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {object | null | undefined} qa
 */
/** @param {object | null | undefined} wi */
function storyPastQaStep(wi) {
  return !!(wi && (wi.steps_completed || []).some((s) => s.name === 'qa'));
}

/** @param {string} repoRoot @param {string} workItemId */
function storyStartApprovalStillCurrent(repoRoot, workItemId) {
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi) return false;
  const appr = getLatestStoryStartApproval(repoRoot, workItemId);
  if (!appr?.approval_binding_hash) return false;
  const bindingHash = hashStoryStartApprovalBinding(repoRoot, wi);
  const reqHash = hashRequirementsScope(repoRoot);
  return (
    appr.approval_binding_hash === bindingHash &&
    (appr.requirements_scope_hash_at_approval ?? null) === reqHash
  );
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {object | null | undefined} qa
 */
function qaLegacyUntrackedPass(repoRoot, workItemId, qa) {
  if (!qa || !qaJsonPassed(qa) || qaResultHasScopeHashes(qa)) return false;
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi || wi.status === 'completed' || storyPastQaStep(wi)) return false;
  if (
    !governedQaHistoryFileExists(repoRoot) &&
    !repoHasGovernedQaExecArtifacts(repoRoot)
  ) {
    return false;
  }
  if (storyStartApprovalCount(repoRoot, workItemId) !== 1) return false;
  return storyStartApprovalStillCurrent(repoRoot, workItemId);
}

function qaEvidenceHashesCurrent(repoRoot, workItemId, qa) {
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi || skipsBacklogStartApproval(wi)) return true;
  if (!qaResultHasScopeHashes(qa)) {
    if (wi.status === 'completed' || storyPastQaStep(wi)) return true;
    if (
      !governedQaHistoryFileExists(repoRoot) &&
      !repoHasGovernedQaExecArtifacts(repoRoot)
    ) {
      return storyStartApprovalStillCurrent(repoRoot, workItemId);
    }
    return false;
  }
  const current = currentQaScopeHashes(repoRoot, workItemId);
  if (!current) return false;
  return (
    qa.approval_binding_hash_at_qa === current.approval_binding_hash_at_qa &&
    qa.requirements_scope_hash_at_qa === current.requirements_scope_hash_at_qa
  );
}

const QA_PASS_STALE_MSG =
  'This story\'s passing QA run is from before the latest scope or requirements change. Run node scripts/genesis-run.js test, then continue.';

const QA_INVALIDATED_RUN_MSG =
  'The last QA test run started before the latest scope or requirements change, so it doesn\'t count. Run node scripts/genesis-run.js test, then continue.';

const QA_LEGACY_UNTRACKED_MSG =
  'This story\'s QA result was saved before Genesis tracked scope and requirements. Run node scripts/genesis-run.js test, then continue.';

const QA_INCOMPLETE_FRESH_RUN_MSG =
  'QA is not complete for the current scope. Run node scripts/genesis-run.js test, then continue.';

const QA_FAILED_REMEDIATION_MSG =
  'The latest QA test run failed. Review the failure, fix the code, then run node scripts/genesis-run.js test --attempt 2 --remediation before postmortem.';

/** @param {string} message */
function isQaWorkflowRemediationError(message) {
  return typeof message === 'string' && message.includes('Run node scripts/genesis-run.js test');
}

const GOVERNED_QA_RESERVATION_BASENAME = 'qa_reservation.json';

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {string} executionId
 */
function readQaReservationMeta(repoRoot, workItemId, executionId) {
  const metaRel = path.posix.join(
    scopedQaExecutionDirRel(workItemId, executionId),
    GOVERNED_QA_RESERVATION_BASENAME
  );
  if (!gfs.existsSync(repoRoot, metaRel)) return null;
  try {
    return JSON.parse(gfs.readFileSync(repoRoot, metaRel, 'utf-8'));
  } catch {
    return null;
  }
}

/** @param {string} repoRoot @param {string} workItemId */
function qaWorkflowBlockMessage(repoRoot, workItemId) {
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi || skipsBacklogStartApproval(wi)) return null;
  const raw = readQaResultsJson(repoRoot, workItemId);
  if (raw && qaJsonPassed(raw) && !qaEvidenceHashesCurrent(repoRoot, workItemId, raw)) {
    if (qaLegacyUntrackedPass(repoRoot, workItemId, raw)) return QA_LEGACY_UNTRACKED_MSG;
    return QA_PASS_STALE_MSG;
  }
  if (
    raw &&
    !qaJsonPassed(raw) &&
    qaResultHasScopeHashes(raw) &&
    !qaEvidenceHashesCurrent(repoRoot, workItemId, raw)
  ) {
    return QA_INCOMPLETE_FRESH_RUN_MSG;
  }
  const execId = workItemQaReservedExecutionId(wi);
  if (execId) {
    const meta = readQaReservationMeta(repoRoot, workItemId, execId);
    if (
      meta &&
      !qaExecutionReserveHashesStillCurrent(repoRoot, workItemId, {
        approval_binding_hash_at_reserve: meta.approval_binding_hash_at_reserve,
        requirements_scope_hash_at_reserve: meta.requirements_scope_hash_at_reserve,
      })
    ) {
      return QA_INVALIDATED_RUN_MSG;
    }
  }
  return null;
}

/** @param {string} repoRoot @param {string} workItemId */
function governedQaTestRunInProgress(repoRoot, workItemId) {
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi || !workItemShowsQaReservation(wi)) return false;
  const execId = workItemQaReservedExecutionId(wi);
  const itemGen = workItemQaReservedGeneration(wi);
  if (!execId || itemGen == null) return false;
  const evidenceResultsRel = path.posix.join(
    scopedQaExecutionDirRel(workItemId, execId),
    'test_results.json'
  );
  if (gfs.existsSync(repoRoot, evidenceResultsRel)) return false;
  const auth = readQaResultsJson(repoRoot, workItemId);
  if (auth && qaAuthoritativeGovernedMetadataValid(auth, itemGen, execId)) return false;
  return true;
}

function assertQaEvidencePassesWorkflowGate(repoRoot, workItemId, options = {}) {
  const block = qaWorkflowBlockMessage(repoRoot, workItemId);
  if (block) throw new Error(block);
  const effective = readEffectiveQaResults(repoRoot, workItemId);
  if (options.forPostmortem) {
    const wi = readWorkItem(repoRoot, workItemId);
    if (
      storyPastQaStep(wi) &&
      effective &&
      !effective.qa_incomplete &&
      !qaJsonPassed(effective)
    ) {
      throw new Error(QA_FAILED_REMEDIATION_MSG);
    }
    if (effective && !effective.qa_incomplete && !qaJsonPassed(effective)) {
      return;
    }
    if (!effective || effective.qa_incomplete) {
      if (governedQaTestRunInProgress(repoRoot, workItemId)) {
        throw new Error(
          'Postmortem refused while QA is incomplete; let the newest test run finish, then retry.'
        );
      }
      throw new Error(QA_INCOMPLETE_FRESH_RUN_MSG);
    }
    return;
  }
  if (!effective || effective.qa_incomplete || !qaJsonPassed(effective)) {
    if (!governedQaTestRunInProgress(repoRoot, workItemId)) {
      throw new Error(QA_INCOMPLETE_FRESH_RUN_MSG);
    }
    throw new Error(
      options.qaStepMessage ||
        "Can't complete the QA step until the newest test run finishes and passes."
    );
  }
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {{ approval_binding_hash_at_reserve?: string | null, requirements_scope_hash_at_reserve?: string | null }} execution
 */
function qaExecutionReserveHashesStillCurrent(repoRoot, workItemId, execution) {
  if (
    execution.approval_binding_hash_at_reserve == null &&
    execution.requirements_scope_hash_at_reserve == null
  ) {
    return true;
  }
  const current = currentQaScopeHashes(repoRoot, workItemId);
  if (!current) return false;
  return (
    execution.approval_binding_hash_at_reserve === current.approval_binding_hash_at_qa &&
    execution.requirements_scope_hash_at_reserve === current.requirements_scope_hash_at_qa
  );
}

/**
 * Fail closed when backlog approval or story start approval does not match current scope.
 * Used for start-story and every governed step transition on backlog stories.
 */
function assertStoryApprovalsCurrentForWork(repoRoot, workItemId, options = {}) {
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi || skipsBacklogStartApproval(wi)) return wi;
  if (wi.work_item_type !== 'story') return wi;

  const backlog = readBacklog(repoRoot);
  const onBacklog =
    backlog && (backlog.stories || []).some((s) => s.work_item_id === workItemId);
  if (!onBacklog) {
    throw new Error(
      `Story ${workItemId} is not on the backlog. Add it with backlog set or planning apply, run backlog approve --confirm human, then approve-start ${workItemId} --confirm human before start-story or step-complete.`
    );
  }

  assertStoryOnBacklog(repoRoot, workItemId);
  const projectMode = require('./genesis-project-mode.js');
  const backlogApproval = projectMode.getBacklogApprovalStatus(repoRoot);
  if (!backlogApproval.approved) {
    throw new Error(
      'The backlog is not approved for the current revision. Run backlog approve --confirm human' +
        (storyDevelopmentHasStarted(repoRoot, workItemId)
          ? `, then approve-start ${workItemId} --confirm human if scope changed.`
          : `, then approve-start ${workItemId} --confirm human before start-story.`)
    );
  }

  const appr = getLatestStoryStartApproval(repoRoot, workItemId);
  if (!appr) {
    throw new Error(
      `This story needs a start approval first. Run approve-start ${workItemId} --confirm human, then continue with start-story or step-complete.`
    );
  }
  if (appr.approver_kind !== 'human') {
    throw new Error(`This story's start approval is invalid. Run approve-start ${workItemId} --confirm human.`);
  }
  if (!appr.approval_binding_hash) {
    throw new Error(
      `This story's start approval is incomplete. Run approve-start ${workItemId} --confirm human again.`
    );
  }
  const bindingHash = hashStoryStartApprovalBinding(repoRoot, wi);
  if (appr.approval_binding_hash !== bindingHash) {
    throw new Error(
      `This story's scope changed since its start was approved. Run approve-start ${workItemId} --confirm human.`
    );
  }
  const apprReq = appr.requirements_scope_hash_at_approval ?? null;
  const reqHash = hashRequirementsScope(repoRoot);
  if (apprReq !== reqHash) {
    throw new Error(
      `Requirements changed since this story's start was approved. Run approve-start ${workItemId} --confirm human.`
    );
  }

  if (options.checkStartMode) {
    const mode = options.mode || wi.execution_mode || 'interactive';
    if (appr.execution_mode_at_approval && mode !== appr.execution_mode_at_approval) {
      throw new Error(
        `This story's start approval used ${appr.execution_mode_at_approval} mode. Use that mode on the first start-story, or run approve-start ${workItemId} --confirm human with the mode you want.`
      );
    }
    if ((appr.capture_issue_id_at_approval ?? null) !== (wi.capture_issue_id ?? null)) {
      throw new Error(
        `This story's capture issue id changed since its start was approved. Run approve-start ${workItemId} --confirm human.`
      );
    }
  }
  return wi;
}

function storyDevelopmentHasStarted(repoRoot, workItemId) {
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi) return false;
  if (wi.halted) return true;
  const project = readProject(repoRoot);
  if (wi.status === 'active' || wi.status === 'blocked') {
    if (wi.workflow_position && wi.workflow_position !== 'none') return true;
    if ((wi.steps_completed || []).length > 0) return true;
  }
  if (project?.active_work_item_id === workItemId && wi.status === 'active') return true;
  return false;
}

function assertStoryOnBacklog(repoRoot, workItemId) {
  const backlog = readBacklog(repoRoot);
  if (!backlog || !(backlog.stories || []).some((s) => s.work_item_id === workItemId)) {
    throw new Error(
      `Story ${workItemId} is not on the backlog. Add it with backlog set or planning apply, run backlog approve --confirm human, then approve-start ${workItemId} --confirm human.`
    );
  }
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {{ mode?: string, resuming?: boolean }} options
 */
function assertStoryStartTransition(repoRoot, workItemId, options = {}) {
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi) throw new Error(`Unknown work_item_id: ${workItemId}`);

  if (wi.halted) {
    throw new Error(
      `Work item ${workItemId} is halted at ${wi.halt_step}; run clear-halt ${workItemId} before starting`
    );
  }

  const started = storyDevelopmentHasStarted(repoRoot, workItemId);
  if (options.resuming || started) {
    if (wi.status === 'completed') {
      throw new Error(`Completed story ${workItemId} cannot be restarted`);
    }
    assertStoryApprovalsCurrentForWork(repoRoot, workItemId);
    return wi;
  }

  if (wi.status === 'completed') {
    throw new Error(`Completed story ${workItemId} cannot be restarted`);
  }

  if (!skipsBacklogStartApproval(wi)) {
    assertStoryApprovalsCurrentForWork(repoRoot, workItemId, {
      checkStartMode: true,
      mode: options.mode,
    });
  }

  if (!['draft', 'active', 'blocked'].includes(wi.status)) {
    throw new Error(`Cannot start story from status ${wi.status}`);
  }
  return wi;
}

function assertMayStartStoryDevelopment(repoRoot, workItemId) {
  return assertStoryStartTransition(repoRoot, workItemId, {});
}

const MIGRATION_VERSION = 1;

/** @type {{
 *  failAfterDeliveryUpdate?: boolean,
 *  failBeforeDeliveryWrite?: boolean,
 *  failBeforeActivation?: boolean,
 *  failAfterProjectWrite?: boolean,
 *  failAfterWorkItemWrite?: boolean,
 *  failAfterScopedRunConfigWrite?: boolean,
 *  failBeforeAdoptionCopy?: boolean,
 * } | null} */
let migrationTestHooks = null;

/**
 * @param {string} repoRoot
 * @param {object} mig
 * @param {string} workItemId
 */
function snapshotLocalActivePointer(repoRoot) {
  const file = localActiveFile(repoRoot);
  const rel = pathRel(repoRoot, file);
  if (!gfs.existsSync(repoRoot, rel)) return null;
  return readJsonFile(repoRoot, file);
}

function __setMigrationTestHooksForTests(hooks) {
  migrationTestHooks = hooks;
}

function syncMigrationWorkItemRevisionGuard(mig, repoRoot, workItemId) {
  const wi = readWorkItem(repoRoot, workItemId);
  if (wi) {
    mig.work_item_revision_at_migration_start = wi.revision;
  }
}

/**
 * @param {object} mig
 * @param {object} wi
 * @returns {'ok'|'pending_interrupted'|'pending_complete'|'user_edited'}
 */
function migrationWorkItemEditState(mig, wi) {
  if (!mig || !wi) return 'ok';
  if (mig.pending_delivery_outcome != null) {
    const before = mig.work_item_revision_before_pending_delivery;
    const after = mig.work_item_revision_after_pending_delivery;
    const pending = mig.pending_delivery_outcome;
    if (before != null && after != null) {
      if (wi.revision === before && wi.delivery_outcome !== pending) {
        return 'pending_interrupted';
      }
      if (wi.revision === after && wi.delivery_outcome === pending) {
        return 'pending_complete';
      }
      return 'user_edited';
    }
  }
  if (
    mig.work_item_revision_at_migration_start != null &&
    wi.revision !== mig.work_item_revision_at_migration_start
  ) {
    if (
      mig.work_item_revision_at_migration_end != null &&
      wi.revision === mig.work_item_revision_at_migration_end
    ) {
      return 'ok';
    }
    return 'user_edited';
  }
  return 'ok';
}

/**
 * @param {object} state migration state
 * @param {object} wi
 */
function migrationRollbackAllowedWithoutForce(state, wi) {
  const edit = migrationWorkItemEditState(state, wi);
  if (edit === 'user_edited') return false;
  if (state.status === 'complete' && state.work_item_revision_at_migration_end != null) {
    return wi.revision === state.work_item_revision_at_migration_end;
  }
  return edit === 'pending_interrupted' || edit === 'pending_complete' || edit === 'ok';
}

/**
 * While legacy and project store coexist, the project store wins when initialized.
 * @param {string} repoRoot
 */
function activeStoreKind(repoRoot) {
  if (stateStorePresent(repoRoot)) return 'project';
  if (gfs.existsSync(repoRoot, pathRel(repoRoot, legacyRunConfig(repoRoot)))) return 'legacy';
  return 'none';
}

/**
 * Scoped genesis-run governance: migration complete or an explicit active work item.
 * init-project alone does not engage governance; legacy workflow continues until then.
 * @param {string} repoRoot
 */
function projectWorkflowEngaged(repoRoot) {
  if (!stateStorePresent(repoRoot)) return false;
  const project = readProject(repoRoot);
  return project?.workflow_governance_engaged === true;
}

/**
 * @param {string} repoRoot
 * @returns {boolean}
 */
function unmigratedLegacyRunInProgress(repoRoot) {
  if (!stateStorePresent(repoRoot)) return false;
  const mig = readMigrationState(repoRoot);
  if (mig?.status === 'complete') return false;
  if (!gfs.existsSync(repoRoot, pathRel(repoRoot, legacyRunConfig(repoRoot)))) return false;
  const legacy = readJsonFile(repoRoot, legacyRunConfig(repoRoot));
  if (!legacy) return false;
  if (legacy.halted) return true;
  if ((legacy.steps || []).length > 0) return true;
  if (legacy.issue_id) return true;
  return false;
}

/**
 * @param {string} repoRoot
 */
function assertNoBlockingUnmigratedLegacyRun(repoRoot) {
  if (!unmigratedLegacyRunInProgress(repoRoot)) return;
  throw new Error(
    'Legacy .ai/context/run_config.json is in progress but migration is not complete; run genesis-state migrate before start-story or start-one-off'
  );
}

/**
 * @param {string} repoRoot
 * @param {string} rel repo-relative POSIX path
 * @returns {string}
 */
function validateMigrationRollbackRel(repoRoot, rel) {
  if (typeof rel !== 'string' || !rel.trim()) {
    throw new Error('Invalid rollback path: empty');
  }
  const normalized = path.posix.normalize(rel.replace(/\\/g, '/'));
  if (normalized.startsWith('..') || path.isAbsolute(normalized)) {
    throw new Error(`Invalid rollback path: ${rel}`);
  }
  const forbiddenExact = new Set(['.genesis/project', '.genesis/project/']);
  if (forbiddenExact.has(normalized)) {
    throw new Error(`Rollback cannot delete the genesis project store root: ${rel}`);
  }
  const allowedPrefixes = ['.genesis/project/', '.ai/context/genesis/runs/'];
  const ok = allowedPrefixes.some((prefix) => normalized.startsWith(prefix));
  if (!ok) {
    throw new Error(`Rollback path must stay under the genesis project store: ${rel}`);
  }
  resolveConfinedPath(repoRoot, normalized);
  return normalized;
}

/**
 * @param {string} repoRoot
 */
function readMigrationState(repoRoot) {
  return readJsonFile(repoRoot, migrationStateFile(repoRoot));
}

function writeMigrationState(repoRoot, state) {
  writeGovernedStoreJson(repoRoot, migrationStateFile(repoRoot), state);
}

/**
 * Roll back a failed migration by removing partial artifacts listed in state.
 * @param {string} repoRoot
 */
function rollbackMigration(repoRoot, options = {}) {
  return withGenesisStoreLock(repoRoot, () => {
    assertGovernedMutationAllowed(repoRoot, { kind: 'rollback' });
    return rollbackMigrationInner(repoRoot, options);
  });
}

/**
 * @param {string} legacyRel
 * @param {string | Buffer} content
 */
function legacyQaResultFingerprint(legacyRel, content) {
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf-8');
  const normalized = legacyRel.replace(/\\/g, '/');
  return crypto.createHash('sha256').update(normalized).update('\0').update(buf).digest('hex');
}

function readGovernedQaHistoryRaw(repoRoot) {
  if (!gfs.existsSync(repoRoot, GOVERNED_QA_HISTORY_REL)) return null;
  try {
    return JSON.parse(gfs.readFileSync(repoRoot, GOVERNED_QA_HISTORY_REL, 'utf-8'));
  } catch {
    return null;
  }
}

/** @param {unknown} doc */
function isValidGovernedQaHistory(doc) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return false;
  if (doc.governed_qa_started !== true) return false;
  if (!Array.isArray(doc.legacy_qa_fingerprints)) return false;
  return true;
}

function readGovernedQaHistory(repoRoot) {
  const raw = readGovernedQaHistoryRaw(repoRoot);
  return isValidGovernedQaHistory(raw) ? raw : null;
}

function governedQaHistoryFileExists(repoRoot) {
  return gfs.existsSync(repoRoot, GOVERNED_QA_HISTORY_REL);
}

function governedQaHistoryFileCorrupt(repoRoot) {
  return governedQaHistoryFileExists(repoRoot) && !isValidGovernedQaHistory(readGovernedQaHistoryRaw(repoRoot));
}

let qaHistoryTestHooks = null;

/** @param {object | null} hooks */
function __setQaHistoryTestHooksForTests(hooks) {
  qaHistoryTestHooks = hooks;
}

function repoHasGovernedQaExecArtifacts(repoRoot) {
  const runsRel = `${CONTEXT_GENESIS_DIR}/runs`;
  if (!gfs.existsSync(repoRoot, runsRel)) return false;
  let workItemIds;
  try {
    workItemIds = gfs.readdirSync(repoRoot, runsRel);
  } catch {
    return false;
  }
  for (const wiId of workItemIds) {
    const artifactsRel = `${runsRel}/${wiId}/artifacts`;
    if (!gfs.existsSync(repoRoot, artifactsRel)) continue;
    let names;
    try {
      names = gfs.readdirSync(repoRoot, artifactsRel);
    } catch {
      continue;
    }
    if (names.some((n) => typeof n === 'string' && n.startsWith('qa_exec_'))) return true;
  }
  return false;
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 */
function scopedUntaggedQaResultFingerprint(repoRoot, workItemId) {
  const scopedRel = scopedArtifactRel(workItemId, LEGACY_QA_RESULTS_REL);
  if (!gfs.existsSync(repoRoot, scopedRel)) return null;
  try {
    const bytes = gfs.readFileSync(repoRoot, scopedRel);
    return legacyQaResultFingerprint(LEGACY_QA_RESULTS_REL, bytes);
  } catch {
    return null;
  }
}

/**
 * @param {string} repoRoot
 */
function preserveCorruptGovernedQaHistoryFile(repoRoot) {
  if (!governedQaHistoryFileCorrupt(repoRoot)) return;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const asideRel = `${CONTEXT_GENESIS_DIR}/governed-qa-history.corrupt-${stamp}.json`;
  gfs.renameSync(repoRoot, GOVERNED_QA_HISTORY_REL, asideRel);
}

/**
 * @param {string} repoRoot
 */
function recordGovernedQaHistoryOnReserve(repoRoot) {
  if (qaHistoryTestHooks?.failBeforeWrite) {
    throw new Error(qaHistoryTestHooks.failBeforeWrite);
  }
  preserveCorruptGovernedQaHistoryFile(repoRoot);
  const prev = readGovernedQaHistory(repoRoot);
  const fingerprints = new Set(prev?.legacy_qa_fingerprints || []);
  if (gfs.existsSync(repoRoot, LEGACY_QA_RESULTS_REL)) {
    try {
      const bytes = gfs.readFileSync(repoRoot, LEGACY_QA_RESULTS_REL);
      fingerprints.add(legacyQaResultFingerprint(LEGACY_QA_RESULTS_REL, bytes));
    } catch {
      /* */
    }
  }
  const next = {
    schema_version: '1.0.0',
    governed_qa_started: true,
    legacy_qa_fingerprints: [...fingerprints],
  };
  if (qaHistoryTestHooks?.failOnWrite) {
    throw new Error(qaHistoryTestHooks.failOnWrite);
  }
  writeJsonAtomic(repoRoot, path.join(repoRoot, GOVERNED_QA_HISTORY_REL), next);
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {object | null} qa
 */
function governedHistoryBlocksUntaggedLegacyQa(repoRoot, workItemId, qa) {
  if (!qa || qaResultHasGovernedMetadataKey(qa)) return false;
  if (repoHasGovernedQaExecArtifacts(repoRoot)) return true;
  if (governedQaHistoryFileCorrupt(repoRoot)) return true;
  const hist = readGovernedQaHistory(repoRoot);
  return !!hist?.governed_qa_started;
}

function rollbackMigrationInner(repoRoot, options = {}) {
  const state = readMigrationState(repoRoot);
  if (!state) return { rolledBack: false };
  const migWiId = state.work_item_id;
  if (migWiId && !options.force) {
    const current = readWorkItem(repoRoot, migWiId);
    if (current && !migrationRollbackAllowedWithoutForce(state, current)) {
      throw new Error(
        'Rollback refused: this work item changed after migration started. Re-run migrate, pass --force on migrate rollback, or edit the work item back to the migration baseline.'
      );
    }
  }
  for (const rel of state.created_files || []) {
    const safeRel = validateMigrationRollbackRel(repoRoot, rel);
    const full = path.join(repoRoot, safeRel);
    if (gfs.existsSync(repoRoot, pathRel(repoRoot, full))) {
      if (gfs.statSync(repoRoot, pathRel(repoRoot, full)).isDirectory()) {
        gfs.rmSync(repoRoot, pathRel(repoRoot, full), { recursive: true, force: true });
      } else {
        gfs.unlinkSync(repoRoot, pathRel(repoRoot, full));
      }
    }
  }
  const priorWi = state.pre_rollback?.work_items || {};
  for (const [wiId, snapshot] of Object.entries(priorWi)) {
    writeWorkItem(repoRoot, snapshot);
  }
  if (migWiId && !priorWi[migWiId]) {
    const wiPath = workItemFile(repoRoot, migWiId);
    if (gfs.existsSync(repoRoot, pathRel(repoRoot, wiPath))) gfs.unlinkSync(repoRoot, pathRel(repoRoot, wiPath));
  }
  if (state.pre_rollback?.project) {
    writeProject(repoRoot, state.pre_rollback.project);
  } else if (!state.pre_rollback?.project && stateStorePresent(repoRoot)) {
    const projRel = pathRel(repoRoot, projectFile(repoRoot));
    if (gfs.existsSync(repoRoot, projRel)) {
      gfs.unlinkSync(repoRoot, projRel);
    }
  }
  const activeMirror = localActiveFile(repoRoot);
  const activeRel = pathRel(repoRoot, activeMirror);
  if (Object.prototype.hasOwnProperty.call(state.pre_rollback || {}, 'local_active')) {
    if (state.pre_rollback.local_active) {
      writeJsonAtomic(repoRoot, activeMirror, state.pre_rollback.local_active);
    } else if (gfs.existsSync(repoRoot, activeRel)) {
      gfs.unlinkSync(repoRoot, activeRel);
    }
  } else if (state.pre_rollback && gfs.existsSync(repoRoot, activeRel)) {
    const active = readActivePointer(repoRoot);
    if (active?.active_work_item_id === migWiId) {
      gfs.unlinkSync(repoRoot, activeRel);
    }
  }
  const statePath = migrationStateFile(repoRoot);
  if (gfs.existsSync(repoRoot, pathRel(repoRoot, statePath))) gfs.unlinkSync(repoRoot, pathRel(repoRoot, statePath));
  return { rolledBack: true, previous: state };
}

/**
 * Import legacy run_config.json into a work item and scoped run config.
 * Safe to retry: completed steps recorded in migration state.
 *
 * @param {string} repoRoot
 * @param {{ work_item_id: string, project_id?: string }} options
 */
function migrateLegacyRunConfig(repoRoot, options) {
  const workItemId = assertValidId(options.work_item_id, 'work_item_id');
  return withGenesisStoreLock(repoRoot, () => {
    assertGovernedMutationAllowed(repoRoot, { kind: 'migration' });
    return migrateLegacyRunConfigInner(repoRoot, { ...options, work_item_id: workItemId });
  });
}

function migrateLegacyRunConfigInner(repoRoot, options) {
  const workItemId = options.work_item_id;
  const projectId = options.project_id || 'proj_default';

  let mig = readMigrationState(repoRoot);
  if (mig && mig.status === 'complete') {
    if (mig.work_item_id === workItemId) {
      return { alreadyComplete: true, work_item_id: workItemId };
    }
    throw new Error(
      `Migration already completed for work item ${mig.work_item_id}; will not re-run for ${workItemId}`
    );
  }

  const existingWi = readWorkItem(repoRoot, workItemId);
  const resumable =
    mig &&
    mig.work_item_id === workItemId &&
    (mig.status === 'in_progress' || mig.status === 'failed');
  if (existingWi && !resumable) {
    throw new Error(`Work item already exists: ${workItemId}`);
  }

  const created = resumable ? [...(mig.created_files || [])] : [];
  if (!resumable) {
    const preRollbackProject = readProject(repoRoot)
      ? JSON.parse(JSON.stringify(readProject(repoRoot)))
      : null;
    mig = {
      schema_version: MIGRATION_VERSION,
      status: 'in_progress',
      work_item_id: workItemId,
      created_files: created,
      pre_rollback: {
        project: preRollbackProject,
        work_items: existingWi
          ? { [workItemId]: JSON.parse(JSON.stringify(existingWi)) }
          : {},
        local_active: snapshotLocalActivePointer(repoRoot),
      },
      step: 'begin',
    };
    writeMigrationState(repoRoot, mig);
  } else {
    mig.status = 'in_progress';
    mig.error = null;
    if (existingWi && migrationWorkItemEditState(mig, existingWi) === 'user_edited') {
      throw new Error('Migration retry refused: work item changed since migration started');
    }
    writeMigrationState(repoRoot, mig);
  }

  const skipWorkItemWrite =
    resumable &&
    existingWi &&
    mig.step &&
    mig.step !== 'begin' &&
    mig.step !== 'project';

  try {
    if (!stateStorePresent(repoRoot)) {
      const projectRecord = {
        schema_version: PROJECT_SCHEMA_VERSION,
        project_id: projectId,
        lifecycle: 'initial_development',
        planning_position: 'backlog_established',
        health: 'unknown',
        revision: 0,
        shared_revision: 0,
      };
      writeProject(repoRoot, projectRecord);
      trackCreatedFile(created, '.genesis/project/project.json');
      if (migrationTestHooks?.failAfterProjectWrite) {
        throw new Error('migration test hook fail_after_project_write');
      }
    }

    if (mig.step === 'begin') {
      mig.step = 'project';
      mig.created_files = created;
      writeMigrationState(repoRoot, mig);
    }

    const legacyPath = legacyRunConfig(repoRoot);
    const legacy = gfs.existsSync(repoRoot, pathRel(repoRoot, legacyPath)) ? readJsonFile(repoRoot, legacyPath) : null;

    if (!skipWorkItemWrite) {
      const stepsCompleted = (legacy?.steps || []).map((s) => ({
        name: s.name,
        completed_at: s.completed_at,
        artifacts: s.artifacts || [],
        recoverability: 'local',
      }));

      const lastStepName = stepsCompleted.length
        ? stepsCompleted[stepsCompleted.length - 1].name
        : null;
      let workflowPosition = 'capture';
      if (legacy?.halted) {
        const hs = legacy.halt_step || 'capture';
        const hi = STEP_ORDER.indexOf(hs);
        workflowPosition = hi === -1 ? 'capture' : STEP_ORDER[hi + 1] || 'none';
      } else if (lastStepName) {
        const li = STEP_ORDER.indexOf(lastStepName);
        workflowPosition = li === -1 ? 'capture' : STEP_ORDER[li + 1] || 'none';
      }

      const importedInFlight =
        stepsCompleted.length > 0 ||
        !!legacy?.halted ||
        (!!legacy?.run_id && workflowPosition !== 'none');
      const workItem = {
        schema_version: WORK_ITEM_SCHEMA_VERSION,
        work_item_id: workItemId,
        work_item_type: 'story',
        capture_issue_id: legacy?.issue_id || null,
        status: legacy?.halted ? 'blocked' : importedInFlight ? 'active' : 'draft',
        workflow_position: workflowPosition,
        run_id: legacy?.run_id || null,
        execution_mode: legacy?.mode || 'interactive',
        depends_on: [],
        steps_completed: stepsCompleted,
        delivery_outcome: null,
        revision: existingWi?.revision ?? 0,
        halted: !!legacy?.halted,
        halt_step: legacy?.halt_step || null,
        halt_reason: legacy?.halt_reason || null,
      };
      if (importedInFlight) {
        allowGrandfatherMarkerWrites = true;
        try {
          workItem.story_start_approval_grandfathered = true;
          writeWorkItem(repoRoot, workItem);
        } finally {
          allowGrandfatherMarkerWrites = false;
        }
      } else {
        writeWorkItem(repoRoot, workItem);
      }
      trackCreatedFile(created, `.genesis/project/work_items/${workItemId}.json`);
      mig.step = 'work_item';
      syncMigrationWorkItemRevisionGuard(mig, repoRoot, workItemId);
      mig.created_files = created;
      writeMigrationState(repoRoot, mig);
      if (migrationTestHooks?.failAfterWorkItemWrite) {
        throw new Error('migration test hook fail_after_work_item_write');
      }
    }

    if (legacy && !skipWorkItemWrite) {
      const scoped = scopedRunConfig(repoRoot, workItemId);
      gfs.mkdirSync(repoRoot, path.dirname(pathRel(repoRoot, scoped)), { recursive: true });
      trackCreatedFile(created, pathRel(repoRoot, scoped));
      mig.created_files = created;
      writeMigrationState(repoRoot, mig);
      writeJsonAtomic(repoRoot, scoped, { ...legacy, work_item_id: workItemId });
      mig.legacy_imported = true;
      if (migrationTestHooks?.failAfterScopedRunConfigWrite) {
        throw new Error('migration test hook fail_after_scoped_run_config_write');
      }
    }

    adoptLegacyArtifactsOnce(repoRoot, workItemId, created, (updatedCreated) => {
      mig.created_files = updatedCreated;
      writeMigrationState(repoRoot, mig);
    });

    const migratedWi = readWorkItem(repoRoot, workItemId);
    const delivery = inferMigratedDeliveryOutcome(
      repoRoot,
      workItemId,
      migratedWi?.steps_completed || []
    );
    if (delivery) {
      const beforeDelivery = readWorkItem(repoRoot, workItemId);
      const pendingEdit = migrationWorkItemEditState(mig, beforeDelivery);
      const deliveryDone =
        beforeDelivery?.delivery_outcome === delivery &&
        (pendingEdit === 'pending_complete' || pendingEdit === 'ok');
      if (!deliveryDone) {
        if (pendingEdit === 'user_edited') {
          throw new Error('Migration retry refused: work item changed since migration started');
        }
        mig.pending_delivery_outcome = delivery;
        mig.work_item_revision_before_pending_delivery = beforeDelivery.revision;
        mig.work_item_revision_after_pending_delivery = beforeDelivery.revision + 1;
        mig.created_files = created;
        writeMigrationState(repoRoot, mig);
        if (migrationTestHooks?.failBeforeDeliveryWrite) {
          throw new Error('migration test hook fail_before_delivery_write');
        }
        updateWorkItem(repoRoot, workItemId, (doc) => ({
          ...doc,
          delivery_outcome: delivery,
          revision: doc.revision + 1,
        }));
        if (migrationTestHooks?.failAfterDeliveryUpdate) {
          throw new Error('migration test hook fail_after_delivery_update');
        }
      }
      syncMigrationWorkItemRevisionGuard(mig, repoRoot, workItemId);
      mig.pending_delivery_outcome = null;
      mig.work_item_revision_before_pending_delivery = null;
      mig.work_item_revision_after_pending_delivery = null;
      mig.created_files = created;
      writeMigrationState(repoRoot, mig);
    }

    mig.step = 'activation';
    mig.created_files = created;
    mig.work_item_revision_at_migration_end = readWorkItem(repoRoot, workItemId).revision;
    mig.pending_delivery_outcome = null;
    mig.work_item_revision_before_pending_delivery = null;
    mig.work_item_revision_after_pending_delivery = null;
    writeMigrationState(repoRoot, mig);
    if (migrationTestHooks?.failBeforeActivation) {
      throw new Error('migration test hook fail_before_activation');
    }
    setActiveWorkItem(repoRoot, workItemId);
    mig.activated = true;
    mig.status = 'complete';
    mig.step = 'done';
    writeMigrationState(repoRoot, mig);
    return { complete: true, work_item_id: workItemId, created };
  } catch (err) {
    mig.status = 'failed';
    mig.error = err.message;
    mig.created_files = created;
    writeMigrationState(repoRoot, mig);
    throw err;
  }
}


/**
 * @param {string} repoRoot
 */
function readActivePointer(repoRoot) {
  return readJsonFile(repoRoot, localActiveFile(repoRoot));
}

/**
 * Resolve run_config path: scoped when project store active (requires active pointer), else legacy.
 * @param {string} repoRoot
 */
function resolveRunConfigPath(repoRoot) {
  if (!projectWorkflowEngaged(repoRoot)) {
    return legacyRunConfig(repoRoot);
  }
  const workItemId = activeWorkItemId(repoRoot);
  if (!workItemId) {
    throw new Error(
      'Governed workflow is active; set active work item via genesis-state start-story or start-one-off'
    );
  }
  return scopedRunConfig(repoRoot, workItemId);
}

/**
 * Optional mirror of project.active_work_item_id under .ai/ (not required for governance).
 * @param {string} repoRoot
 * @param {string} workItemId
 */
function mirrorLocalActivePointer(repoRoot, workItemId) {
  try {
    writeJsonAtomic(repoRoot, localActiveFile(repoRoot), {
      active_work_item_id: workItemId,
      updated_at: new Date().toISOString(),
    });
  } catch {
    /* private .ai may be absent on clone */
  }
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 */
function setActiveWorkItem(repoRoot, workItemId) {
  assertValidId(workItemId, 'work_item_id');
  const project = readProject(repoRoot);
  if (!project) throw new Error('Project store missing');
  updateJsonWithRevision(repoRoot, projectFile(repoRoot), (doc) => ({
    ...doc,
    workflow_governance_engaged: true,
    active_work_item_id: workItemId,
    revision: doc.revision + 1,
  }));
  mirrorLocalActivePointer(repoRoot, workItemId);
}

/**
 * One-time copy of legacy step files into scoped storage for the migrate work item only.
 * @param {string} repoRoot
 * @param {string} workItemId
 */
function adoptLegacyArtifactsOnce(repoRoot, workItemId, createdFiles = null, persistCreated = null) {
  assertValidId(workItemId, 'work_item_id');
  const project = readProject(repoRoot);
  if (!project) throw new Error('Project store missing');
  if (project.legacy_artifacts_adopted_by) {
    if (project.legacy_artifacts_adopted_by !== workItemId) {
      throw new Error(
        `Legacy artifacts already adopted by ${project.legacy_artifacts_adopted_by}`
      );
    }
    return;
  }
  for (const rels of Object.values(LEGACY_STEP_ARTIFACTS)) {
    for (const rel of rels) {
      const legacyFull = path.join(repoRoot, rel);
      if (!gfs.existsSync(repoRoot, rel)) continue;
      const scopedRel = scopedArtifactRel(workItemId, rel);
      const scopedFull = path.join(repoRoot, scopedRel);
      if (!gfs.existsSync(repoRoot, scopedRel)) {
        gfs.mkdirSync(repoRoot, path.dirname(scopedRel), { recursive: true });
        if (createdFiles) {
          const tracked = scopedRel.replace(/\\/g, '/');
          trackCreatedFile(createdFiles, tracked);
          if (persistCreated) persistCreated([...createdFiles]);
        }
        if (migrationTestHooks?.failBeforeAdoptionCopy) {
          throw new Error('migration test hook fail_before_adoption_copy');
        }
        gfs.copyFileSync(repoRoot, rel, scopedRel);
      }
    }
  }
  updateJsonWithRevision(repoRoot, projectFile(repoRoot), (doc) => ({
    ...doc,
    legacy_artifacts_adopted_by: workItemId,
    revision: doc.revision + 1,
  }));
}

/**
 * Mark story development started after explicit approval checks elsewhere.
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {{ mode?: string }} options
 */
function activateWorkItemForRun(repoRoot, workItemId, options = {}) {
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi) throw new Error(`Unknown work_item_id: ${workItemId}`);
  const mode = options.mode || wi.execution_mode || 'interactive';

  updateWorkItem(repoRoot, workItemId, (doc) => ({
    ...doc,
    status: 'active',
    workflow_position: doc.workflow_position === 'none' ? 'capture' : doc.workflow_position,
    execution_mode: mode,
    run_id: doc.run_id || `run-${Date.now()}`,
    revision: doc.revision + 1,
  }));

  if (!options.skipSetActive) {
    setActiveWorkItem(repoRoot, workItemId);
  }
  return readWorkItem(repoRoot, workItemId);
}


/**
 * @param {string} repoRoot
 * @param {{ project_id: string, planning_position?: string }} options
 */
function initProjectStore(repoRoot, options) {
  return withGovernedMutation(repoRoot, { kind: 'init_project' }, () => {
  if (stateStorePresent(repoRoot)) {
    throw new Error('Project store already initialized');
  }
  const projectId = assertValidId(options.project_id, 'project_id');
  const record = {
    schema_version: PROJECT_SCHEMA_VERSION,
    project_id: projectId,
    lifecycle: options.lifecycle || 'greenfield',
    planning_position: options.planning_position || 'greenfield',
    health: 'unknown',
    revision: 0,
    shared_revision: 0,
    workflow_governance_engaged: false,
    active_work_item_id: null,
    legacy_artifacts_adopted_by: null,
  };
  writeProject(repoRoot, record);
  return record;
  });
}

function trackCreatedFile(created, rel) {
  const normalized = rel.replace(/\\/g, '/');
  if (!created.includes(normalized)) created.push(normalized);
}

/**
 * @param {string} repoRoot
 * @param {object} spec
 */
function createWorkItem(repoRoot, spec) {
  return withGenesisStoreLock(repoRoot, () => createWorkItemInner(repoRoot, spec));
}

function createWorkItemInner(repoRoot, spec) {
  const workItemId = assertValidId(spec.work_item_id, 'work_item_id');
  if (readWorkItem(repoRoot, workItemId)) {
    throw new Error(`Work item already exists: ${workItemId}`);
  }
  const dependsOn = assertValidIdList(spec.depends_on || [], 'depends_on');
  assertNoSelfDependency(workItemId, dependsOn);
  if (spec.capture_issue_id) {
    const captureNorm = String(spec.capture_issue_id).toLowerCase();
    for (const other of readAllWorkItems(repoRoot)) {
      if (
        other.capture_issue_id &&
        String(other.capture_issue_id).toLowerCase() === captureNorm
      ) {
        throw new Error(
          `capture_issue_id ${spec.capture_issue_id} is already used by work item ${other.work_item_id}`
        );
      }
    }
  }
  const record = {
    schema_version: WORK_ITEM_SCHEMA_VERSION,
    work_item_id: workItemId,
    work_item_type: spec.work_item_type || 'story',
    capture_issue_id: spec.capture_issue_id ?? null,
    epic_id: spec.epic_id ?? null,
    phase_id: spec.phase_id ?? null,
    status: spec.status || 'draft',
    workflow_position: spec.workflow_position || 'none',
    execution_mode: spec.execution_mode || 'interactive',
    depends_on: dependsOn,
    steps_completed: spec.steps_completed || [],
    revision: 0,
    direct_workflow: spec.direct_workflow === true,
  };
  if (spec.story_start_approval_grandfathered != null || spec.grandfather_start_binding_hash != null) {
    throw new Error(
      "Upgraded story markers can't be set by hand. Run approve-start --confirm human, then start-story."
    );
  }
  if (spec.halted) {
    record.halted = true;
    record.halt_step = spec.halt_step ?? null;
    record.halt_reason = spec.halt_reason ?? null;
  }
  const wiRel = pathRel(repoRoot, workItemFile(repoRoot, workItemId));
  gfs.mkdirSync(repoRoot, path.dirname(wiRel), { recursive: true });
  if (gfs.existsSync(repoRoot, wiRel)) {
    throw new Error(`Work item already exists: ${workItemId}`);
  }
  writeWorkItem(repoRoot, record);
  return record;
}


const STEP_ORDER = [
  'capture',
  'explore',
  'design_decisions',
  'create_plan',
  'pre_implementation_checklist',
  'execute_plan',
  'code_review',
  'qa',
  'postmortem',
];

/**
 * @param {string} repoRoot
 * @param {object} config
 */
function governedExpectedNextStep(repoRoot, config) {
  if (!config || !config.steps?.length) return STEP_ORDER[0];
  const last = config.steps[config.steps.length - 1].name;
  const idx = STEP_ORDER.indexOf(last);
  if (idx === -1) return null;
  let next = STEP_ORDER[idx + 1] ?? null;
  if (next === 'qa' && last === 'code_review') {
    const workItemId = activeWorkItemId(repoRoot);
    if (workItemId) {
      const qa = readEffectiveQaResults(repoRoot, workItemId);
      if (qa && !qa.qa_incomplete && qa.final_passed === false) {
        return 'postmortem';
      }
    }
  }
  return next;
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {object[]} stepsCompleted
 */
function inferMigratedDeliveryOutcome(repoRoot, workItemId, stepsCompleted) {
  if (!stepsCompleted.some((s) => s.name === 'qa')) return null;
  const qa = readEffectiveQaResults(repoRoot, workItemId);
  if (!qa) return null;
  return qaJsonPassed(qa) ? 'succeeded' : 'failed';
}

/** Legacy relative artifact paths (basename preserved under per-work-item scope). */
const LEGACY_STEP_ARTIFACTS = {
  capture: ['.ai/context/last_capture.md'],
  explore: ['.ai/context/last_explore.md'],
  design_decisions: ['.ai/context/design_decisions.md'],
  create_plan: ['.ai/context/last_plan.md'],
  pre_implementation_checklist: ['.ai/context/pre_implementation_result.md'],
  code_review: ['.ai/context/code_review_changelog.md'],
  qa: ['.ai/context/test_results.json'],
  postmortem: [],
};

/**
 * @param {string} repoRoot
 * @returns {string | null}
 */
function activeWorkItemId(repoRoot) {
  if (!projectWorkflowEngaged(repoRoot)) return null;
  const project = readProject(repoRoot);
  return project?.active_work_item_id || null;
}

/**
 * Repo-relative path agents should write for a step artifact (governed vs legacy).
 * @param {string} repoRoot
 * @param {string} stepName
 */
function artifactWritePath(repoRoot, stepName) {
  const legacy = LEGACY_STEP_ARTIFACTS[stepName];
  if (!legacy?.length) return null;
  const workItemId = activeWorkItemId(repoRoot);
  if (workItemId) {
    return scopedArtifactRel(workItemId, legacy[0]);
  }
  return legacy[0];
}

/**
 * @param {string} repoRoot
 * @param {string} stepName
 * @returns {string[] | null} scoped paths when project store + active pointer; else null
 */
function resolveScopedStepArtifacts(repoRoot, stepName) {
  const workItemId = activeWorkItemId(repoRoot);
  if (!workItemId) return null;
  const legacy = LEGACY_STEP_ARTIFACTS[stepName];
  if (legacy === undefined) return null;
  return legacy.map((rel) => scopedArtifactRel(workItemId, rel));
}

/**
 * Reject artifact paths outside the active work item artifact directory when store is active.
 * @param {string} repoRoot
 * @param {string} artifactRel repo-relative POSIX path
 */
function assertArtifactInActiveScope(repoRoot, artifactRel) {
  if (!stateStorePresent(repoRoot)) return;
  const workItemId = activeWorkItemId(repoRoot);
  if (!workItemId) {
    throw new Error('Active work item required to validate scoped artifacts');
  }
  validateArtifactFileInWorkItemScope(repoRoot, artifactRel, workItemId);
}

/**
 * @param {string} repoRoot
 * @param {string} artifactRel
 * @param {string} workItemId
 */
function validateArtifactFileInWorkItemScope(repoRoot, artifactRel, workItemId) {
  const normalized = artifactRel.replace(/\\/g, '/');
  const prefix = `${scopedArtifactDirRel(workItemId)}/`;
  if (normalized !== scopedArtifactDirRel(workItemId) && !normalized.startsWith(prefix)) {
    throw new Error(
      `Artifact "${artifactRel}" is outside active work item scope (${scopedArtifactDirRel(workItemId)})`
    );
  }
  const full = path.join(repoRoot, normalized);
  if (!gfs.existsSync(repoRoot, pathRel(repoRoot, full))) {
    if (/test_results\.json$/i.test(normalized)) {
      const block = qaWorkflowBlockMessage(repoRoot, workItemId);
      if (block) throw new Error(block);
      if (!governedQaTestRunInProgress(repoRoot, workItemId)) {
        const effective = readEffectiveQaResults(repoRoot, workItemId);
        if (!effective || effective.qa_incomplete) {
          throw new Error(QA_INCOMPLETE_FRESH_RUN_MSG);
        }
      }
    }
    throw new Error(`Artifact missing: ${artifactRel}`);
  }
  if (gfs.lstatSync(repoRoot, pathRel(repoRoot, full)).isSymbolicLink()) {
    throw new Error(`Artifact path must not be a symbolic link: ${artifactRel}`);
  }
  const rootReal = gfs.repoRootReal(repoRoot);
  const scopedDir = path.join(rootReal, scopedArtifactDirRel(workItemId));
  if (gfs.existsSync(repoRoot, pathRel(repoRoot, scopedDir))) {
    if (gfs.lstatSync(repoRoot, pathRel(repoRoot, scopedDir)).isSymbolicLink()) {
      throw new Error(`Artifact scope directory must not be a symbolic link: ${workItemId}`);
    }
  } else {
    gfs.mkdirSync(repoRoot, pathRel(repoRoot, scopedDir), { recursive: true });
  }
  const fileReal = gfs.realpathSync(repoRoot, pathRel(repoRoot, full));
  const scopedReal = gfs.realpathSync(repoRoot, pathRel(repoRoot, scopedDir));
  if (!fileReal.startsWith(scopedReal + path.sep) && fileReal !== scopedReal) {
    throw new Error(`Artifact resolves outside work item scope: ${artifactRel}`);
  }
}

/**
 * @param {string} repoRoot
 * @param {string} relPath
 */
function hashArtifactFile(repoRoot, relPath) {
  const rel = gfs.resolveRepoRel(repoRoot, relPath);
  return crypto.createHash('sha256').update(gfs.readFileSync(repoRoot, rel)).digest('hex');
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 * @returns {string | null}
 */
function scopedQaResultsRel(repoRoot, workItemId) {
  return scopedArtifactRel(workItemId, '.ai/context/test_results.json');
}

function workItemQaLatestGeneration(wi) {
  const g = wi?.qa_latest_generation;
  return typeof g === 'number' && g >= 0 ? g : 0;
}

/** @param {object | null | undefined} wi */
function workItemQaReservedGeneration(wi) {
  const g = wi?.qa_latest_generation;
  return typeof g === 'number' && g >= 0 ? g : null;
}

/** @param {object | null | undefined} wi */
function workItemQaReservedExecutionId(wi) {
  const id = wi?.qa_execution_id;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/**
 * Publish only when caller execution id and generation exactly match the work item reservation.
 * @param {object} wi
 * @param {{ executionId?: string | null, generation?: number | null }} caller
 */
function qaExecutionMatchesWorkItemReservation(wi, caller) {
  const itemId = workItemQaReservedExecutionId(wi);
  const itemGen = workItemQaReservedGeneration(wi);
  const callerId = caller?.executionId;
  const callerGen = caller?.generation;
  if (
    !itemId ||
    itemGen == null ||
    typeof callerId !== 'string' ||
    !callerId ||
    typeof callerGen !== 'number'
  ) {
    return false;
  }
  return itemId === callerId && itemGen === callerGen;
}

function scopedQaExecutionDirRel(workItemId, executionId) {
  return path.posix.join(
    CONTEXT_GENESIS_DIR,
    'runs',
    workItemId,
    'artifacts',
    `qa_exec_${executionId}`
  );
}

/**
 * Reserve the next QA generation under the store lock.
 * @param {string} repoRoot
 * @param {string} workItemId
 */
function reserveGovernedQaExecution(repoRoot, workItemId) {
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi) throw new Error(`Unknown work item ${workItemId}`);
  const approval_binding_hash_at_reserve = hashStoryStartApprovalBinding(repoRoot, wi);
  const requirements_scope_hash_at_reserve = hashRequirementsScope(repoRoot);
  const generation = workItemQaLatestGeneration(wi) + 1;
  const executionId = crypto.randomUUID();
  recordGovernedQaHistoryOnReserve(repoRoot);
  if (qaHistoryTestHooks?.failAfterHistoryWriteBeforeWorkItem) {
    throw new Error(qaHistoryTestHooks.failAfterHistoryWriteBeforeWorkItem);
  }
  const updated = {
    ...wi,
    qa_latest_generation: generation,
    qa_execution_id: executionId,
    revision: wi.revision + 1,
  };
  writeWorkItem(repoRoot, updated);
  const dirRel = scopedQaExecutionDirRel(workItemId, executionId);
  gfs.mkdirSync(repoRoot, dirRel, { recursive: true });
  const metaRel = path.posix.join(dirRel, GOVERNED_QA_RESERVATION_BASENAME);
  writeJsonAtomic(repoRoot, path.join(repoRoot, metaRel), {
    execution_id: executionId,
    generation,
    work_item_id: workItemId,
    approval_binding_hash_at_reserve,
    requirements_scope_hash_at_reserve,
    reserved_at: new Date().toISOString(),
  });
  return {
    executionId,
    generation,
    workItemId,
    runId: wi.run_id ?? null,
    revision: updated.revision,
    reservedAtRevision: wi.revision,
    approval_binding_hash_at_reserve,
    requirements_scope_hash_at_reserve,
  };
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 */
function readQaResultsJson(repoRoot, workItemId) {
  const rel = scopedQaResultsRel(repoRoot, workItemId);
  const full = path.join(repoRoot, rel);
  if (!gfs.existsSync(repoRoot, pathRel(repoRoot, full))) return null;
  try {
    return JSON.parse(gfs.readFileSync(repoRoot, pathRel(repoRoot, full), 'utf-8'));
  } catch {
    return null;
  }
}

/** @param {object | null} qaJson */
function qaJsonPassed(qaJson) {
  return !!(qaJson && qaJson.final_passed === true && !qaJson.qa_incomplete);
}

/** @param {object | null | undefined} qa */
function qaResultHasGovernedMetadataKey(qa) {
  if (!qa || typeof qa !== 'object') return false;
  return (
    Object.prototype.hasOwnProperty.call(qa, 'published_generation') ||
    Object.prototype.hasOwnProperty.call(qa, 'execution_id') ||
    Object.prototype.hasOwnProperty.call(qa, 'generation')
  );
}

/** @param {object | null | undefined} qa */
function qaAuthoritativeHasGovernedMetadata(qa) {
  return qaResultHasGovernedMetadataKey(qa);
}

/**
 * @param {object} qa
 * @param {number | null} itemGen
 * @param {string | null} itemId
 */
function qaAuthoritativeGovernedMetadataValid(qa, itemGen, itemId) {
  if (typeof qa.published_generation !== 'number') return false;
  if (typeof qa.execution_id !== 'string' || !qa.execution_id) return false;
  if (itemGen == null || !itemId) return false;
  return qa.published_generation === itemGen && qa.execution_id === itemId;
}

/** @param {object | null | undefined} wi */
function workItemShowsQaReservation(wi) {
  if (!wi) return false;
  if (workItemQaReservedExecutionId(wi)) return true;
  const g = wi.qa_latest_generation;
  if (typeof g === 'number' && g > 0) return true;
  if (g != null && typeof g !== 'number') return true;
  return false;
}

function markQaIncomplete(qa) {
  const base = qa && typeof qa === 'object' ? qa : {};
  return { ...base, final_passed: false, qa_incomplete: true };
}

/**
 * Authoritative QA on disk, treating a newer reserved generation without publish as incomplete.
 * @param {string} repoRoot
 * @param {string} workItemId
 */
function readEffectiveQaResults(repoRoot, workItemId) {
  const wi = readWorkItem(repoRoot, workItemId);
  const qa = readQaResultsJson(repoRoot, workItemId);
  if (!wi) return qa;

  const itemGen = workItemQaReservedGeneration(wi);
  const itemId = workItemQaReservedExecutionId(wi);
  const reserved = workItemShowsQaReservation(wi);
  const reservationIncomplete =
    reserved && (itemGen == null || !itemId);

  if (reservationIncomplete) {
    return qa ? markQaIncomplete(qa) : markQaIncomplete(null);
  }

  if (!qa) {
    return reserved ? markQaIncomplete(null) : null;
  }

  if (qaResultHasGovernedMetadataKey(qa)) {
    if (!qaAuthoritativeGovernedMetadataValid(qa, itemGen, itemId)) {
      return markQaIncomplete(qa);
    }
    if (!qaEvidenceHashesCurrent(repoRoot, workItemId, qa)) {
      return markQaIncomplete(qa);
    }
    return qa;
  }

  if (reserved) {
    return markQaIncomplete(qa);
  }
  if (governedHistoryBlocksUntaggedLegacyQa(repoRoot, workItemId, qa)) {
    return markQaIncomplete(qa);
  }
  if (!qaEvidenceHashesCurrent(repoRoot, workItemId, qa)) {
    return markQaIncomplete(qa);
  }
  return qa;
}

/**
 * @param {object} wi
 * @param {string} repoRoot
 * @param {string} workItemId
 */
function resolveDeliveryOutcome(_wi, repoRoot, workItemId) {
  const wi = readWorkItem(repoRoot, workItemId);
  const raw = readQaResultsJson(repoRoot, workItemId);
  if (wi?.status === 'completed' && raw && qaJsonPassed(raw)) {
    return 'succeeded';
  }
  const effective = readEffectiveQaResults(repoRoot, workItemId);
  if (!effective) {
    throw new Error('Delivery outcome requires QA test_results.json evidence');
  }
  if (effective.qa_incomplete) {
    throw new Error('Delivery outcome requires complete QA evidence');
  }
  return qaJsonPassed(effective) ? 'succeeded' : 'failed';
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {object | null} runConfig
 */
function assertRunBindingMatchesWorkItem(repoRoot, workItemId, wi, runConfig) {
  if (!wi || !runConfig) return;
  if (runConfig.work_item_id && runConfig.work_item_id !== workItemId) {
    throw new Error('run_config work_item_id does not match active work item');
  }
  if (wi.run_id && runConfig.run_id && String(wi.run_id) !== String(runConfig.run_id)) {
    throw new Error('run_config run_id does not match work item run_id');
  }
}

/**
 * @param {object} wi
 * @param {object | null} runConfig
 */
function runConfigComparableSnapshot(config) {
  if (!config) return null;
  return {
    run_id: config.run_id ?? null,
    work_item_id: config.work_item_id ?? null,
    issue_id: config.issue_id ?? null,
    mode: config.mode ?? null,
    halted: !!config.halted,
    halt_step: config.halt_step ?? null,
    halt_reason: config.halt_reason ?? null,
    steps: (config.steps || []).map((s) => ({
      name: s.name,
      state_revision: s.state_revision ?? null,
    })),
  };
}

function runConfigRecordsEqual(derived, onDisk) {
  if (!derived || !onDisk) return false;
  return (
    JSON.stringify(runConfigComparableSnapshot(derived)) ===
    JSON.stringify(runConfigComparableSnapshot(onDisk))
  );
}

/**
 * @param {string} repoRoot
 * @param {object} workItem
 * @param {object | null} existingOnDisk
 */
function writeRunConfigDerivedCache(repoRoot, workItem, existingOnDisk = null) {
  const configPath = scopedRunConfig(repoRoot, workItem.work_item_id);
  const rel = pathRel(repoRoot, configPath);
  const prior =
    existingOnDisk !== undefined
      ? existingOnDisk
      : (() => {
          try {
            return readStateJsonConfined(repoRoot, rel);
          } catch {
            return null;
          }
        })();
  const derived = syncRunConfigFromWorkItem(workItem, prior || {});
  writeStateJsonConfined(repoRoot, rel, derived);
  return derived;
}

function assertAuthoritativeStepConsistency(wi, runConfig) {
  const wiSteps = wi.steps_completed || [];
  const runSteps = runConfig?.steps || [];
  if (runSteps.length > wiSteps.length) {
    throw new Error(
      'run_config has more completed steps than the work item; inspect the scoped run_config.json before continuing'
    );
  }
  const wiFinger = stepNamesFingerprint(wiSteps);
  const runFinger = stepNamesFingerprint(runSteps);
  if (wiSteps.length === runSteps.length && wiFinger === runFinger) {
    for (let i = 0; i < wiSteps.length; i += 1) {
      const wiRev = wiSteps[i].state_revision_at_completion;
      const runRev = runSteps[i].state_revision;
      if (
        wiRev != null &&
        runRev != null &&
        Number(wiRev) !== Number(runRev)
      ) {
        throw new Error(`Step ${wiSteps[i].name} state revision mismatch between records`);
      }
    }
  }
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 */
function verifyAllCompletedStepArtifactHashes(repoRoot, workItemId) {
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi) return;
  for (const step of wi.steps_completed || []) {
    verifyRecordedArtifactHashes(repoRoot, workItemId, step.artifacts || [], step.name);
  }
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {string[]} artifactRels
 * @param {string} stepName
 */
function verifyRecordedArtifactHashes(repoRoot, workItemId, artifactRels, stepName) {
  const wi = readWorkItem(repoRoot, workItemId);
  const prior = (wi?.steps_completed || []).find((s) => s.name === stepName);
  if (!prior?.artifact_content_hashes) return;
  for (const rel of artifactRels) {
    const norm = rel.replace(/\\/g, '/');
    const expected = prior.artifact_content_hashes[norm];
    if (!expected) continue;
    const actual = hashArtifactFile(repoRoot, rel);
    if (actual !== expected) {
      const effective = readEffectiveQaResults(repoRoot, workItemId);
      const wiVerify = readWorkItem(repoRoot, workItemId);
      if (
        stepName === 'qa' &&
        /test_results\.json$/i.test(norm) &&
        storyPastQaStep(wiVerify) &&
        effective &&
        !effective.qa_incomplete &&
        !qaJsonPassed(effective)
      ) {
        throw new Error(QA_FAILED_REMEDIATION_MSG);
      }
      const staleBlock = qaWorkflowBlockMessage(repoRoot, workItemId);
      if (stepName === 'qa' && /test_results\.json$/i.test(norm) && staleBlock) {
        throw new Error(staleBlock);
      }
      const qaArtifactRerun =
        stepName === 'qa' &&
        /test_results\.json$/i.test(norm) &&
        effective &&
        !effective.qa_incomplete &&
        qaJsonPassed(effective) &&
        qaEvidenceHashesCurrent(repoRoot, workItemId, effective);
      if (!qaArtifactRerun) {
        throw new Error(`Artifact content changed for ${rel} since recorded completion`);
      }
    }
  }
}

/**
 * @param {string} repoRoot
 * @param {string} rel
 */
function assertArtifactContentNonempty(repoRoot, rel, label) {
  const full = path.join(repoRoot, rel);
  const content = gfs.readFileSync(repoRoot, pathRel(repoRoot, full), 'utf-8').trim();
  if (content.length < 8) {
    throw new Error(`${label} artifact content too short`);
  }
}

/**
 * @param {string} repoRoot
 * @param {string} stepName
 * @param {string[]} artifactRels
 */
function validateGovernedStepGateContent(repoRoot, stepName, artifactRels) {
  if (!projectWorkflowEngaged(repoRoot)) return;
  const workItemId = activeWorkItemId(repoRoot);
  if (!workItemId) return;
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi) return;

  const configPath = scopedRunConfig(repoRoot, workItemId);
  const runConfig = readJsonFile(repoRoot, configPath);
  assertRunBindingMatchesWorkItem(repoRoot, workItemId, wi, runConfig);

  for (const rel of artifactRels) {
    validateArtifactFileInWorkItemScope(repoRoot, rel.replace(/\\/g, '/'), workItemId);
  }
  verifyAllCompletedStepArtifactHashes(repoRoot, workItemId);
  verifyRecordedArtifactHashes(repoRoot, workItemId, artifactRels, stepName);

  if (stepName === 'capture') {
    const captureRel = artifactRels[0];
    if (!captureRel) throw new Error('Capture artifact required');
    const full = path.join(repoRoot, captureRel);
    const content = gfs.readFileSync(repoRoot, pathRel(repoRoot, full), 'utf-8');
    const match = content.match(/^# Issue ID\s*\r?\n(.+)/m);
    const issueId = match ? match[1].trim() : null;
    if (!issueId) throw new Error('Capture artifact missing Issue ID');
    if (wi.capture_issue_id && issueId !== wi.capture_issue_id) {
      throw new Error(
        `Capture issue id ${issueId} does not match work item ${wi.capture_issue_id}`
      );
    }
    if (wi.run_id && runConfig?.run_id && runConfig.run_id !== wi.run_id) {
      throw new Error('Capture gate run_id does not match active run');
    }
  }

  if (stepName === 'explore') {
    const rel = artifactRels.find((r) => r.includes('last_explore')) || artifactRels[0];
    assertArtifactContentNonempty(repoRoot, rel, 'Explore');
  }

  if (stepName === 'design_decisions') {
    const rel = artifactRels.find((r) => r.includes('design_decisions')) || artifactRels[0];
    assertArtifactContentNonempty(repoRoot, rel, 'Design decisions');
  }

  if (stepName === 'create_plan') {
    const planRel = artifactRels.find((r) => r.includes('last_plan')) || artifactRels[0];
    const captureId = wi.capture_issue_id;
    const planContent = gfs.readFileSync(repoRoot, planRel, 'utf-8');
    const planMatch = planContent.match(/^# Issue ID\s*\r?\n(.+)/m);
    const planId = planMatch ? planMatch[1].trim() : null;
    if (captureId && planId && captureId !== planId) {
      throw new Error(`Plan issue id ${planId} does not match capture ${captureId}`);
    }
    assertArtifactContentNonempty(repoRoot, planRel, 'Plan');
  }

  if (stepName === 'pre_implementation_checklist') {
    const rel =
      artifactRels.find((r) => r.includes('pre_implementation')) || artifactRels[0];
    assertArtifactContentNonempty(repoRoot, rel, 'Pre-implementation');
  }

  if (stepName === 'code_review') {
    const rel = artifactRels.find((r) => r.includes('code_review')) || artifactRels[0];
    assertArtifactContentNonempty(repoRoot, rel, 'Code review');
  }

  if (stepName === 'qa') {
    assertQaEvidencePassesWorkflowGate(repoRoot, workItemId, {
      qaStepMessage: 'QA gate needs the newest test run to finish and pass.',
    });
  }

  if (stepName === 'postmortem') {
    assertQaEvidencePassesWorkflowGate(repoRoot, workItemId, { forPostmortem: true });
    const closureRel = artifactRels.find((r) => /closure_/i.test(r) && r.endsWith('.md'));
    const postRel = artifactRels.find(
      (r) => /postmortem/i.test(path.basename(r)) && r.endsWith('.md') && r !== closureRel
    );
    if (!postRel) throw new Error('Postmortem requires postmortem.md artifact');
    if (!closureRel) throw new Error('Postmortem requires closure_<ISSUE_ID>.md artifact');
    assertArtifactContentNonempty(repoRoot, postRel, 'Postmortem');
    assertArtifactContentNonempty(repoRoot, closureRel, 'Closure');
  }
}

/** @param {string} repoRoot @param {string[]} artifactRels @param {string} hint */
function parseIssueIdFromArtifact(repoRoot, artifactRels, hint) {
  const rel =
    artifactRels.find((r) => r.includes(hint === 'capture' ? 'capture' : hint)) ||
    scopedArtifactRel(activeWorkItemId(repoRoot) || '', `.ai/context/last_${hint}.md`);
  const full = path.join(repoRoot, rel);
  if (!gfs.existsSync(repoRoot, pathRel(repoRoot, full))) return null;
  const content = gfs.readFileSync(repoRoot, pathRel(repoRoot, full), 'utf-8');
  const match = content.match(/^# Issue ID\s*\r?\n(.+)/m);
  return match ? match[1].trim() : null;
}

/**
 * @param {object} workItem
 * @param {object | null} existingConfig
 */
function syncRunConfigFromWorkItem(workItem, existingConfig) {
  return {
    ...(existingConfig || {}),
    run_id: workItem.run_id || existingConfig?.run_id || `run-${Date.now()}`,
    issue_id: workItem.capture_issue_id || existingConfig?.issue_id || null,
    work_item_id: workItem.work_item_id,
    mode: workItem.execution_mode || existingConfig?.mode || 'interactive',
    reflect: existingConfig?.reflect || false,
    started_at: existingConfig?.started_at || new Date().toISOString(),
    halted: !!workItem.halted,
    halt_step: workItem.halt_step || null,
    halt_reason: workItem.halt_reason || null,
    steps: (workItem.steps_completed || []).map((s) => ({
      name: s.name,
      status: 'completed',
      completed_at: s.completed_at,
      artifacts: s.artifacts || [],
      work_item_id: workItem.work_item_id,
      run_id: workItem.run_id || existingConfig?.run_id || null,
      state_revision:
        s.state_revision_at_completion != null ? s.state_revision_at_completion : workItem.revision,
      artifact_content_hashes: s.artifact_content_hashes || null,
    })),
  };
}

function stepNamesFingerprint(steps) {
  return steps.map((s) => s.name).join('\0');
}

/**
 * @param {string} repoRoot
 * @param {string} haltStep
 * @param {string} reason
 */
/**
 * @param {string} repoRoot
 * @param {string} haltStep
 * @param {string} reason
 */
function haltRunGoverned(repoRoot, haltStep, reason) {
  const workItemId = activeWorkItemId(repoRoot);
  if (!workItemId) throw new Error('No active work item to halt');
  return withGovernedMutation(repoRoot, { kind: 'halt', workItemId }, () => {
    recoverRunState(repoRoot);
    const wi = readWorkItem(repoRoot, workItemId);
    const existing = readRunConfigCacheBestEffort(repoRoot, workItemId) || {};
    assertRunBindingMatchesWorkItem(repoRoot, workItemId, wi, existing);
    assertAuthoritativeStepConsistency(wi, existing);
    const nextWi = updateWorkItemInner(repoRoot, workItemId, (doc) => ({
      ...doc,
      status: 'blocked',
      halted: true,
      halt_step: haltStep,
      halt_reason: reason,
      revision: doc.revision + 1,
    }));
    if (haltRunTestHooks?.failAfterWorkItem) {
      throw new Error('haltRunGoverned test hook fail_after_work_item');
    }
    return writeRunConfigDerivedCache(repoRoot, nextWi, existing);
  });
}

/** @deprecated use haltRunGoverned */
function haltActiveWorkItem(repoRoot, haltStep, reason) {
  return haltRunGoverned(repoRoot, haltStep, reason);
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 */
let haltRunTestHooks = null;
function __setHaltRunTestHooksForTests(hooks) {
  haltRunTestHooks = hooks;
}

function clearWorkItemHalt(repoRoot, workItemId) {
  assertValidId(workItemId, 'work_item_id');
  return withGovernedMutation(repoRoot, { kind: 'clear_halt', workItemId }, () => {
    const wi = readWorkItem(repoRoot, workItemId);
    if (!wi) throw new Error(`Unknown work_item_id: ${workItemId}`);
    if (!wi.halted) return wi;
    const existing = readRunConfigCacheBestEffort(repoRoot, workItemId) || {};
    const nextWi = updateWorkItemInner(repoRoot, workItemId, (doc) => ({
      ...doc,
      halted: false,
      halt_step: null,
      halt_reason: null,
      status: 'active',
      revision: doc.revision + 1,
    }));
    if (clearHaltTestHooks?.failAfterWorkItem) {
      throw new Error('clearWorkItemHalt test hook fail_after_work_item');
    }
    writeRunConfigDerivedCache(repoRoot, nextWi, existing);
    return nextWi;
  });
}

let clearHaltTestHooks = null;
function __setClearHaltTestHooksForTests(hooks) {
  clearHaltTestHooks = hooks;
}

let startStoryTestHooks = null;
function __setStartStoryTestHooksForTests(hooks) {
  startStoryTestHooks = hooks;
}

/**
 * @param {string} repoRoot
 * @param {{ authorizedByStateCli?: boolean }} options
 */
function assertMayInitRun(repoRoot, options = {}) {
  if (!projectWorkflowEngaged(repoRoot)) return;
  if (options.authorizedByStateCli) return;
  throw new Error(
    'genesis-run init bypasses governed workflow; use genesis-state start-story or start-one-off'
  );
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 */
function assertStoryDependenciesMet(repoRoot, workItemId) {
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi) throw new Error(`Unknown work_item_id: ${workItemId}`);
  for (const depId of wi.depends_on || []) {
    const dep = readWorkItem(repoRoot, depId);
    if (!dep || dep.status !== 'completed' || dep.delivery_outcome !== 'succeeded') {
      throw new Error(`Dependency not satisfied: ${depId}`);
    }
  }
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 */
function assertSequentialSingleActiveStory(repoRoot, workItemId) {
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi || wi.work_item_type !== 'story') return;
  const items = readAllWorkItems(repoRoot);
  for (const other of items) {
    if (other.work_item_id === workItemId) continue;
    if (other.work_item_type !== 'story') continue;
    if (other.status === 'active' && other.workflow_position !== 'none') {
      throw new Error(
        `Another story is active (${other.work_item_id}); complete it or halt it before starting ${workItemId}`
      );
    }
  }
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {{ mode?: string, initRun?: Function }} options
 */
function startStoryDevelopment(repoRoot, workItemId, options = {}) {
  return withGenesisStoreLock(repoRoot, () =>
    startStoryDevelopmentInner(repoRoot, workItemId, options)
  );
}

function startStoryDevelopmentInner(repoRoot, workItemId, options = {}) {
  assertValidId(workItemId, 'work_item_id');
  assertGovernedMutationAllowed(repoRoot, { kind: 'story_start', workItemId });
  assertNoBlockingUnmigratedLegacyRun(repoRoot);
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi) throw new Error(`Unknown work_item_id: ${workItemId}`);
  if (wi.work_item_type !== 'story') {
    throw new Error('start-story applies only to work_item_type story');
  }
  const project = readProject(repoRoot);
  const projectMode = require('./genesis-project-mode.js');
  const resumingSame = storyDevelopmentHasStarted(repoRoot, workItemId);

  assertStoryStartTransition(repoRoot, workItemId, {
    mode: options.mode,
    resuming: resumingSame,
  });
  if (options.mode) {
    projectMode.assertExecutionModeChangeAllowed(repoRoot, workItemId, options.mode);
  }
  assertStoryDependenciesMet(repoRoot, workItemId);
  assertSequentialSingleActiveStory(repoRoot, workItemId);

  setActiveWorkItem(repoRoot, workItemId);
  if (project?.lifecycle === 'greenfield') {
    updateJsonWithRevision(repoRoot, projectFile(repoRoot), (doc) => ({
      ...doc,
      lifecycle: 'initial_development',
      revision: doc.revision + 1,
    }));
  }
  if (!resumingSame) {
    activateWorkItemForRun(repoRoot, workItemId, { mode: options.mode, skipSetActive: true });
  } else {
    updateWorkItem(repoRoot, workItemId, (doc) => ({
      ...doc,
      status: 'active',
      execution_mode: options.mode || doc.execution_mode,
      revision: doc.revision + 1,
    }));
  }

  if (startStoryTestHooks?.failAfterWorkItem) {
    throw new Error('startStoryDevelopment test hook fail_after_work_item');
  }

  const wiAfter = readWorkItem(repoRoot, workItemId);
  writeRunConfigDerivedCache(repoRoot, wiAfter, readRunConfigCacheBestEffort(repoRoot, workItemId));

  if (startStoryTestHooks?.failBeforeInitRun) {
    throw new Error('startStoryDevelopment test hook fail_before_init_run');
  }

  if (!options.initRun) {
    throw new Error('startStoryDevelopment requires initRun (inject from genesis-run)');
  }
  const mode = options.mode || wiAfter.execution_mode || 'interactive';
  return {
    work_item: wiAfter,
    run: options.initRun(repoRoot, {
      mode,
      authorizedByStateCli: true,
      workItemId,
      preserveSteps: resumingSame,
    }),
  };
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {{ mode?: string, initRun?: Function }} options
 */
function startOneOffWork(repoRoot, workItemId, options = {}) {
  return withGenesisStoreLock(repoRoot, () =>
    startOneOffWorkInner(repoRoot, workItemId, options)
  );
}

function startOneOffWorkInner(repoRoot, workItemId, options = {}) {
  assertValidId(workItemId, 'work_item_id');
  assertGovernedMutationAllowed(repoRoot, { kind: 'story_start', workItemId });
  assertNoBlockingUnmigratedLegacyRun(repoRoot);
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi) throw new Error(`Unknown work_item_id: ${workItemId}`);
  if (!ONE_OFF_TYPES.has(wi.work_item_type)) {
    throw new Error(
      'start-one-off applies only to bug, design_investigation, or adhoc work items'
    );
  }
  const project = readProject(repoRoot);
  const resumingSame =
    project?.active_work_item_id === workItemId &&
    (wi.status === 'active' || wi.status === 'blocked') &&
    (wi.steps_completed || []).length > 0;

  assertStoryStartTransition(repoRoot, workItemId, {
    mode: options.mode,
    resuming: resumingSame,
  });
  assertStoryDependenciesMet(repoRoot, workItemId);

  setActiveWorkItem(repoRoot, workItemId);
  if (!resumingSame) {
    activateWorkItemForRun(repoRoot, workItemId, { mode: options.mode, skipSetActive: true });
  } else {
    updateWorkItemInner(repoRoot, workItemId, (doc) => ({
      ...doc,
      status: 'active',
      execution_mode: options.mode || doc.execution_mode,
      revision: doc.revision + 1,
    }));
    writeRunConfigDerivedCache(repoRoot, readWorkItem(repoRoot, workItemId), readRunConfigCacheBestEffort(repoRoot, workItemId));
  }
  if (!options.initRun) {
    throw new Error('startOneOffWork requires initRun (inject from genesis-run)');
  }
  const mode = options.mode || readWorkItem(repoRoot, workItemId).execution_mode || 'interactive';
  return {
    work_item: readWorkItem(repoRoot, workItemId),
    run: options.initRun(repoRoot, {
      mode,
      authorizedByStateCli: true,
      workItemId,
      preserveSteps: resumingSame,
    }),
  };
}

/**
 * @param {string} repoRoot
 * @param {string} evidenceFull
 */
function assertOperationalBaselineEvidenceContent(repoRoot, evidenceFull) {
  const content = gfs.readFileSync(repoRoot, pathRel(repoRoot, evidenceFull), 'utf-8').trim();
  if (content.length < 40) {
    throw new Error('Operational baseline evidence must be substantive (at least 40 characters)');
  }
  if (!/^#\s+.+/m.test(content) && !/^##\s+/m.test(content)) {
    throw new Error('Operational baseline evidence must include a markdown heading');
  }
  if (/^(x|test|todo)\s*$/i.test(content)) {
    throw new Error('Operational baseline evidence is not acceptable placeholder text');
  }
}

/**
 * @param {string} repoRoot
 * @param {{ note?: string }} options
 */
function recordOperationalBaseline(repoRoot, options = {}) {
  return withGenesisStoreLock(repoRoot, () => {
    const project = readProject(repoRoot);
    if (!project) throw new Error('No Genesis project yet. Run init-project first.');
    const evidencePath = options.evidence_path;
    if (!evidencePath || typeof evidencePath !== 'string') {
      throw new Error('Operational baseline requires evidence_path to an existing file');
    }
    const evidenceRel = evidencePath.replace(/\\/g, '/');
    resolveConfinedPath(repoRoot, evidenceRel);
    if (!gfs.existsSync(repoRoot, evidenceRel)) {
      throw new Error(`Operational baseline evidence missing: ${evidenceRel}`);
    }
    assertOperationalBaselineEvidenceContent(repoRoot, path.join(repoRoot, evidenceRel));
    const next = {
      ...project,
      lifecycle: 'operational',
      planning_position: project.planning_position || 'backlog_established',
      operational_baseline: {
        recorded_at: new Date().toISOString(),
        note: options.note || 'explicit operational baseline acceptance (local record)',
        evidence_path: evidenceRel,
        acceptance_type: 'operational_baseline',
        authenticated: false,
      },
      revision: project.revision + 1,
    };
    writeProject(repoRoot, next);
    return next;
  });
}

/**
 * @param {string} repoRoot
 * @param {string[]} artifactPaths
 */
function listMissingArtifacts(repoRoot, artifactPaths) {
  const missing = [];
  for (const artifact of artifactPaths) {
    const full = path.isAbsolute(artifact) ? artifact : path.join(repoRoot, artifact);
    if (!gfs.existsSync(repoRoot, pathRel(repoRoot, full))) missing.push(artifact);
  }
  return missing;
}

/**
 * @param {string} repoRoot
 */
function buildProjectStatus(repoRoot) {
  const storeKind = activeStoreKind(repoRoot);
  const project = readProject(repoRoot);
  const workItems = readAllWorkItems(repoRoot);
  const backlog = readBacklog(repoRoot);
  const activeId = project?.active_work_item_id || null;
  const nextStory = backlog ? selectNextEligibleStory(repoRoot) : { next: null, reason: 'No backlog' };

  const activeWi = activeId ? workItems.find((w) => w.work_item_id === activeId) : null;

  let activeWorkItemSummary = null;
  if (
    activeWi &&
    (activeWi.status === 'active' || activeWi.status === 'blocked') &&
    activeWi.workflow_position !== 'none'
  ) {
    const scoped = resolveScopedStepArtifacts(repoRoot, activeWi.workflow_position);
    const artifacts = scoped || LEGACY_STEP_ARTIFACTS[activeWi.workflow_position] || [];
    const onDisk = readRunConfigCacheBestEffort(repoRoot, activeWi.work_item_id);
    const runConfig = syncRunConfigFromWorkItem(activeWi, onDisk || {});
    const workflowNext = projectWorkflowEngaged(repoRoot)
      ? governedExpectedNextStep(repoRoot, runConfig)
      : null;
    const effectiveQa = readEffectiveQaResults(repoRoot, activeWi.work_item_id);
    const reserved = workItemShowsQaReservation(activeWi);
    const incomplete = !!effectiveQa?.qa_incomplete;
    const passed = qaJsonPassed(effectiveQa);
    const failedComplete =
      effectiveQa &&
      !incomplete &&
      effectiveQa.final_passed === false &&
      workflowNext === 'postmortem';
    let progressionHint = null;
    if (failedComplete) {
      progressionHint = 'rerun QA';
    } else if (incomplete || (reserved && !passed)) {
      progressionHint = 'finish QA';
    }
    activeWorkItemSummary = {
      work_item_id: activeWi.work_item_id,
      status: activeWi.status,
      halted: !!activeWi.halted,
      halt_step: activeWi.halt_step ?? null,
      workflow_position: activeWi.workflow_position,
      workflow_next_step: workflowNext,
      progression_hint: progressionHint,
      missing_artifacts: listMissingArtifacts(repoRoot, artifacts),
    };
  }

  const greenfieldIdle =
    project &&
    project.lifecycle === 'greenfield' &&
    project.planning_position === 'greenfield' &&
    !activeId &&
    (!backlog || !(backlog.stories || []).length);

  const backlogApproval = backlog
    ? require('./genesis-project-mode.js').getBacklogApprovalStatus(repoRoot)
    : null;

  const mig = readMigrationState(repoRoot);

  return {
    store: storeKind,
    governance_engaged: projectWorkflowEngaged(repoRoot),
    migration_status: mig?.status || null,
    project_lifecycle: project?.lifecycle || null,
    planning_position: project?.planning_position || null,
    operational_baseline_recorded: !!project?.operational_baseline,
    project,
    active_work_item_id: activeId,
    active_work_item: activeWorkItemSummary,
    work_items: workItems,
    backlog,
    backlog_approval: backlogApproval,
    next_eligible_story: nextStory.next,
    next_eligible_reason: nextStory.reason,
    suggested_next: greenfieldIdle
      ? 'ideation_or_project_definition'
      : activeWorkItemSummary
        ? 'resume_story_development'
        : backlog && backlogApproval && !backlogApproval.approved
          ? 'approve_backlog'
          : nextStory.next
            ? 'approve_and_start_story'
            : null,
  };
}

/**
 * Persist workflow step to work item (locked), used inside persistStepCompletion.
 * @returns {{ workItem: object, state_revision: number }}
 */
function applyStepToActiveWorkItem(repoRoot, stepName, artifacts) {
  if (!stateStorePresent(repoRoot)) return { workItem: null, state_revision: null };
  const workItemId = activeWorkItemId(repoRoot);
  if (!workItemId) return { workItem: null, state_revision: null };

  const workItem = updateWorkItemInner(repoRoot, workItemId, (doc) => {
    const steps = [...(doc.steps_completed || [])];
    const prior = steps.find((s) => s.name === stepName);
    if (prior) {
      for (const artifactRel of artifacts) {
        const norm = artifactRel.replace(/\\/g, '/');
        const expected = prior.artifact_content_hashes?.[norm];
        if (expected) {
          const actual = hashArtifactFile(repoRoot, artifactRel);
          if (actual !== expected) {
            throw new Error(`Artifact content changed for ${artifactRel} since recorded completion`);
          }
        }
      }
      return { ...doc, revision: doc.revision };
    }
    const artifactHashes = {};
    for (const artifactRel of artifacts) {
      artifactHashes[artifactRel.replace(/\\/g, '/')] = hashArtifactFile(repoRoot, artifactRel);
    }
    const completionRevision = doc.revision + 1;
    steps.push({
      name: stepName,
      completed_at: new Date().toISOString(),
      artifacts,
      artifact_content_hashes: artifactHashes,
      state_revision_at_completion: completionRevision,
      recoverability: 'local',
    });
    let workflowPosition;
    let status = doc.status;
    let deliveryOutcome = doc.delivery_outcome ?? null;
    if (stepName === 'postmortem') {
      workflowPosition = 'none';
      status = 'completed';
      deliveryOutcome = resolveDeliveryOutcome(
        { ...doc, steps_completed: steps },
        repoRoot,
        workItemId
      );
      const projectMode = require('./genesis-project-mode.js');
      const backlogRow = backlogRowForWorkItem(repoRoot, workItemId);
      if (backlogRow) {
        doc.completed_backlog_snapshot = projectMode.normalizeBacklogStoryRow(backlogRow);
      }
    } else if (stepName === 'qa') {
      const idx = STEP_ORDER.indexOf(stepName);
      workflowPosition = STEP_ORDER[idx + 1] || 'none';
      status = 'active';
      assertQaEvidencePassesWorkflowGate(repoRoot, workItemId);
      deliveryOutcome = 'succeeded';
    } else {
      const idx = STEP_ORDER.indexOf(stepName);
      workflowPosition = STEP_ORDER[idx + 1] || 'none';
      status = 'active';
    }
    return {
      ...doc,
      steps_completed: steps,
      workflow_position: workflowPosition,
      status,
      delivery_outcome: deliveryOutcome,
      revision: doc.revision + 1,
    };
  });
  return { workItem, state_revision: workItem.revision };
}

/**
 * Work item update first (locked), then atomic run_config write.
 * @param {string} repoRoot
 * @param {{ stepName: string, artifacts: string[], config: object }} payload
 */
/** @type {{ failAfterWorkItem?: boolean, failBeforeRunConfig?: boolean } | null} */
let persistStepCompletionTestHooks = null;

/** Test-only injection for dual-write fault simulation. */
function __setPersistStepCompletionTestHooksForTests(hooks) {
  persistStepCompletionTestHooks = hooks;
}

function persistStepCompletion(repoRoot, payload) {
  const { stepName, artifacts } = payload;
  const workItemId = activeWorkItemId(repoRoot);

  if (!stateStorePresent(repoRoot) || !workItemId || !projectWorkflowEngaged(repoRoot)) {
    const configPath = resolveRunConfigPath(repoRoot);
    writeJsonAtomic(repoRoot, configPath, payload.config);
    return { state_revision: null, configPath };
  }

  const result = completeGovernedStep(repoRoot, {
    stepName,
    gateArtifacts: artifacts,
    skipGateCheck: true,
    logDecisionRow: null,
  });
  return { state_revision: result.state_revision ?? null, configPath: scopedRunConfig(repoRoot, workItemId) };
}

/**
 * Reconcile run_config from work item when dual-write order left them inconsistent.
 * @param {string} repoRoot
 */
function readRunConfigCacheBestEffort(repoRoot, workItemId) {
  const rel = pathRel(repoRoot, scopedRunConfig(repoRoot, workItemId));
  if (!gfs.existsSync(repoRoot, rel)) return null;
  try {
    return readStateJsonConfined(repoRoot, rel);
  } catch {
    return null;
  }
}

function recoverRunStateInner(repoRoot) {
  if (!stateStorePresent(repoRoot)) return { recovered: false, reason: 'no_project_store' };
  const workItemId = activeWorkItemId(repoRoot);
  if (!workItemId) return { recovered: false, reason: 'no_active_work_item' };
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi) return { recovered: false, reason: 'missing_work_item' };

  const existing = readRunConfigCacheBestEffort(repoRoot, workItemId);
  const derived = syncRunConfigFromWorkItem(wi, existing || {});

  const wiSteps = wi.steps_completed || [];
  const runSteps = existing?.steps || [];
  const runIdOk =
    !existing?.run_id || !wi.run_id || String(existing.run_id) === String(wi.run_id);

  if (
    !runIdOk &&
    wiSteps.length === runSteps.length &&
    stepNamesFingerprint(wiSteps) === stepNamesFingerprint(runSteps) &&
    runSteps.length > 0
  ) {
    throw new Error('run_config run_id does not match work item run_id');
  }

  if (runSteps.length > wiSteps.length) {
    throw new Error(
      'run_config has more completed steps than the work item; inspect the scoped run_config.json before continuing'
    );
  }

  if (existing) {
    try {
      assertAuthoritativeStepConsistency(wi, existing);
    } catch (err) {
      if (wiSteps.length === runSteps.length) {
        throw err;
      }
    }
  }

  const backfill = () => {
    const { backfillDecisionLogFromWorkItem } = require('../scripts/decision-log.js');
    return backfillDecisionLogFromWorkItem(repoRoot, wi.steps_completed || [], {
      work_item_id: workItemId,
      run_id: wi.run_id || 'none',
    });
  };

  if (runConfigRecordsEqual(derived, existing) && existing) {
    const decisionsBackfilled = backfill();
    return {
      recovered: false,
      reason: 'already_consistent',
      work_item_id: workItemId,
      decisions_backfilled: decisionsBackfilled,
    };
  }

  const rebuilt = writeRunConfigDerivedCache(repoRoot, wi, existing);
  const decisionsBackfilled = backfill();
  return {
    recovered: true,
    source: 'work_item',
    work_item_id: workItemId,
    config: rebuilt,
    decisions_backfilled: decisionsBackfilled,
  };
}

function recoverRunState(repoRoot) {
  if (getStoreLockDepth(repoRoot) > 0) return recoverRunStateInner(repoRoot);
  return withGenesisStoreLock(repoRoot, () => recoverRunStateInner(repoRoot));
}

function readGovernedRunConfigWithoutRecovery(repoRoot) {
  const workItemId = activeWorkItemId(repoRoot);
  if (!workItemId) return null;
  const existing = readRunConfigCacheBestEffort(repoRoot, workItemId);
  if (existing) return existing;
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi) return null;
  return syncRunConfigFromWorkItem(wi, {});
}

/**
 * Status snapshot with optional recovery under the store lock.
 * @param {string} repoRoot
 */
function buildStatusSnapshot(repoRoot) {
  if (!stateStorePresent(repoRoot)) {
    return { status: buildProjectStatus(repoRoot), recovery: null, readOnly: false };
  }
  try {
    return withGenesisStoreLock(repoRoot, () => {
      let recovery = null;
      if (projectWorkflowEngaged(repoRoot)) {
        recovery = recoverRunStateInner(repoRoot);
      }
      return { status: buildProjectStatus(repoRoot), recovery, readOnly: false };
    });
  } catch (err) {
    if (err.code === 'GENESIS_STORE_LOCK_BUSY') {
      return {
        status: buildProjectStatus(repoRoot),
        recovery: null,
        readOnly: true,
        lock_busy: true,
      };
    }
    throw err;
  }
}

/**
 * Governed step completion: validate and persist under the store lock (work item authoritative).
 * @param {string} repoRoot
 * @param {object} payload
 * @param {string} payload.stepName
 * @param {string[]} payload.gateArtifacts
 * @param {boolean} [payload.skipGateCheck]
 * @param {() => void} [payload.logDecisionRow]
 */
function completeGovernedStep(repoRoot, payload) {
  const {
    stepName,
    gateArtifacts,
    customArtifacts,
    mergeArtifacts,
    validateFileGate,
    skipGateCheck,
    logDecisionRow,
  } = payload;
  const preMerged =
    gateArtifacts ||
    (mergeArtifacts
      ? mergeArtifacts(stepName, customArtifacts || [])
      : customArtifacts || []);

  return withGovernedMutation(
    repoRoot,
    { kind: 'step', stepName, artifacts: preMerged },
    () => {
    recoverRunState(repoRoot);
    const workItemId = activeWorkItemId(repoRoot);
    if (!workItemId) throw new Error('Active work item required for governed step completion');

    const mergedArtifacts = preMerged;

    const wi = readWorkItem(repoRoot, workItemId);
    const onDisk = readRunConfigCacheBestEffort(repoRoot, workItemId);
    const config = syncRunConfigFromWorkItem(wi, onDisk || {});

    if (config.halted) {
      throw new Error(`Run halted at ${config.halt_step}: ${config.halt_reason}`);
    }

    const next = governedExpectedNextStep(repoRoot, config);
    const stepsDone = (wi.steps_completed || []).map((s) => s.name);
    const lastDone = stepsDone.length ? stepsDone[stepsDone.length - 1] : null;
    if (lastDone === stepName) {
      if (!skipGateCheck && validateFileGate) {
        const gate = validateFileGate(repoRoot, stepName, mergedArtifacts);
        if (!gate.valid) {
          throw new Error(`Step gate failed for "${stepName}": missing ${gate.missing.join(', ')}`);
        }
      }
      verifyRecordedArtifactHashes(repoRoot, workItemId, mergedArtifacts, stepName);
      writeRunConfigDerivedCache(repoRoot, wi, onDisk);
      return { config: syncRunConfigFromWorkItem(wi, onDisk || {}), idempotent: true };
    }
    if (stepName === 'postmortem') {
      assertQaEvidencePassesWorkflowGate(repoRoot, workItemId, { forPostmortem: true });
    }
    if (next && next !== stepName) {
      if (stepName === 'qa' && !stepsDone.includes('qa')) {
        assertQaEvidencePassesWorkflowGate(repoRoot, workItemId);
      }
      throw new Error(`Step order violation: expected "${next}", got "${stepName}"`);
    }

    if (!skipGateCheck) {
      if (validateFileGate) {
        const gate = validateFileGate(repoRoot, stepName, mergedArtifacts);
        if (!gate.valid) {
          throw new Error(`Step gate failed for "${stepName}": missing ${gate.missing.join(', ')}`);
        }
      }
      validateGovernedStepGateContent(repoRoot, stepName, mergedArtifacts);
    }

    const applied = applyStepToActiveWorkItem(repoRoot, stepName, mergedArtifacts);
    if (persistStepCompletionTestHooks?.failAfterWorkItem) {
      throw new Error('persistStepCompletion test hook fail_after_work_item');
    }
    if (persistStepCompletionTestHooks?.failBeforeRunConfig) {
      throw new Error('persistStepCompletion test hook fail_before_run_config');
    }

    const wiAfter = applied.workItem;
    const rebuilt = writeRunConfigDerivedCache(repoRoot, wiAfter, onDisk);

    if (logDecisionRow) {
      logDecisionRow();
    } else if (!__governedStepSuppressDecisionLog) {
      try {
        const { logStepComplete } = require('../scripts/decision-log.js');
        logStepComplete(repoRoot, stepName, mergedArtifacts, {
          work_item_id: workItemId,
          run_id: wiAfter.run_id || 'none',
        });
      } catch {
        /* optional */
      }
    }

    return { config: rebuilt, state_revision: applied.state_revision, idempotent: false };
  }
  );
}

let __governedStepSuppressDecisionLog = false;
function __setGovernedStepSuppressDecisionLogForTests(value) {
  __governedStepSuppressDecisionLog = value;
}

/** @deprecated use persistStepCompletion */
function recordStepOnActiveWorkItem(repoRoot, stepName, artifacts) {
  const { workItem } = applyStepToActiveWorkItem(repoRoot, stepName, artifacts);
  return workItem;
}

module.exports = {
  PROJECT_SCHEMA_VERSION,
  WORK_ITEM_SCHEMA_VERSION,
  BACKLOG_SCHEMA_VERSION,
  APPROVAL_SCHEMA_VERSION,
  GENESIS_PROJECT_DIR,
  CONTEXT_GENESIS_DIR,
  projectRoot,
  projectFile,
  backlogFile,
  workItemFile,
  approvalFile,
  migrationStateFile,
  localActiveFile,
  legacyRunConfig,
  scopedRunConfig,
  workItemLockFile,
  scopedArtifactRel,
  scopedArtifactDirRel,
  ID_RE,
  validateCaptureIssueIdForArtifactFilename,
  assertValidId,
  optionalValidId,
  assertValidIdList,
  assertNoSelfDependency,
  resolveConfinedPath,
  writeJsonAtomic,
  readJsonFile,
  retryOnStale,
  withWorkItemLock,
  withGovernedMutation,
  assertGovernedMutationAllowed,
  withGenesisStoreLock,
  genesisStoreLockFile,
  runConfigRecordsEqual,
  writeRunConfigDerivedCache,
  readRunConfigCacheBestEffort,
  completeGovernedStep,
  verifyAllCompletedStepArtifactHashes,
  assertNoSecretsInText,
  assertTrustedShape,
  SECRET_PATTERNS,
  WORK_ITEM_TYPES,
  STATUSES,
  normalizeProjectRecord,
  normalizeWorkItemRecord,
  readProject,
  writeProject,
  readWorkItem,
  updateWorkItemInner,
  listWorkItemIds,
  readAllWorkItems,
  readBacklog,
  readApproval,
  recordBacklogApproval,
  bumpBacklogRevisionAfterRequirementsChange,
  stateStorePresent,
  buildEligibleStoryList,
  listEligibleStories,
  selectNextEligibleStory,
  detectDependencyCycle,
  assertBacklogEntryValid,
  writeBacklogStories,
  buildNextBacklogRecord,
  saveBacklog,
  writeRequirementOpsRecord,
  recordStoryStartApproval,
  getLatestStoryStartApproval,
  hasStoryStartApproval,
  assertStoryStartTransition,
  assertStoryOnBacklog,
  skipsBacklogStartApproval,
  assertMayStartStoryDevelopment,
  activeStoreKind,
  projectWorkflowEngaged,
  migrateLegacyRunConfig,
  rollbackMigration,
  readMigrationState,
  writeMigrationState,
  readActivePointer,
  resolveRunConfigPath,
  setActiveWorkItem,
  activateWorkItemForRun,
  initProjectStore,
  createWorkItem,
  createWorkItemInner,
  buildProjectStatus,
  buildStatusSnapshot,
  readGovernedRunConfigWithoutRecovery,
  snapshotLocalActivePointer,
  STEP_ORDER,
  LEGACY_STEP_ARTIFACTS,
  activeWorkItemId,
  resolveScopedStepArtifacts,
  adoptLegacyArtifactsOnce,
  artifactWritePath,
  unmigratedLegacyRunInProgress,
  assertNoBlockingUnmigratedLegacyRun,
  validateMigrationRollbackRel,
  assertArtifactInActiveScope,
  validateArtifactFileInWorkItemScope,
  validateGovernedStepGateContent,
  hashArtifactFile,
  resolveDeliveryOutcome,
  syncRunConfigFromWorkItem,
  haltActiveWorkItem,
  haltRunGoverned,
  clearWorkItemHalt,
  governedExpectedNextStep,
  hashStoryStartApprovalBinding,
  backlogRowForWorkItem,
  storyDevelopmentHasStarted,
  readQaResultsJson,
  readEffectiveQaResults,
  qaEvidenceHashesCurrent,
  qaExecutionReserveHashesStillCurrent,
  readQaReservationMeta,
  qaWorkflowBlockMessage,
  governedQaTestRunInProgress,
  isQaWorkflowRemediationError,
  QA_PASS_STALE_MSG,
  QA_INVALIDATED_RUN_MSG,
  QA_LEGACY_UNTRACKED_MSG,
  QA_INCOMPLETE_FRESH_RUN_MSG,
  QA_FAILED_REMEDIATION_MSG,
  qaAuthoritativeHasGovernedMetadata,
  qaResultHasGovernedMetadataKey,
  readGovernedQaHistory,
  governedQaHistoryFileCorrupt,
  governedQaHistoryFileExists,
  isValidGovernedQaHistory,
  legacyQaResultFingerprint,
  governedHistoryBlocksUntaggedLegacyQa,
  __setQaHistoryTestHooksForTests,
  workItemShowsQaReservation,
  reserveGovernedQaExecution,
  scopedQaExecutionDirRel,
  workItemQaLatestGeneration,
  workItemQaReservedGeneration,
  workItemQaReservedExecutionId,
  qaExecutionMatchesWorkItemReservation,
  describeStoreLockOwner,
  assertAuthoritativeStepConsistency,
  assertMayInitRun,
  assertStoryDependenciesMet,
  assertSequentialSingleActiveStory,
  startStoryDevelopment,
  startOneOffWork,
  recordOperationalBaseline,
  listMissingArtifacts,
  persistStepCompletion,
  recoverRunState,
  ONE_OFF_TYPES,
  __setPersistStepCompletionTestHooksForTests,
  __setHaltRunTestHooksForTests,
  __setClearHaltTestHooksForTests,
  __setGovernedStepSuppressDecisionLogForTests,
  __setStartStoryTestHooksForTests,
  __setMigrationTestHooksForTests,
  rollbackMigrationInner,
  migrateLegacyRunConfigInner,
  __holdStoreLockForTests: (repoRoot, fn) => withGenesisStoreLock(repoRoot, fn),
  __tryAcquireGenesisStoreLockForTests: (repoRoot, maxAttempts) =>
    acquireGenesisStoreLock(repoRoot, 'genesis store test', maxAttempts),
  __releaseGenesisStoreLockForTests: releaseGenesisStoreLock,
  __setStoreLockTestHooksForTests,
  __getStoreLockDepthForTests: getStoreLockDepth,
  parseStoreLockPayload,
  storeLockTempBasename,
  storeLockStartFieldForPayload,
  __migrationWorkItemEditStateForTests: migrationWorkItemEditState,
};

require('./genesis-state-mutators.js').bindMutators({
  writeWorkItem,
  updateWorkItem,
  updateJsonWithRevision,
  writeJsonAtomic,
  applyStepToActiveWorkItem,
  recordStepOnActiveWorkItem,
});
