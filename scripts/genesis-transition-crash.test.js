'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const genesis = require('../lib/genesis-state.js');

function saveApprovedBacklog(root, payload) {
  return genesis.saveBacklog(root, payload, { autoApprove: true });
}
const { initRun, stepComplete } = require('./genesis-run.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-crash-'));
}

function setupGovernedBug(root) {
  genesis.initProjectStore(root, { project_id: 'proj_crash' });
  genesis.createWorkItem(root, { work_item_id: 'wi_c', work_item_type: 'bug' });
  genesis.setActiveWorkItem(root, 'wi_c');
  genesis.updateWorkItem(root, 'wi_c', (d) => ({
    ...d,
    status: 'active',
    run_id: 'run-crash',
    revision: d.revision + 1,
  }));
  genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, 'wi_c'), null);
}

test('crash injection: step complete recoverable and retryable', () => {
  const root = mkdtemp();
  const cap = genesis.scopedArtifactRel('wi_c', '.ai/context/last_capture.md');
  const capFull = path.join(root, cap);
  try {
    setupGovernedBug(root);
    fs.mkdirSync(path.dirname(capFull), { recursive: true });
    fs.writeFileSync(capFull, '# Issue ID\nEPH-C\n\nBody.\n', 'utf-8');
    genesis.__setPersistStepCompletionTestHooksForTests({ failBeforeRunConfig: true });
    assert.throws(
      () =>
        genesis.completeGovernedStep(root, {
          stepName: 'capture',
          gateArtifacts: [cap],
          skipGateCheck: true,
        }),
      /fail_before_run_config/
    );
    genesis.__setPersistStepCompletionTestHooksForTests(null);
    genesis.recoverRunState(root);
    assert.doesNotThrow(() =>
      genesis.completeGovernedStep(root, {
        stepName: 'capture',
        gateArtifacts: [cap],
        skipGateCheck: true,
      })
    );
    assert.strictEqual(genesis.readWorkItem(root, 'wi_c').steps_completed.length, 1);
    const cache = genesis.readRunConfigCacheBestEffort(root, 'wi_c');
    assert.strictEqual(cache.steps.length, 1);
  } finally {
    genesis.__setPersistStepCompletionTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('crash injection: halt recoverable', () => {
  const root = mkdtemp();
  try {
    setupGovernedBug(root);
    genesis.__setHaltRunTestHooksForTests({ failAfterWorkItem: true });
    assert.throws(() => genesis.haltRunGoverned(root, 'explore', 'crash'), /fail_after_work_item/);
    genesis.__setHaltRunTestHooksForTests(null);
    genesis.recoverRunState(root);
    assert.doesNotThrow(() => genesis.haltRunGoverned(root, 'explore', 'halt'));
    assert.strictEqual(genesis.readWorkItem(root, 'wi_c').halted, true);
    assert.strictEqual(genesis.readRunConfigCacheBestEffort(root, 'wi_c').halted, true);
  } finally {
    genesis.__setHaltRunTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('crash injection: clear-halt recoverable', () => {
  const root = mkdtemp();
  try {
    setupGovernedBug(root);
    genesis.haltRunGoverned(root, 'explore', 'halt');
    genesis.__setClearHaltTestHooksForTests({ failAfterWorkItem: true });
    assert.throws(() => genesis.clearWorkItemHalt(root, 'wi_c'), /fail_after_work_item/);
    genesis.__setClearHaltTestHooksForTests(null);
    genesis.recoverRunState(root);
    assert.doesNotThrow(() => genesis.clearWorkItemHalt(root, 'wi_c'));
    assert.strictEqual(genesis.readWorkItem(root, 'wi_c').halted, false);
  } finally {
    genesis.__setClearHaltTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('crash injection: cold start-story retry after fail-before-init-run', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_cold' });
    genesis.createWorkItem(root, {
      work_item_id: 'wi_cold',
      work_item_type: 'story',
      capture_issue_id: 'EPH-COLD',
    });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_cold', priority: 1 }] });
    genesis.recordStoryStartApproval(root, 'wi_cold');
    genesis.__setStartStoryTestHooksForTests({ failBeforeInitRun: true });
    assert.throws(
      () =>
        genesis.startStoryDevelopment(root, 'wi_cold', {
          initRun: (r, o) => initRun(r, o),
        }),
      /fail_before_init_run/
    );
    genesis.__setStartStoryTestHooksForTests(null);
    genesis.recoverRunState(root);
    const result = genesis.startStoryDevelopment(root, 'wi_cold', {
      initRun: (r, o) => initRun(r, o),
    });
    assert.ok(result.run);
    assert.strictEqual(genesis.activeWorkItemId(root), 'wi_cold');
    const cache = genesis.readRunConfigCacheBestEffort(root, 'wi_cold');
    assert.strictEqual(cache.work_item_id, 'wi_cold');
  } finally {
    genesis.__setStartStoryTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('crash injection: start-one-off resume after partial state', () => {
  const root = mkdtemp();
  try {
    setupGovernedBug(root);
    const cap = genesis.scopedArtifactRel('wi_c', '.ai/context/last_capture.md');
    fs.mkdirSync(path.dirname(path.join(root, cap)), { recursive: true });
    fs.writeFileSync(path.join(root, cap), '# Issue ID\nEPH-C\n\nBody.\n', 'utf-8');
    genesis.completeGovernedStep(root, {
      stepName: 'capture',
      gateArtifacts: [cap],
      skipGateCheck: true,
    });
    const result = genesis.startOneOffWork(root, 'wi_c', {
      initRun: (r, o) => initRun(r, o),
    });
    assert.ok(result.run);
    assert.strictEqual(genesis.readWorkItem(root, 'wi_c').steps_completed.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('crash injection: migrate retry after failed state', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({ run_id: 'run-m', issue_id: 'EPH-M', mode: 'interactive', steps: [] }),
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_m' });
    genesis.writeMigrationState(root, {
      schema_version: 1,
      status: 'failed',
      work_item_id: 'wi_m',
      created_files: ['.genesis/project/work_items/wi_m.json'],
      pre_rollback: { project: genesis.readProject(root), work_items: {} },
      step: 'work_item',
      error: 'simulated',
    });
    const r = genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_m' });
    assert.ok(r.complete || r.alreadyComplete);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('crash injection: rollback after failed mid-migrate is consistent', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_rb' });
    genesis.writeMigrationState(root, {
      schema_version: 1,
      status: 'failed',
      work_item_id: 'wi_rb',
      created_files: [],
      pre_rollback: {
        project: genesis.readProject(root),
        work_items: {},
      },
      step: 'begin',
    });
    const rb = genesis.rollbackMigration(root);
    assert.strictEqual(rb.rolledBack, true);
    assert.ok(!genesis.readMigrationState(root));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});