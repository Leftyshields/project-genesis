'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const genesis = require('./genesis-state.js');
const { initRun, haltRun, stepComplete, validateStepGate } = require('../scripts/genesis-run.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-eng-'));
}

test('engineering: recoverRunState rebuilds run_config when halt drifted on work item', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_halt_drift' });
    genesis.createWorkItem(root, { work_item_id: 'wi_h', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_h');
    genesis.updateWorkItem(root, 'wi_h', (d) => ({
      ...d,
      status: 'blocked',
      halted: true,
      halt_step: 'explore',
      halt_reason: 'test',
      run_id: 'run-h',
      steps_completed: [],
      revision: d.revision + 1,
    }));
    genesis.writeJsonAtomic(genesis.scopedRunConfig(root, 'wi_h'), {
      run_id: 'run-h',
      work_item_id: 'wi_h',
      mode: 'interactive',
      halted: false,
      steps: [],
    });
    genesis.recoverRunState(root);
    const onDisk = genesis.readRunConfigCacheBestEffort(root, 'wi_h');
    assert.strictEqual(onDisk.halted, true);
    assert.strictEqual(onDisk.halt_step, 'explore');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('engineering: idempotent governed step retry after fail-after-work-item hook', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_idem_retry' });
    genesis.createWorkItem(root, { work_item_id: 'wi_idem', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_idem');
    const cap = genesis.scopedArtifactRel('wi_idem', '.ai/context/last_capture.md');
    const capFull = path.join(root, cap);
    fs.mkdirSync(path.dirname(capFull), { recursive: true });
    fs.writeFileSync(capFull, '# Issue ID\nEPH-IDEM\n\nBody.\n', 'utf-8');
    genesis.updateWorkItem(root, 'wi_idem', (d) => ({
      ...d,
      status: 'active',
      run_id: 'run-idem',
      revision: d.revision + 1,
    }));
    genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, 'wi_idem'), null);
    genesis.__setPersistStepCompletionTestHooksForTests({ failAfterWorkItem: true });
    assert.throws(
      () =>
        genesis.completeGovernedStep(root, {
          stepName: 'capture',
          gateArtifacts: [cap],
          skipGateCheck: true,
        }),
      /fail_after_work_item/
    );
    genesis.__setPersistStepCompletionTestHooksForTests(null);
    assert.doesNotThrow(() =>
      genesis.completeGovernedStep(root, {
        stepName: 'capture',
        gateArtifacts: [cap],
        skipGateCheck: true,
      })
    );
    assert.strictEqual(genesis.readWorkItem(root, 'wi_idem').steps_completed.length, 1);
  } finally {
    genesis.__setPersistStepCompletionTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('engineering: failed migration retries without losing pre_rollback snapshot', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({ run_id: 'run-mig-re', issue_id: 'EPH-M', mode: 'interactive', steps: [] }),
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_mig_re' });
    try {
      genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_mig_re' });
    } catch {
      /* simulated crash may leave failed */
    }
    genesis.writeMigrationState(root, {
      schema_version: 1,
      status: 'failed',
      work_item_id: 'wi_mig_re',
      created_files: [],
      pre_rollback: { project: genesis.readProject(root), work_items: {} },
      step: 'begin',
      error: 'simulated',
    });
    const result = genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_mig_re' });
    assert.ok(result.complete || result.alreadyComplete);
    const mig = genesis.readMigrationState(root);
    assert.strictEqual(mig.status, 'complete');
    assert.ok(mig.pre_rollback?.project);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('engineering: waiting stories are not selected as eligible', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_wait' });
    genesis.createWorkItem(root, { work_item_id: 'wi_wait', work_item_type: 'story' });
    genesis.createWorkItem(root, { work_item_id: 'wi_ready', work_item_type: 'story' });
    genesis.updateWorkItem(root, 'wi_wait', (d) => ({ ...d, status: 'waiting', revision: d.revision + 1 }));
    genesis.saveBacklog(root, {
      stories: [
        { work_item_id: 'wi_wait', priority: 1 },
        { work_item_id: 'wi_ready', priority: 2 },
      ],
    });
    const { eligible } = genesis.listEligibleStories(root);
    assert.strictEqual(eligible[0].work_item_id, 'wi_ready');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('engineering: start-story rejects halted work item', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_hstart' });
    genesis.createWorkItem(root, {
      work_item_id: 'wi_hs',
      work_item_type: 'story',
      capture_issue_id: 'EPH-HS',
    });
    genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_hs', priority: 1 }] });
    genesis.recordStoryStartApproval(root, 'wi_hs');
    genesis.setActiveWorkItem(root, 'wi_hs');
    genesis.updateWorkItem(root, 'wi_hs', (d) => ({
      ...d,
      halted: true,
      halt_step: 'explore',
      status: 'blocked',
      revision: d.revision + 1,
    }));
    assert.throws(
      () => genesis.startStoryDevelopment(root, 'wi_hs', { initRun: () => ({}) }),
      /clear-halt/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('engineering: postmortem gate requires distinct postmortem.md not closure only', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_pm_gate' });
    genesis.createWorkItem(root, { work_item_id: 'wi_pm', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_pm');
    const closure = genesis.scopedArtifactRel('wi_pm', '.ai/context/closure_EPH.md');
    const closureFull = path.join(root, closure);
    fs.mkdirSync(path.dirname(closureFull), { recursive: true });
    fs.writeFileSync(closureFull, '# Closure\n\nEnough content here.\n', 'utf-8');
    assert.throws(
      () => genesis.validateGovernedStepGateContent(root, 'postmortem', [closure]),
      /postmortem\.md/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('engineering: recoverRunState backfills decisions.tsv without duplicates', () => {
  const root = mkdtemp();
  const { decisionLogContainsStep, decisionsPath } = require('../scripts/decision-log.js');
  try {
    genesis.initProjectStore(root, { project_id: 'proj_dec' });
    genesis.createWorkItem(root, { work_item_id: 'wi_dec', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_dec');
    genesis.updateWorkItem(root, 'wi_dec', (d) => ({
      ...d,
      status: 'active',
      run_id: 'run-dec',
      steps_completed: [
        { name: 'capture', completed_at: 't', artifacts: ['a.md'], recoverability: 'local' },
        { name: 'explore', completed_at: 't2', artifacts: [], recoverability: 'local' },
      ],
      revision: d.revision + 1,
    }));
    genesis.writeJsonAtomic(genesis.scopedRunConfig(root, 'wi_dec'), {
      run_id: 'run-dec',
      work_item_id: 'wi_dec',
      mode: 'interactive',
      halted: false,
      steps: [{ name: 'capture', completed_at: 't', artifacts: ['a.md'] }],
    });
    const first = genesis.recoverRunState(root);
    assert.ok(first.decisions_backfilled >= 2);
    assert.ok(decisionLogContainsStep(root, 'capture'));
    assert.ok(decisionLogContainsStep(root, 'explore'));
    const rows = fs.readFileSync(decisionsPath(root), 'utf-8').split('\n').filter(Boolean);
    const captureRows = rows.filter((l) => l.includes('completed genesis step capture'));
    assert.strictEqual(captureRows.length, 1);
    const second = genesis.recoverRunState(root);
    assert.strictEqual(second.decisions_backfilled, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('engineering: rollback after migrate restores exact pre-adoption project tree', () => {
  const root = mkdtemp();
  try {
    const exploreRel = '.ai/context/last_explore.md';
    const exploreContent = '# Explore\n\nUnique rollback fixture content.\n';
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(path.join(root, exploreRel), exploreContent, 'utf-8');
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({
        run_id: 'run-rb',
        issue_id: 'EPH-RB',
        mode: 'interactive',
        steps: [{ name: 'capture', completed_at: 't', artifacts: [] }],
      }),
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_rb' });
    const projectBefore = JSON.parse(JSON.stringify(genesis.readProject(root)));
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_rb' });
    const scopedExplore = genesis.scopedArtifactRel('wi_rb', exploreRel);
    assert.strictEqual(fs.readFileSync(path.join(root, scopedExplore), 'utf-8'), exploreContent);
    assert.strictEqual(genesis.readProject(root).legacy_artifacts_adopted_by, 'wi_rb');
    genesis.rollbackMigration(root);
    const projectAfter = genesis.readProject(root);
    assert.deepStrictEqual(projectAfter, projectBefore);
    assert.ok(!fs.existsSync(path.join(root, scopedExplore)));
    assert.strictEqual(fs.readFileSync(path.join(root, exploreRel), 'utf-8'), exploreContent);
    assert.ok(!genesis.readMigrationState(root));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('engineering: corrupt run_config cache is rebuilt from work item', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_corrupt' });
    genesis.createWorkItem(root, { work_item_id: 'wi_cor', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_cor');
    genesis.updateWorkItem(root, 'wi_cor', (d) => ({
      ...d,
      status: 'active',
      run_id: 'run-cor',
      steps_completed: [{ name: 'capture', completed_at: 't', artifacts: [], recoverability: 'local' }],
      revision: d.revision + 1,
    }));
    const cfgPath = genesis.scopedRunConfig(root, 'wi_cor');
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.writeFileSync(cfgPath, '{not json', 'utf-8');
    const recovered = genesis.recoverRunState(root);
    assert.strictEqual(recovered.recovered, true);
    const fixed = genesis.readRunConfigCacheBestEffort(root, 'wi_cor');
    assert.strictEqual(fixed.steps.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});