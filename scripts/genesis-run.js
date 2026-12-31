'use strict';

/**
 * Genesis workflow orchestrator: mode flags, run state, and test execution.
 *
 * Mode resolution (high → low priority):
 *   1. CLI --interactive (wins if both --interactive and --autonomous are passed)
 *   2. CLI --autonomous
 *   3. ENV GENESIS_AUTONOMOUS=true|1|yes
 *   4. default: interactive
 *
 * Re-init: same mode updates issue_id (from capture) and reflect (--reflect only).
 * Mid-run takeover: `init --autonomous` upgrades an interactive run (preserves steps).
 * Delete .ai/context/run_config.json to start fresh or downgrade autonomous → interactive.
 *
 * Usage:
 *   node scripts/genesis-run.js init [--autonomous|--interactive] [--reflect]
 *   node scripts/genesis-run.js status
 *   node scripts/genesis-run.js validate-gate <step>
 *   node scripts/genesis-run.js step-complete <name> [--artifacts path,...]
 *   node scripts/genesis-run.js halt <step> <reason>
 *   node scripts/genesis-run.js test [--attempt N] [--remediation] [--force-local-lock]
 */

const crypto = require('crypto');
const os = require('os');
const path = require('path');
const gfs = require('../lib/genesis-fs.js');
const { spawnSync } = require('child_process');
const {
  appendDecisionRow,
  appendRunStartRow,
  logStepComplete,
  DECISIONS_REL,
} = require('./decision-log.js');

let _genesisState;
function genesisState() {
  if (!_genesisState) {
    try {
      _genesisState = require('../lib/genesis-state.js');
    } catch {
      _genesisState = null;
    }
  }
  return _genesisState;
}

function runConfigFilePath(repoRoot) {
  const gs = genesisState();
  if (gs && gs.projectWorkflowEngaged(repoRoot)) {
    return gs.resolveRunConfigPath(repoRoot);
  }
  return path.join(repoRoot, CONTEXT_DIR, RUN_CONFIG_FILE);
}

const CONTEXT_DIR = '.ai/context';
const RUN_CONFIG_FILE = 'run_config.json';
const TEST_RESULTS_FILE = 'test_results.json';

/** Canonical nine-step order (must match genesis_run.md). */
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

/** Required artifact paths (relative to repo root) per step, legacy layout. */
const STEP_ARTIFACTS = {
  capture: ['.ai/context/last_capture.md'],
  explore: ['.ai/context/last_explore.md'],
  design_decisions: ['.ai/context/design_decisions.md'],
  create_plan: ['.ai/context/last_plan.md'],
  pre_implementation_checklist: ['.ai/context/pre_implementation_result.md'],
  code_review: ['.ai/context/code_review_changelog.md'],
  qa: ['.ai/context/test_results.json'],
  postmortem: [], // issue-scoped; validated via --artifacts only
};

/** @param {string} repoRoot @param {string} stepName */
function effectiveStepArtifacts(repoRoot, stepName) {
  const gs = genesisState();
  if (gs?.activeWorkItemId(repoRoot)) {
    const scoped = gs.resolveScopedStepArtifacts(repoRoot, stepName);
    if (scoped) return scoped;
  }
  return STEP_ARTIFACTS[stepName] || [];
}

/** @param {string[]} argv @param {NodeJS.ProcessEnv} env */
function resolveMode(argv, env) {
  if (argv.includes('--interactive')) return 'interactive';
  if (argv.includes('--autonomous')) return 'autonomous';
  const val = String(env.GENESIS_AUTONOMOUS || '')
    .trim()
    .toLowerCase();
  if (val === 'true' || val === '1' || val === 'yes') return 'autonomous';
  return 'interactive';
}

function contextDir(repoRoot) {
  return path.join(repoRoot, CONTEXT_DIR);
}

function contextPath(repoRoot, ...parts) {
  return path.join(contextDir(repoRoot), ...parts);
}

function pathRel(repoRoot, targetPath) {
  const abs = path.isAbsolute(targetPath) ? targetPath : path.join(repoRoot, targetPath);
  return path.relative(repoRoot, abs).replace(/\\/g, '/');
}

function withGovernedStoreLock(repoRoot, fn) {
  const gs = genesisState();
  if (gs?.projectWorkflowEngaged(repoRoot)) {
    return gs.withGenesisStoreLock(repoRoot, fn);
  }
  return fn();
}

