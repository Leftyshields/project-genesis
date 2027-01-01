'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const { execSync } = require('child_process');
const genesis = require('./genesis-test-only-api.js');

const { saveApprovedBacklog } = require('../tests/fixtures/approved-backlog.js');

const repoRoot = path.join(__dirname, '..');
const stateCli = path.join(repoRoot, 'scripts', 'genesis-state.js');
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
    genesis.writeJsonAtomic(root, genesis.scopedRunConfig(root, 'wi_h'), {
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
    saveApprovedBacklog(root, {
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
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_hs', priority: 1 }] });
    genesis.recordStoryStartApproval(root, 'wi_hs', { confirm: 'human' });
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
    const qaRel = genesis.scopedArtifactRel('wi_pm', '.ai/context/test_results.json');
    const qaFull = path.join(root, qaRel);
    fs.mkdirSync(path.dirname(qaFull), { recursive: true });
    genesis.updateWorkItem(root, 'wi_pm', (d) => ({
      ...d,
      status: 'active',
      run_id: 'run-pm',
      revision: d.revision + 1,
    }));
    const wiPm = genesis.readWorkItem(root, 'wi_pm');
    fs.writeFileSync(
      qaFull,
      JSON.stringify({
        final_passed: true,
        command: 'npm test',
        approval_binding_hash_at_qa: genesis.hashStoryStartApprovalBinding(root, wiPm),
        requirements_scope_hash_at_qa: null,
      }),
      'utf-8'
    );
    genesis.writeRunConfigDerivedCache(root, wiPm, null);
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

test('engineering: governed QA with matching execution id passes postmortem prerequisite', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_pm_gov' });
    genesis.createWorkItem(root, { work_item_id: 'wi_pm_gov', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_pm_gov');
    const execId = 'exec-recovery-fixture-1';
    const qaRel = genesis.scopedArtifactRel('wi_pm_gov', '.ai/context/test_results.json');
    const qaFull = path.join(root, qaRel);
    fs.mkdirSync(path.dirname(qaFull), { recursive: true });
    genesis.updateWorkItem(root, 'wi_pm_gov', (d) => ({
      ...d,
      status: 'active',
      run_id: 'run-pm-gov',
      qa_latest_generation: 1,
      qa_execution_id: execId,
      revision: d.revision + 1,
    }));
    const wiGov = genesis.readWorkItem(root, 'wi_pm_gov');
    fs.writeFileSync(
      qaFull,
      JSON.stringify({
        final_passed: true,
        published_generation: 1,
        execution_id: execId,
        command: 'npm test',
        approval_binding_hash_at_qa: genesis.hashStoryStartApprovalBinding(root, wiGov),
        requirements_scope_hash_at_qa: null,
      }),
      'utf-8'
    );
    genesis.writeRunConfigDerivedCache(root, wiGov, null);
    const postRel = genesis.scopedArtifactRel('wi_pm_gov', '.ai/context/postmortem.md');
    const closureRel = genesis.scopedArtifactRel('wi_pm_gov', '.ai/context/closure_EPH-GOV.md');
    for (const rel of [postRel, closureRel]) {
      const full = path.join(root, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, '# Notes\n\nEnough content for gate.\n', 'utf-8');
    }
    genesis.validateGovernedStepGateContent(root, 'postmortem', [postRel, closureRel]);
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
    genesis.writeJsonAtomic(root, genesis.scopedRunConfig(root, 'wi_dec'), {
      run_id: 'run-dec',
      work_item_id: 'wi_dec',
      mode: 'interactive',
      halted: false,
      steps: [{ name: 'capture', completed_at: 't', artifacts: ['a.md'] }],
    });
    const first = genesis.recoverRunState(root);
    assert.ok(first.decisions_backfilled >= 2);
    const scope = { work_item_id: 'wi_dec', run_id: 'run-dec' };
    assert.ok(decisionLogContainsStep(root, 'capture', scope));
    assert.ok(decisionLogContainsStep(root, 'explore', scope));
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

test('governed: closed work item rejects further steps and halt', () => {
  const root = mkdtemp();
  const { stepComplete } = require('../scripts/genesis-run.js');
  try {
    genesis.initProjectStore(root, { project_id: 'proj_closed' });
    genesis.createWorkItem(root, {
      work_item_id: 'wi_closed',
      work_item_type: 'bug',
      capture_issue_id: 'EPH-CLOSED',
    });
    genesis.setActiveWorkItem(root, 'wi_closed');
    genesis.updateWorkItem(root, 'wi_closed', (d) => ({
      ...d,
      status: 'completed',
      workflow_position: 'none',
      run_id: 'run-cl',
      steps_completed: [{ name: 'postmortem', completed_at: 't', artifacts: [], recoverability: 'local' }],
      delivery_outcome: 'failed',
      revision: d.revision + 1,
    }));
    genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, 'wi_closed'), null);
    assert.throws(() => stepComplete(root, 'qa', [], { skipGateCheck: true }), /closed/);
    assert.throws(() => genesis.haltRunGoverned(root, 'qa', 'no'), /closed/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed: migration retry succeeds after delivery outcome update', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({
        run_id: 'run-qa-mig',
        issue_id: 'EPH-QA',
        mode: 'interactive',
        steps: [
          { name: 'capture', status: 'completed', completed_at: 't', artifacts: [] },
          { name: 'explore', status: 'completed', completed_at: 't', artifacts: [] },
          { name: 'design_decisions', status: 'completed', completed_at: 't', artifacts: [] },
          { name: 'create_plan', status: 'completed', completed_at: 't', artifacts: [] },
          { name: 'pre_implementation_checklist', status: 'completed', completed_at: 't', artifacts: [] },
          { name: 'execute_plan', status: 'completed', completed_at: 't', artifacts: [] },
          { name: 'code_review', status: 'completed', completed_at: 't', artifacts: [] },
          { name: 'qa', status: 'completed', completed_at: 't', artifacts: [] },
        ],
      }),
      'utf-8'
    );
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'test_results.json'),
      JSON.stringify({ final_passed: true, attempts: [{ passed: true }] }),
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_mig_qa' });
    genesis.__setMigrationTestHooksForTests({ failAfterDeliveryUpdate: true });
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_qa' }),
      /fail_after_delivery_update/
    );
    genesis.__setMigrationTestHooksForTests(null);
    assert.strictEqual(genesis.readMigrationState(root).status, 'failed');
    const wiMid = genesis.readWorkItem(root, 'wi_qa');
    assert.strictEqual(wiMid.delivery_outcome, 'failed');
    const done = genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_qa' });
    assert.ok(done.complete || done.alreadyComplete);
    assert.strictEqual(genesis.readMigrationState(root).status, 'complete');
  } finally {
    genesis.__setMigrationTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed: rollback refused after failed migration edit unless force', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({ run_id: 'run-rbf', issue_id: 'EPH-RBF', mode: 'interactive', steps: [] }),
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_rbf' });
    genesis.__setMigrationTestHooksForTests({ failAfterDeliveryUpdate: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'test_results.json'),
      JSON.stringify({ final_passed: true, attempts: [{ passed: true }] }),
      'utf-8'
    );
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({
        run_id: 'run-rbf',
        issue_id: 'EPH-RBF',
        mode: 'interactive',
        steps: [
          { name: 'capture', status: 'completed', completed_at: 't', artifacts: [] },
          { name: 'qa', status: 'completed', completed_at: 't', artifacts: [] },
        ],
      }),
      'utf-8'
    );
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_rbf' }),
      /fail_after_delivery_update/
    );
    genesis.__setMigrationTestHooksForTests(null);
    genesis.updateWorkItem(root, 'wi_rbf', (d) => ({
      ...d,
      execution_mode: 'autonomous',
      revision: d.revision + 1,
    }));
    assert.throws(() => genesis.rollbackMigration(root), /Rollback refused/);
    const rolled = genesis.rollbackMigration(root, { force: true });
    assert.strictEqual(rolled.rolledBack, true);
  } finally {
    genesis.__setMigrationTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed: migration records revision before delivery write for crash retry', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({
        run_id: 'run-pre',
        issue_id: 'EPH-PRE',
        mode: 'interactive',
        steps: [
          { name: 'capture', status: 'completed', completed_at: 't', artifacts: [] },
          { name: 'qa', status: 'completed', completed_at: 't', artifacts: [] },
        ],
      }),
      'utf-8'
    );
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'test_results.json'),
      JSON.stringify({ final_passed: true, attempts: [{ passed: true }] }),
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_pre' });
    genesis.__setMigrationTestHooksForTests({ failAfterDeliveryUpdate: true });
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_pre' }),
      /fail_after_delivery_update/
    );
    genesis.__setMigrationTestHooksForTests(null);
    const mid = genesis.readMigrationState(root);
    const wiAfterCrash = genesis.readWorkItem(root, 'wi_pre');
    assert.strictEqual(mid.work_item_revision_after_pending_delivery, wiAfterCrash.revision);
    assert.strictEqual(mid.pending_delivery_outcome, 'failed');
    assert.strictEqual(wiAfterCrash.delivery_outcome, 'failed');
    const done = genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_pre' });
    assert.ok(done.complete || done.alreadyComplete);
  } finally {
    genesis.__setMigrationTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function seedQaLegacyForMigrate(root, workItemPrefix) {
  fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
  fs.writeFileSync(
    path.join(root, '.ai', 'context', 'test_results.json'),
    JSON.stringify({ final_passed: true, attempts: [{ passed: true }] }),
    'utf-8'
  );
  fs.writeFileSync(
    path.join(root, '.ai', 'context', 'run_config.json'),
    JSON.stringify({
      run_id: `run-${workItemPrefix}`,
      issue_id: `EPH-${workItemPrefix}`,
      mode: 'interactive',
      steps: [
        { name: 'capture', status: 'completed', completed_at: 't', artifacts: [] },
        { name: 'qa', status: 'completed', completed_at: 't', artifacts: [] },
      ],
    }),
    'utf-8'
  );
}

test('governed: pending delivery interrupted before write allows retry and rollback', () => {
  const root = mkdtemp();
  try {
    seedQaLegacyForMigrate(root, 'intr');
    genesis.initProjectStore(root, { project_id: 'proj_intr' });
    genesis.__setMigrationTestHooksForTests({ failBeforeDeliveryWrite: true });
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_intr' }),
      /fail_before_delivery_write/
    );
    genesis.__setMigrationTestHooksForTests(null);
    const wi = genesis.readWorkItem(root, 'wi_intr');
    assert.strictEqual(wi.delivery_outcome, null);
    assert.strictEqual(genesis.readMigrationState(root).pending_delivery_outcome, 'failed');
    genesis.rollbackMigration(root);
    assert.ok(!genesis.readWorkItem(root, 'wi_intr'));
  } finally {
    genesis.__setMigrationTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed: pending delivery after write allows retry without duplicate revision', () => {
  const root = mkdtemp();
  try {
    seedQaLegacyForMigrate(root, 'after');
    genesis.initProjectStore(root, { project_id: 'proj_after' });
    genesis.__setMigrationTestHooksForTests({ failAfterDeliveryUpdate: true });
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_after' }),
      /fail_after_delivery_update/
    );
    genesis.__setMigrationTestHooksForTests(null);
    const revBeforeRetry = genesis.readWorkItem(root, 'wi_after').revision;
    const done = genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_after' });
    assert.ok(done.complete || done.alreadyComplete);
    assert.strictEqual(genesis.readWorkItem(root, 'wi_after').revision, revBeforeRetry);
    genesis.rollbackMigration(root);
  } finally {
    genesis.__setMigrationTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed: pending delivery user edit blocks retry and rollback without force', () => {
  const root = mkdtemp();
  try {
    seedQaLegacyForMigrate(root, 'edit');
    genesis.initProjectStore(root, { project_id: 'proj_edit' });
    genesis.__setMigrationTestHooksForTests({ failBeforeDeliveryWrite: true });
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_edit' }),
      /fail_before_delivery_write/
    );
    genesis.__setMigrationTestHooksForTests(null);
    genesis.updateWorkItem(root, 'wi_edit', (d) => ({
      ...d,
      execution_mode: 'autonomous',
      revision: d.revision + 1,
    }));
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_edit' }),
      /Migration retry refused/
    );
    assert.throws(() => genesis.rollbackMigration(root), /Rollback refused/);
    assert.strictEqual(genesis.rollbackMigration(root, { force: true }).rolledBack, true);
  } finally {
    genesis.__setMigrationTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('CLI: migrate rollback --force after work item edit', () => {
  const root = mkdtemp();
  try {
    seedQaLegacyForMigrate(root, 'cli');
    genesis.initProjectStore(root, { project_id: 'proj_cli' });
    genesis.__setMigrationTestHooksForTests({ failAfterDeliveryUpdate: true });
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_cli' }),
      /fail_after_delivery_update/
    );
    genesis.__setMigrationTestHooksForTests(null);
    genesis.updateWorkItem(root, 'wi_cli', (d) => ({
      ...d,
      execution_mode: 'autonomous',
      revision: d.revision + 1,
    }));
    assert.throws(
      () => execSync(`node ${JSON.stringify(stateCli)} migrate rollback`, { cwd: root, stdio: 'pipe' }),
      /Rollback refused/
    );
    execSync(`node ${JSON.stringify(stateCli)} migrate rollback --force`, { cwd: root, stdio: 'pipe' });
    assert.strictEqual(genesis.readMigrationState(root), null);
  } finally {
    genesis.__setMigrationTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed: migration retry refuses when work item changed', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({ run_id: 'run-mr', issue_id: 'EPH-MR', mode: 'interactive', steps: [] }),
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_mr' });
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_mr' });
    genesis.updateWorkItem(root, 'wi_mr', (d) => ({ ...d, revision: d.revision + 1 }));
    genesis.writeMigrationState(root, {
      ...(genesis.readMigrationState(root) || {}),
      status: 'failed',
      step: 'work_item',
    });
    assert.throws(() => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_mr' }), /changed since migration/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed: migration retry preserves work item progress', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({
        run_id: 'run-pr',
        issue_id: 'EPH-PR',
        mode: 'interactive',
        steps: [{ name: 'capture', completed_at: 't', artifacts: [] }],
      }),
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_pr' });
    genesis.writeWorkItem(root, {
      schema_version: genesis.WORK_ITEM_SCHEMA_VERSION,
      work_item_id: 'wi_pr',
      work_item_type: 'story',
      capture_issue_id: 'EPH-PR',
      status: 'blocked',
      workflow_position: 'explore',
      halted: true,
      halt_step: 'explore',
      halt_reason: 'test',
      steps_completed: [{ name: 'capture', completed_at: 't', artifacts: [], recoverability: 'local' }],
      revision: 2,
    });
    genesis.writeMigrationState(root, {
      schema_version: 1,
      status: 'failed',
      work_item_id: 'wi_pr',
      created_files: ['.genesis/project/work_items/wi_pr.json'],
      pre_rollback: { project: genesis.readProject(root), work_items: {} },
      step: 'work_item',
      work_item_revision_at_migration_start: 2,
    });
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_pr' });
    const wi = genesis.readWorkItem(root, 'wi_pr');
    assert.strictEqual(wi.halted, true);
    assert.strictEqual(wi.steps_completed.length, 1);
    assert.ok(wi.revision >= 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed: capture issue id cannot be reused across work items', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_cap' });
    genesis.createWorkItem(root, {
      work_item_id: 'wi_a',
      work_item_type: 'story',
      capture_issue_id: 'EPH-SAME',
    });
    assert.throws(
      () =>
        genesis.createWorkItem(root, {
          work_item_id: 'wi_b',
          work_item_type: 'bug',
          capture_issue_id: 'eph-same',
        }),
      /already used/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed: postmortem retry with different artifact list is refused after closure', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_pm' });
    genesis.createWorkItem(root, { work_item_id: 'wi_pm', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_pm');
    const post = genesis.scopedArtifactRel('wi_pm', '.ai/context/postmortem.md');
    const postFull = path.join(root, post);
    fs.mkdirSync(path.dirname(postFull), { recursive: true });
    fs.writeFileSync(postFull, '# Postmortem\n\nFriction notes here.\n', 'utf-8');
    const extra = genesis.scopedArtifactRel('wi_pm', '.ai/context/decoy.md');
    const hash = genesis.hashArtifactFile(root, post);
    genesis.updateWorkItem(root, 'wi_pm', (d) => ({
      ...d,
      status: 'completed',
      workflow_position: 'none',
      run_id: 'run-pm',
      steps_completed: [
        {
          name: 'postmortem',
          completed_at: new Date().toISOString(),
          artifacts: [post],
          artifact_content_hashes: { [post]: hash },
          recoverability: 'local',
        },
      ],
      revision: d.revision + 1,
    }));
    genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, 'wi_pm'), null);
    assert.throws(
      () =>
        genesis.completeGovernedStep(root, {
          stepName: 'postmortem',
          gateArtifacts: [post, extra],
          skipGateCheck: true,
        }),
      /artifact list must match/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed: last step retry with different artifacts is rejected', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_retry' });
    genesis.createWorkItem(root, { work_item_id: 'wi_ret', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_ret');
    const cap = genesis.scopedArtifactRel('wi_ret', '.ai/context/last_capture.md');
    const capFull = path.join(root, cap);
    fs.mkdirSync(path.dirname(capFull), { recursive: true });
    fs.writeFileSync(capFull, '# Issue ID\nEPH-R\n\nBody.\n', 'utf-8');
    genesis.updateWorkItem(root, 'wi_ret', (d) => ({
      ...d,
      status: 'active',
      run_id: 'run-ret',
      revision: d.revision + 1,
    }));
    genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, 'wi_ret'), null);
    genesis.completeGovernedStep(root, {
      stepName: 'capture',
      gateArtifacts: [cap],
      skipGateCheck: true,
    });
    fs.writeFileSync(capFull, '# Issue ID\nEPH-R\n\nChanged body.\n', 'utf-8');
    assert.throws(
      () =>
        genesis.completeGovernedStep(root, {
          stepName: 'capture',
          gateArtifacts: [cap],
          skipGateCheck: true,
        }),
      /Artifact content changed/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});