/** @param {string} repoRoot @param {{ readOnlyOnLockBusy?: boolean }} [options] */
function readRunConfig(repoRoot, options = {}) {
  const gs = genesisState();
  if (gs?.projectWorkflowEngaged(repoRoot)) {
    try {
      const recovered = gs.recoverRunState(repoRoot);
      if (recovered.config) {
        return recovered.config;
      }
      const filePath = runConfigFilePath(repoRoot);
      const rel = pathRel(repoRoot, filePath);
      if (!gfs.existsSync(repoRoot, rel)) return null;
      try {
        return JSON.parse(gfs.readFileSync(repoRoot, rel, 'utf-8'));
      } catch {
        return gs.readRunConfigCacheBestEffort?.(repoRoot, gs.activeWorkItemId(repoRoot)) ?? null;
      }
    } catch (err) {
      if (options.readOnlyOnLockBusy && err.code === 'GENESIS_STORE_LOCK_BUSY') {
        return gs.readGovernedRunConfigWithoutRecovery(repoRoot);
      }
      throw err;
    }
  }
  const filePath = runConfigFilePath(repoRoot);
  const rel = pathRel(repoRoot, filePath);
  if (!gfs.existsSync(repoRoot, rel)) return null;
  try {
    return JSON.parse(gfs.readFileSync(repoRoot, rel, 'utf-8'));
  } catch (err) {
    throw new Error(`Invalid ${RUN_CONFIG_FILE}: ${err.message}`);
  }
}

/** @param {string} repoRoot @param {object} config */
function writeRunConfig(repoRoot, config) {
  const filePath = runConfigFilePath(repoRoot);
  const gs = genesisState();
  if (gs) {
    gs.writeJsonAtomic(repoRoot, filePath, config);
    return;
  }
  const rel = pathRel(repoRoot, filePath);
  gfs.mkdirSync(repoRoot, path.dirname(rel), { recursive: true });
  gfs.writeFileSync(repoRoot, rel, `${JSON.stringify(config, null, 2)}\n`, 'utf-8');
}

/**
 * Required standard artifacts must always be checked; custom paths are additive (R5).
 * @param {string} stepName
 * @param {string[]} customArtifacts
 */
function mergeGateArtifacts(stepName, customArtifacts, repoRoot = null) {
  const required =
    repoRoot != null ? effectiveStepArtifacts(repoRoot, stepName) : STEP_ARTIFACTS[stepName] || [];
  if (!customArtifacts.length) return required;
  const merged = [...required];
  for (const p of customArtifacts) {
    if (!merged.includes(p)) merged.push(p);
  }
  return merged;
}

/** @param {object | null} config */
function runWorkflowComplete(config) {
  if (!config || !config.steps.length) return false;
  const last = config.steps[config.steps.length - 1];
  return last.name === 'postmortem' && last.status === 'completed';
}

/** @param {string} repoRoot */
function parseIssueIdFromCapture(repoRoot) {
  const captureArtifacts = effectiveStepArtifacts(repoRoot, 'capture');
  const captureRel = captureArtifacts[0] || path.join(CONTEXT_DIR, 'last_capture.md');
  return parseIssueIdFromCaptureAt(repoRoot, captureRel);
}

/** @param {string} repoRoot @param {string} captureRel */
function parseIssueIdFromCaptureAt(repoRoot, captureRel) {
  const capturePath = path.isAbsolute(captureRel)
    ? captureRel
    : path.join(repoRoot, captureRel);
  const rel = pathRel(repoRoot, capturePath);
  if (!gfs.existsSync(repoRoot, rel)) return null;
  const content = gfs.readFileSync(repoRoot, rel, 'utf-8');
  const match = content.match(/^# Issue ID\s*\r?\n(.+)/m);
  return match ? match[1].trim() : null;
}

/** @param {string} repoRoot @param {string[]} artifacts */
function validateArtifactsExist(repoRoot, artifacts) {
  const missing = [];
  for (const artifact of artifacts) {
    const full = path.isAbsolute(artifact) ? artifact : path.join(repoRoot, artifact);
    const rel = pathRel(repoRoot, full);
    if (!gfs.existsSync(repoRoot, rel)) missing.push(artifact);
  }
  return missing;
}

/** @param {object | null} config */
function expectedNextStep(config) {
  if (!config || !config.steps.length) return STEP_ORDER[0];
  const last = config.steps[config.steps.length - 1].name;
  const idx = STEP_ORDER.indexOf(last);
  if (idx === -1) return null;
  return STEP_ORDER[idx + 1] ?? null;
}

/**
 * @param {string} repoRoot
 * @param {string} stepName
 * @param {{ artifacts?: string[], requireOrder?: boolean }} options
 */
function validateStepGate(repoRoot, stepName, options = {}) {
  if (!STEP_ORDER.includes(stepName)) {
    throw new Error(`Unknown step: ${stepName}`);
  }

  const gs = genesisState();
  const config = readRunConfig(repoRoot);
  const artifacts = mergeGateArtifacts(stepName, options.artifacts || [], repoRoot);
  const missing = [];
  if (gs?.activeWorkItemId(repoRoot)) {
    for (const artifact of artifacts) {
      try {
        gs.assertArtifactInActiveScope(repoRoot, artifact.replace(/\\/g, '/'));
      } catch (err) {
        missing.push(err.message);
      }
    }
    if (missing.length === 0) {
      try {
        gs.validateGovernedStepGateContent(repoRoot, stepName, artifacts);
      } catch (err) {
        missing.push(err.message);
      }
    }
  }
  for (const item of validateArtifactsExist(repoRoot, artifacts)) {
    if (!missing.includes(item)) missing.push(item);
  }

  if (options.requireOrder !== false && config) {
    const next = expectedNextStep(config);
    if (next && next !== stepName) {
      throw new Error(`Step order violation: expected "${next}", got "${stepName}"`);
    }
  }

  if (stepName === 'capture') {
    const captureArtifacts = effectiveStepArtifacts(repoRoot, 'capture');
    const captureRel = captureArtifacts[0] || path.join(CONTEXT_DIR, 'last_capture.md');
    const issueId = parseIssueIdFromCaptureAt(repoRoot, captureRel);
    if (!issueId) {
      missing.push(`${captureRel}#Issue ID`);
    }
  }

  const planArtifacts = effectiveStepArtifacts(repoRoot, 'create_plan');
  const planRel = planArtifacts[0] || '.ai/context/last_plan.md';
  if (stepName === 'create_plan' && !missing.includes(planRel)) {
    const planPath = path.isAbsolute(planRel) ? planRel : path.join(repoRoot, planRel);
    const planRelNorm = pathRel(repoRoot, planPath);
    if (gfs.existsSync(repoRoot, planRelNorm)) {
      const captureId = parseIssueIdFromCapture(repoRoot);
      const planContent = gfs.readFileSync(repoRoot, planRelNorm, 'utf-8');
      const planMatch = planContent.match(/^# Issue ID\s*\r?\n(.+)/m);
      const planId = planMatch ? planMatch[1].trim() : null;
      if (captureId && planId && captureId !== planId) {
        throw new Error(`Issue ID mismatch: capture=${captureId}, plan=${planId}`);
      }
    }
  }

  return { valid: missing.length === 0, missing, step: stepName };
}

/**
 * @param {string} repoRoot
 * @param {{ mode?: string, reflect?: boolean, issueId?: string | null, runId?: string, force?: boolean }} options
 */
function initRun(repoRoot, options = {}) {
  const gs = genesisState();
  if (gs) {
    gs.assertMayInitRun(repoRoot, options);
    if (gs.projectWorkflowEngaged(repoRoot)) {
      try {
        gs.recoverRunState(repoRoot);
      } catch {
        /* best effort */
      }
    }
    if (options.preserveSteps === false) {
      options.force = true;
    }
  }

  const mode = options.mode || 'interactive';
  let existing;
  try {
    existing = readRunConfig(repoRoot);
  } catch (err) {
    if (gs && options.authorizedByStateCli) {
      existing = null;
    } else {
      throw err;
    }
  }
  if (gs && options.workItemId) {
    try {
      gs.recoverRunState(repoRoot);
      existing = readRunConfig(repoRoot);
    } catch {
      existing = existing || null;
    }
  }
  const preserveSteps = options.preserveSteps !== false;

  if (existing && existing.mode !== mode) {
    if (existing.mode === 'interactive' && mode === 'autonomous' && !existing.halted) {
      existing.mode = 'autonomous';
      existing.mode_engaged_at = new Date().toISOString();
      const issueId =
        options.issueId !== undefined ? options.issueId : parseIssueIdFromCapture(repoRoot);
      if (issueId != null) existing.issue_id = issueId;
      if (options.reflect === true) existing.reflect = true;
      writeRunConfig(repoRoot, existing);
      appendDecisionRow(
        repoRoot,
        'start',
        'autonomous takeover mid run',
        'user engaged autonomous without restarting genesis steps',
        `run_id:${existing.run_id}`,
        'open'
      );
      return existing;
    }
    throw new Error(
      `Run already initialized with mode "${existing.mode}"; cannot change to "${mode}". ` +
        'From interactive, use `init --autonomous` for mid-run takeover. ' +
        'Delete .ai/context/run_config.json to reset.'
    );
  }

  if (existing && !options.force) {
    if (options.reflect === true) existing.reflect = true;
    const issueId =
      options.issueId !== undefined ? options.issueId : parseIssueIdFromCapture(repoRoot);
    if (issueId != null && existing.issue_id != null && issueId !== existing.issue_id) {
      if (existing.steps.length > 0 && !options.allowIssueChange) {
        throw new Error(
          `Issue ID changed from "${existing.issue_id}" to "${issueId}" with completed steps; ` +
            'reset with force or delete run_config.json'
        );
      }
      if (options.allowIssueChange) {
        existing.steps = [];
      }
    }
    if (issueId != null) existing.issue_id = issueId;
    writeRunConfig(repoRoot, existing);
    return existing;
  }

  const issueId =
    options.issueId !== undefined ? options.issueId : parseIssueIdFromCapture(repoRoot);

  const workItemId = options.workItemId || gs?.activeWorkItemId(repoRoot) || existing?.work_item_id;

  let runId = options.runId || existing?.run_id || null;
  if (gs && workItemId) {
    const wi = gs.readWorkItem(repoRoot, workItemId);
    if (wi?.run_id) runId = runId || wi.run_id;
  }
  if (!runId) runId = `run-${Date.now()}`;

  const config = {
    run_id: runId,
    issue_id: issueId,
    work_item_id: workItemId || null,
    mode,
    reflect: options.reflect === true,
    started_at: existing?.started_at || new Date().toISOString(),
    steps: preserveSteps && existing?.steps ? existing.steps : [],
    halted: false,
    halt_step: null,
    halt_reason: null,
  };

  writeRunConfig(repoRoot, config);
  if (!existing || config.steps.length === 0) {
    appendRunStartRow(repoRoot, { runId: config.run_id });
  }
  return config;
}

/**
 * @param {string} repoRoot
 * @param {string} stepName
 * @param {string[]} artifacts
 * @param {{ skipGateCheck?: boolean }} options
 */
function stepComplete(repoRoot, stepName, artifacts = [], options = {}) {
  const gs = genesisState();
  const gateArtifacts = mergeGateArtifacts(stepName, artifacts, repoRoot);

  if (gs?.projectWorkflowEngaged(repoRoot) && gs.activeWorkItemId(repoRoot)) {
    const result = gs.completeGovernedStep(repoRoot, {
      stepName,
      customArtifacts: artifacts,
      mergeArtifacts: (step, arts) => mergeGateArtifacts(step, arts, repoRoot),
      validateFileGate: (root, step, arts) =>
        validateStepGate(root, step, { artifacts: arts, requireOrder: false }),
      skipGateCheck: options.skipGateCheck,
      logDecisionRow: () => {
        const wi = gs.readWorkItem(repoRoot, gs.activeWorkItemId(repoRoot));
        logStepComplete(repoRoot, stepName, gateArtifacts, {
          work_item_id: wi?.work_item_id || 'none',
          run_id: wi?.run_id || 'none',
        });
      },
    });
    return result.config;
  }

  const config = readRunConfig(repoRoot);
  if (!config) {
    throw new Error('run_config.json missing; run `genesis-run.js init` first');
  }
  if (config.halted) {
    throw new Error(`Run halted at ${config.halt_step}: ${config.halt_reason}`);
  }

  const next = expectedNextStep(config);
  if (next === null && runWorkflowComplete(config)) {
    throw new Error(
      'Run already completed postmortem; start a new run or use recovery explicitly'
    );
  }
  if (next && next !== stepName) {
    throw new Error(`Step order violation: expected "${next}", got "${stepName}"`);
  }

  if (!options.skipGateCheck) {
    const gate = validateStepGate(repoRoot, stepName, {
      artifacts: gateArtifacts,
      requireOrder: false,
    });
    if (!gate.valid) {
      throw new Error(`Step gate failed for "${stepName}": missing ${gate.missing.join(', ')}`);
    }
  }

  config.steps.push({
    name: stepName,
    status: 'completed',
    completed_at: new Date().toISOString(),
    artifacts: gateArtifacts,
  });
  writeRunConfig(repoRoot, config);
  logStepComplete(repoRoot, stepName, gateArtifacts);
  return readRunConfig(repoRoot) || config;
}

/** @param {string} repoRoot @param {string} step @param {string} reason */
function haltRun(repoRoot, step, reason) {
  const gs = genesisState();
  if (gs?.projectWorkflowEngaged(repoRoot) && gs.activeWorkItemId(repoRoot)) {
    return gs.haltRunGoverned(repoRoot, step, reason);
  }
  const config = readRunConfig(repoRoot) || {
    run_id: null,
    issue_id: null,
    mode: 'interactive',
    reflect: false,
    started_at: new Date().toISOString(),
    steps: [],
  };

  config.halted = true;
  config.halt_step = step;
  config.halt_reason = reason;
  writeRunConfig(repoRoot, config);
  return config;
}

/** @param {string} repoRoot */
const QA_IN_FLIGHT_FILE = '.qa_in_flight.json';

function governedQaInFlightRel(repoRoot, resultsPath) {
  return path
    .join(path.dirname(pathRel(repoRoot, resultsPath)), QA_IN_FLIGHT_FILE)
    .replace(/\\/g, '/');
}

const QA_IN_FLIGHT_GRACE_MS = 30_000;

function readGovernedQaInFlight(repoRoot, inFlightRel) {
  if (!gfs.existsSync(repoRoot, inFlightRel)) return null;
  try {
    return JSON.parse(gfs.readFileSync(repoRoot, inFlightRel, 'utf-8'));
  } catch {
    return { corrupt: true };
  }
}

function qaInFlightRecordValid(record) {
  return !!(
    record &&
    !record.corrupt &&
    record.qaRunId &&
    record.workItemId &&
    record.hostname &&
    Number.isInteger(record.pid) &&
    record.pid > 0
  );
}

function isGovernedQaInFlightOwnerLive(record, _repoRoot) {
  if (!qaInFlightRecordValid(record)) return false;
  if (record.hostname !== os.hostname()) {
    return false;
  }
  try {
    process.kill(record.pid, 0);
  } catch (err) {
    return err && err.code !== 'ESRCH';
  }
  if (record.startTicks != null) {
    const liveTicks = gfs.readProcessStartTicks(record.pid);
    if (liveTicks != null) {
      return String(liveTicks) === String(record.startTicks);
    }
  }
  if (record.startTimeMs != null) {
    const liveMs = gfs.readProcessStartTimeMs(record.pid);
    if (liveMs != null) {
      return Math.abs(liveMs - Number(record.startTimeMs)) <= 2000;
    }
  }
  return true;
}

function qaInFlightOrphanGraceExceeded(repoRoot, inFlightRel) {
  try {
    return Date.now() - gfs.statSync(repoRoot, inFlightRel).mtimeMs > QA_IN_FLIGHT_GRACE_MS;
  } catch {
    return false;
  }
}

function assertGovernedQaPrepareAllowed(repoRoot, inFlightRel) {
  if (!gfs.existsSync(repoRoot, inFlightRel)) return;
  const existing = readGovernedQaInFlight(repoRoot, inFlightRel);
  if (!existing) return;
  const grace = qaInFlightOrphanGraceExceeded(repoRoot, inFlightRel);
  if (!qaInFlightRecordValid(existing)) {
    if (!grace) {
      throw new Error(
        'QA in-flight marker is corrupt or unreadable; wait for the orphan grace period, then delete .qa_in_flight.json manually if it remains. See docs/GENESIS_STATE_V1.md.'
      );
    }
    gfs.unlinkSync(repoRoot, inFlightRel);
    return;
  }
  if (isGovernedQaInFlightOwnerLive(existing, repoRoot)) {
    throw new Error(
      'Another QA test run is still running for this work item; wait for it to finish, then retry.'
    );
  }
  if (existing.hostname !== os.hostname() && !genesisState()?.storeLockForceLocalOverride?.(repoRoot)) {
    throw new Error(
      `QA in-flight marker belongs to host ${existing.hostname}; use --force-local-lock on a mutating command only after that host is done, or delete .qa_in_flight.json manually.`
    );
  }
  if (!grace) {
    throw new Error(
      'QA in-flight marker is stale but still within the orphan grace period; wait, then retry.'
    );
  }
  gfs.unlinkSync(repoRoot, inFlightRel);
}

function releaseGovernedQaInFlightIfOurs(repoRoot, prep) {
  if (!prep?.governed || !prep.inFlightRel) return;
  try {
    const cur = readGovernedQaInFlight(repoRoot, prep.inFlightRel);
    if (cur && !cur.corrupt && cur.qaRunId === prep.qaRunId) {
      gfs.unlinkSync(repoRoot, prep.inFlightRel);
    }
  } catch {
    /* */
  }
}

function qaResultsPath(repoRoot) {
  const gs = genesisState();
  if (gs?.activeWorkItemId(repoRoot)) {
    const rel = gs.artifactWritePath(repoRoot, 'qa');
    if (rel) return path.join(repoRoot, rel);
  }
  return contextPath(repoRoot, TEST_RESULTS_FILE);
}

/**
 * Run npm test without shell (testCommand must be exactly "npm test").
 * @param {string} repoRoot
 * @param {{ attempt?: number, remediationAttempted?: boolean, testCommand?: string }} options
 */
function runTests(repoRoot, options = {}) {
  const gs = genesisState();
  if (gs?.projectWorkflowEngaged(repoRoot)) {
    const prep = gs.withGenesisStoreLock(repoRoot, () => prepareRunTests(repoRoot, options));
    try {
      const executed = executeRunTestsCommand(repoRoot, options, prep);
      return gs.withGenesisStoreLock(repoRoot, () =>
        finalizeRunTests(repoRoot, options, prep, executed)
      );
    } finally {
      releaseGovernedQaInFlightIfOurs(repoRoot, prep);
    }
  }
  return runTestsInner(repoRoot, options);
}

function assertGovernedTestFinalizeAllowed(repoRoot, prep) {
  const gs = genesisState();
  if (!gs || !prep.governed) return;
  const activeWi = gs.activeWorkItemId(repoRoot);
  if (!prep.workItemId || activeWi !== prep.workItemId) {
    throw new Error('Active work item changed during test run; refused to write qa results');
  }
  const wi = gs.readWorkItem(repoRoot, prep.workItemId);
  if (wi.status === 'completed') {
    throw new Error('Work item closed during test run; refused to write qa results');
  }
  if (wi.halted) {
    throw new Error('Work item halted during test run; refused to write qa results');
  }
  if (
    prep.workItemRunId != null &&
    wi.run_id != null &&
    String(wi.run_id) !== String(prep.workItemRunId)
  ) {
    throw new Error('Run id changed during test run; refused to write qa results');
  }
  if (prep.revision != null && wi.revision !== prep.revision) {
    throw new Error('Work item revision changed during test run; refused to write qa results');
  }
  if (prep.persistedConfigRunId != null) {
    const persisted = gs.readRunConfigCacheBestEffort(repoRoot, prep.workItemId);
    if (
      !persisted?.run_id ||
      String(persisted.run_id) !== String(prep.persistedConfigRunId)
    ) {
      throw new Error('Persisted run config run id changed during test run; refused to write qa results');
    }
  }
}

function prepareRunTests(repoRoot, options = {}) {
  const attempt = options.attempt || 1;
  const testCommand = options.testCommand || 'npm test';
  if (testCommand !== 'npm test') {
    throw new Error('Only "npm test" is supported for testCommand');
  }
  const resultsPath = qaResultsPath(repoRoot);
  const resultsRel = pathRel(repoRoot, resultsPath);
  const gs = genesisState();
  const governed = !!(gs && gs.projectWorkflowEngaged(repoRoot));
  const workItemId = governed ? gs.activeWorkItemId(repoRoot) : null;
  let workItemRunId = null;
  let persistedConfigRunId = null;
  let revision = null;
  const qaRunId = crypto.randomBytes(8).toString('hex');
  const qaStartedAt = Date.now();
  let inFlightRel = null;
  let logFile = path.join(path.dirname(resultsPath), `test_attempt_${attempt}.log`);
  if (governed && workItemId) {
    const wi = gs.readWorkItem(repoRoot, workItemId);
    workItemRunId = wi.run_id ?? null;
    revision = wi.revision;
    const persisted = gs.readRunConfigCacheBestEffort(repoRoot, workItemId);
    persistedConfigRunId = persisted?.run_id ?? null;
    inFlightRel = governedQaInFlightRel(repoRoot, resultsPath);
    assertGovernedQaPrepareAllowed(repoRoot, inFlightRel);
    const startField = gs.storeLockStartFieldForPayload();
    logFile = path.join(path.dirname(resultsPath), `test_run_${qaRunId}.log`);
    gfs.mkdirSync(repoRoot, path.dirname(pathRel(repoRoot, logFile)), { recursive: true });
    gfs.writeFileSync(
      repoRoot,
      inFlightRel,
      `${JSON.stringify(
        {
          qaRunId,
          startedAt: qaStartedAt,
          pid: process.pid,
          hostname: os.hostname(),
          startTicks: startField.startTicks,
          startTimeMs: startField.startTimeMs,
          logRel: pathRel(repoRoot, logFile),
          workItemId,
          attempt,
        },
        null,
        2
      )}\n`,
      'utf-8'
    );
  }
  return {
    attempt,
    testCommand,
    resultsPath,
    logFile,
    resultsRel,
    workItemId,
    governed,
    workItemRunId,
    persistedConfigRunId,
    revision,
    qaRunId,
    qaStartedAt,
    inFlightRel,
  };
}

function executeRunTestsCommand(repoRoot, options, prep) {
  gfs.mkdirSync(repoRoot, path.dirname(pathRel(repoRoot, prep.logFile)), { recursive: true });
  const result = spawnSync('npm', ['test'], {
    cwd: repoRoot,
    encoding: 'utf-8',
    shell: false,
  });
  const exitCode = result.status ?? 1;
  const output = `${result.stdout || ''}${result.stderr || ''}`;
  if (!prep.governed) {
    gfs.writeFileSync(repoRoot, pathRel(repoRoot, prep.logFile), output, 'utf-8');
  }
  return { exitCode, output };
}

function finalizeRunTests(repoRoot, options, prep, executed) {
  const gs = genesisState();
  assertGovernedTestFinalizeAllowed(repoRoot, prep);
  if (prep.governed && prep.inFlightRel) {
    const inFlight = readGovernedQaInFlight(repoRoot, prep.inFlightRel);
    if (
      !inFlight ||
      inFlight.qaRunId !== prep.qaRunId ||
      inFlight.startedAt !== prep.qaStartedAt ||
      inFlight.workItemId !== prep.workItemId
    ) {
      throw new Error('QA in-flight token mismatch; refused to write qa results');
    }
  }
  let results = {
    command: prep.testCommand,
    attempts: [],
    remediation_attempted: false,
    final_passed: false,
  };
  if (gfs.existsSync(repoRoot, prep.resultsRel)) {
    try {
      results = JSON.parse(gfs.readFileSync(repoRoot, prep.resultsRel, 'utf-8'));
    } catch {
      /* start fresh */
    }
  }
  results.command = prep.testCommand;
  results.attempts.push({
    attempt: prep.attempt,
    exit_code: executed.exitCode,
    passed: executed.exitCode === 0,
    log_file: path.relative(repoRoot, prep.logFile),
  });
  results.final_passed = executed.exitCode === 0;
  if (options.remediationAttempted) {
    results.remediation_attempted = true;
  }
  if (prep.governed) {
    gfs.writeFileSync(repoRoot, pathRel(repoRoot, prep.logFile), executed.output, 'utf-8');
    if (prep.inFlightRel) {
      gfs.unlinkSync(repoRoot, prep.inFlightRel);
    }
  }
  gfs.writeFileSync(repoRoot, prep.resultsRel, `${JSON.stringify(results, null, 2)}\n`, 'utf-8');
  return {
    exitCode: executed.exitCode,
    passed: executed.exitCode === 0,
    results,
  };
}

function runTestsInner(repoRoot, options = {}) {
  const prep = prepareRunTests(repoRoot, options);
  const executed = executeRunTestsCommand(repoRoot, options, prep);
  return finalizeRunTests(repoRoot, options, prep, executed);
}

/** @param {string} repoRoot */
function getStatus(repoRoot) {
  try {
    return { config: readRunConfig(repoRoot), lockBusy: false };
  } catch (err) {
    if (err.code === 'GENESIS_STORE_LOCK_BUSY') {
      const gs = genesisState();
      return {
        config: gs.readGovernedRunConfigWithoutRecovery(repoRoot),
        lockBusy: true,
      };
    }
    throw err;
  }
}

function printUsage() {
  console.log(`Usage:
  node scripts/genesis-run.js init [--autonomous|--interactive] [--reflect]
  node scripts/genesis-run.js status
  node scripts/genesis-run.js validate-gate <step>
  node scripts/genesis-run.js step-complete <name> [--artifacts path,...]
  node scripts/genesis-run.js halt <step> <reason>
  node scripts/genesis-run.js test [--attempt N] [--remediation] [--force-local-lock]
  node scripts/genesis-run.js log-decision <phase> <decision> <why> <evidence> <result>

Environment:
  GENESIS_AUTONOMOUS=true|1|yes  Enable autonomous mode when CLI flag omitted

Re-init: same mode updates issue_id and --reflect.
Mid-run: init --autonomous upgrades interactive (keeps steps). Delete run_config.json to reset.`);
}

/** @param {string[]} argv */
function parseArtifactsArg(argv) {
  const idx = argv.indexOf('--artifacts');
  if (idx === -1 || !argv[idx + 1]) return [];
  return argv[idx + 1].split(',').map((s) => s.trim()).filter(Boolean);
}

if (require.main === module) {
  const repoRoot = process.cwd();
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const gsBoot = genesisState();
  const forceLocal = argv.includes('--force-local-lock');

  try {
    if (forceLocal && gsBoot?.assertForceLocalLockAllowedForCommand) {
      gsBoot.assertForceLocalLockAllowedForCommand(cmd, 'run', argv);
    }
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  try {
    if (
      gsBoot?.shouldApplyStoreLockForceLocal &&
      gsBoot.shouldApplyStoreLockForceLocal(repoRoot, cmd, 'run', argv)
    ) {
      gsBoot.consumeStoreLockForceLocalFromEnv(repoRoot);
      if (forceLocal) {
        gsBoot.setStoreLockForceLocalCli(repoRoot);
      }
    }

    if (!cmd || cmd === '--help' || cmd === '-h') {
      printUsage();
      process.exit(cmd ? 0 : 1);
    }

    if (cmd === 'init') {
      const mode = resolveMode(argv, process.env);
      const reflect = argv.includes('--reflect');
      const config = initRun(repoRoot, { mode, reflect: reflect ? true : undefined });
      console.log(JSON.stringify(config, null, 2));
    } else if (cmd === 'status') {
      const { config, lockBusy } = getStatus(repoRoot);
      if (!config) {
        console.error('No run_config.json found');
        process.exit(1);
      }
      console.log(JSON.stringify(config, null, 2));
      if (lockBusy) {
        console.error(
          'status: another process holds the store lock, so nothing was repaired or written.'
        );
      }
    } else if (cmd === 'validate-gate') {
      const stepName = argv[1];
      if (!stepName) {
        throw new Error('validate-gate requires a step name');
      }
      const artifacts = parseArtifactsArg(argv);
      const gate = validateStepGate(repoRoot, stepName, {
        artifacts: artifacts.length ? artifacts : undefined,
      });
      console.log(JSON.stringify(gate, null, 2));
      process.exit(gate.valid ? 0 : 1);
    } else if (cmd === 'step-complete') {
      const stepName = argv[1];
      if (!stepName) {
        throw new Error('step-complete requires a step name');
      }
      const artifacts = parseArtifactsArg(argv);
      const config = stepComplete(repoRoot, stepName, artifacts);
      console.log(JSON.stringify(config, null, 2));
    } else if (cmd === 'halt') {
      const step = argv[1];
      const reason = argv.slice(2).join(' ');
      if (!step || !reason) {
        throw new Error('halt requires <step> and <reason>');
      }
      const config = haltRun(repoRoot, step, reason);
      console.log(JSON.stringify(config, null, 2));
      process.exit(1);
    } else if (cmd === 'log-decision') {
      const phase = argv[1];
      const decision = argv[2];
      const why = argv[3];
      const evidence = argv[4];
      const result = argv[5];
      if (!phase || !decision || !why || !evidence || !result) {
        throw new Error(
          'log-decision requires <phase> <decision> <why> <evidence> <result>'
        );
      }
      withGovernedStoreLock(repoRoot, () => {
        appendDecisionRow(repoRoot, phase, decision, why, evidence, result);
      });
      console.log(JSON.stringify({ logged: true, file: DECISIONS_REL }, null, 2));
    } else if (cmd === 'test') {
      let attempt = 1;
      const attemptIdx = argv.indexOf('--attempt');
      if (attemptIdx !== -1 && argv[attemptIdx + 1]) {
        attempt = Number(argv[attemptIdx + 1]);
      }
      const result = runTests(repoRoot, {
        attempt,
        remediationAttempted: argv.includes('--remediation'),
      });
      console.log(JSON.stringify(result.results, null, 2));
      process.exit(result.passed ? 0 : 1);
    } else {
      throw new Error(`Unknown command: ${cmd}`);
    }
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

module.exports = {
  resolveMode,
  initRun,
  stepComplete,
  haltRun,
  runTests,
  prepareRunTests,
  executeRunTestsCommand,
  finalizeRunTests,
  releaseGovernedQaInFlightIfOurs,
  assertGovernedQaPrepareAllowed,
  governedQaInFlightRel,
  assertGovernedTestFinalizeAllowed,
  getStatus,
  readRunConfig,
  writeRunConfig,
  parseIssueIdFromCapture,
  validateStepGate,
  validateArtifactsExist,
  mergeGateArtifacts,
  effectiveStepArtifacts,
  runWorkflowComplete,
  runConfigFilePath,
  genesisState,
  parseIssueIdFromCaptureAt,
  expectedNextStep,
  parseArtifactsArg,
  appendDecisionRow,
  appendRunStartRow,
  logStepComplete,
  STEP_ORDER,
  STEP_ARTIFACTS,
  CONTEXT_DIR,
  RUN_CONFIG_FILE,
  TEST_RESULTS_FILE,
  DECISIONS_REL,
};
