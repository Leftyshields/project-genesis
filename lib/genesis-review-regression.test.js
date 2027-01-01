'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const { execSync } = require('child_process');

const genesis = require('./genesis-test-only-api.js');
const testHooks = require('./genesis-test-hooks.js');

const { saveApprovedBacklog } = require('../tests/fixtures/approved-backlog.js');
const {
  validateStepGate,
  expectedNextStep,
  initRun,
  haltRun,
  STEP_ORDER,
} = require('../scripts/genesis-run.js');

const repoRoot = path.join(__dirname, '..');
const stateCli = path.join(repoRoot, 'scripts', 'genesis-state.js');
const runCli = path.join(repoRoot, 'scripts', 'genesis-run.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-review-'));
}

function setupStoryProject(root, workItemId = 'wi_story') {
  genesis.initProjectStore(root, { project_id: 'proj_review' });
  genesis.createWorkItem(root, {
    work_item_id: workItemId,
    work_item_type: 'story',
    capture_issue_id: 'EPH-EXPECTED',
  });
  return workItemId;
}

test('R1: story not on backlog cannot start', () => {
  const root = mkdtemp();
  try {
    const id = setupStoryProject(root);
    genesis.createWorkItem(root, { work_item_id: 'wi_other', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_other', priority: 1 }] });
    assert.throws(
      () => genesis.startStoryDevelopment(root, id, { initRun: () => ({}) }),
      /not on the backlog/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R1: completed story cannot restart', () => {
  const root = mkdtemp();
  try {
    const id = setupStoryProject(root);
    saveApprovedBacklog(root, { stories: [{ work_item_id: id, priority: 1 }] });
    genesis.recordStoryStartApproval(root, id, { confirm: 'human' });
    genesis.updateWorkItem(root, id, (d) => ({
      ...d,
      status: 'completed',
      workflow_position: 'none',
      delivery_outcome: 'succeeded',
      revision: d.revision + 1,
    }));
    assert.throws(
      () => genesis.startStoryDevelopment(root, id, { initRun: () => ({}) }),
      /completed/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R1: stale approval rejected when work item revision changes', () => {
  const root = mkdtemp();
  try {
    const id = setupStoryProject(root);
    saveApprovedBacklog(root, { stories: [{ work_item_id: id, priority: 1 }] });
    genesis.recordStoryStartApproval(root, id, { confirm: 'human' });
    genesis.updateWorkItem(root, id, (d) => ({
      ...d,
      capture_issue_id: 'EPH-CHANGED',
      revision: d.revision + 1,
    }));
    assert.throws(
      () => genesis.startStoryDevelopment(root, id, { initRun: () => ({}) }),
      /approve-start|scope changed/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R2: wrong Capture issue ID rejected at gate', () => {
  const root = mkdtemp();
  try {
    setupStoryProject(root, 'wi_cap');
    genesis.setActiveWorkItem(root, 'wi_cap');
    genesis.updateWorkItem(root, 'wi_cap', (d) => ({
      ...d,
      status: 'active',
      workflow_position: 'capture',
      revision: d.revision + 1,
    }));
    const capRel = genesis.scopedArtifactRel('wi_cap', '.ai/context/last_capture.md');
    const capFull = path.join(root, capRel);
    fs.mkdirSync(path.dirname(capFull), { recursive: true });
    fs.writeFileSync(capFull, '# Issue ID\nEPH-WRONG\n', 'utf-8');
    genesis.writeJsonAtomic(root, genesis.scopedRunConfig(root, 'wi_cap'), {
      run_id: 'run-cap',
      mode: 'interactive',
      work_item_id: 'wi_cap',
      steps: [],
    });
    const gate = validateStepGate(root, 'capture', { requireOrder: false });
    assert.strictEqual(gate.valid, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R2: recorded artifact hashes verified on governed gate validation', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_hash' });
    genesis.createWorkItem(root, { work_item_id: 'wi_hash', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_hash');
    testHooks.updateJsonWithRevisionForTests(root, genesis.projectFile(root), (doc) => ({
      ...doc,
      workflow_governance_engaged: true,
      revision: doc.revision + 1,
    }));
    const artifact = genesis.scopedArtifactRel('wi_hash', '.ai/context/last_capture.md');
    const artifactFull = path.join(root, artifact);
    fs.mkdirSync(path.dirname(artifactFull), { recursive: true });
    fs.writeFileSync(artifactFull, '# Issue ID\nEPH-HASH\n\nBody.\n', 'utf-8');
    genesis.updateWorkItem(root, 'wi_hash', (d) => ({
      ...d,
      status: 'active',
      run_id: 'run-hash',
      workflow_position: 'capture',
      revision: d.revision + 1,
    }));
    genesis.writeJsonAtomic(root, genesis.scopedRunConfig(root, 'wi_hash'), {
      run_id: 'run-hash',
      work_item_id: 'wi_hash',
      mode: 'interactive',
      steps: [],
    });
    genesis.applyStepToActiveWorkItem(root, 'capture', [artifact]);
    fs.appendFileSync(artifactFull, '\n# tampered\n', 'utf-8');
    assert.throws(
      () => genesis.validateGovernedStepGateContent(root, 'capture', [artifact]),
      /Artifact content changed/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R2: symlink artifact outside work item scope rejected', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_sym' });
    genesis.createWorkItem(root, { work_item_id: 'wi_sym', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_sym');
    const outside = path.join(root, '.ai', 'context', 'decoy_capture.md');
    fs.mkdirSync(path.dirname(outside), { recursive: true });
    fs.writeFileSync(outside, '# Issue ID\nEPH-DECOY\n', 'utf-8');
    const scoped = path.join(
      root,
      genesis.scopedArtifactRel('wi_sym', '.ai/context/last_capture.md')
    );
    fs.mkdirSync(path.dirname(scoped), { recursive: true });
    fs.symlinkSync(outside, scoped);
    assert.throws(() => {
      genesis.assertArtifactInActiveScope(root, path.relative(root, scoped));
    }, /symbolic link|symlink|scope|outside/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R3: failed QA cannot complete qa step', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_qa' });
    genesis.createWorkItem(root, { work_item_id: 'wi_qa', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_qa');
    const qaRel = genesis.scopedArtifactRel('wi_qa', '.ai/context/test_results.json');
    const qaFull = path.join(root, qaRel);
    fs.mkdirSync(path.dirname(qaFull), { recursive: true });
    fs.writeFileSync(
      qaFull,
      `${JSON.stringify({ command: 'npm test', final_passed: false, attempts: [] })}\n`,
      'utf-8'
    );
    const priorSteps = STEP_ORDER.slice(0, -1).map((name) => ({
      name,
      completed_at: 't',
      artifacts: [],
      recoverability: 'local',
    }));
    genesis.updateWorkItem(root, 'wi_qa', (d) => ({
      ...d,
      status: 'active',
      run_id: 'run-qa',
      workflow_position: 'qa',
      steps_completed: priorSteps,
      revision: d.revision + 1,
    }));
    genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, 'wi_qa'), null);
    assert.throws(
      () => validateStepGate(root, 'qa', { requireOrder: false }),
      /not complete for the current scope/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R3: failed delivery does not satisfy story dependency', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_dep' });
    genesis.createWorkItem(root, { work_item_id: 'wi_a', work_item_type: 'story' });
    genesis.createWorkItem(root, {
      work_item_id: 'wi_b',
      work_item_type: 'story',
      depends_on: ['wi_a'],
    });
    saveApprovedBacklog(root, {
      stories: [
        { work_item_id: 'wi_a', priority: 1 },
        { work_item_id: 'wi_b', priority: 2 },
      ],
    });
    genesis.updateWorkItem(root, 'wi_a', (d) => ({
      ...d,
      status: 'completed',
      workflow_position: 'none',
      delivery_outcome: 'failed',
      revision: d.revision + 1,
    }));
    const { eligible } = genesis.listEligibleStories(root);
    assert.strictEqual(eligible.find((e) => e.work_item_id === 'wi_b'), undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R4: init-project cannot overwrite existing project store', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_one' });
    assert.throws(() => genesis.initProjectStore(root, { project_id: 'proj_two' }), /already/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R4: createWorkItem cannot overwrite existing work item', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_wi' });
    genesis.createWorkItem(root, { work_item_id: 'wi_dup', work_item_type: 'story' });
    assert.throws(
      () => genesis.createWorkItem(root, { work_item_id: 'wi_dup', work_item_type: 'story' }),
      /already exists/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R5: migration after capture expects explore as next step', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({
        run_id: 'run-mig-cap',
        issue_id: 'EPH-MIG',
        mode: 'interactive',
        steps: [{ name: 'capture', status: 'completed', completed_at: '2020-01-01T00:00:00Z', artifacts: [] }],
      }),
      'utf-8'
    );
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'last_capture.md'),
      '# Issue ID\nEPH-MIG\n',
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_mig5' });
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_mig5' });
    const wi = genesis.readWorkItem(root, 'wi_mig5');
    assert.strictEqual(wi.workflow_position, 'explore');
    const cfg = genesis.readJsonFile(root, genesis.scopedRunConfig(root, 'wi_mig5'));
    assert.strictEqual(expectedNextStep(cfg), 'explore');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R5: rollback restores governance off after completed migration', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({ run_id: 'run-rb', issue_id: 'EPH-RB', mode: 'interactive', steps: [] }),
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_rb' });
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_rb' });
    assert.strictEqual(genesis.projectWorkflowEngaged(root), true);
    genesis.rollbackMigration(root);
    assert.strictEqual(genesis.projectWorkflowEngaged(root), false);
    assert.strictEqual(genesis.readProject(root).active_work_item_id, null);
    assert.ok(!fs.existsSync(genesis.workItemFile(root, 'wi_rb')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R6: recoverRunState rebuilds when step counts match but names differ', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_rec2' });
    genesis.createWorkItem(root, { work_item_id: 'wi_rec2', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_rec2');
    genesis.updateWorkItem(root, 'wi_rec2', (doc) => ({
      ...doc,
      status: 'active',
      workflow_position: 'explore',
      run_id: 'run-rec2',
      steps_completed: [
        {
          name: 'capture',
          completed_at: new Date().toISOString(),
          artifacts: [],
          recoverability: 'local',
        },
      ],
      revision: doc.revision + 1,
    }));
    genesis.writeJsonAtomic(root, genesis.scopedRunConfig(root, 'wi_rec2'), {
      run_id: 'run-rec2',
      mode: 'interactive',
      work_item_id: 'wi_rec2',
      steps: [
        {
          name: 'explore',
          status: 'completed',
          completed_at: new Date().toISOString(),
          artifacts: [],
        },
      ],
    });
    const recovered = genesis.recoverRunState(root);
    assert.ok(recovered.recovered);
    const onDisk = genesis.readJsonFile(root, genesis.scopedRunConfig(root, 'wi_rec2'));
    assert.strictEqual(onDisk.steps[0].name, 'capture');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R6: halt updates work item blocked state', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_halt' });
    genesis.createWorkItem(root, { work_item_id: 'wi_halt', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_halt');
    initRun(root, { mode: 'interactive', authorizedByStateCli: true, workItemId: 'wi_halt' });
    const { haltRun } = require('../scripts/genesis-run.js');
    haltRun(root, 'execute_plan', 'blocked');
    const wi = genesis.readWorkItem(root, 'wi_halt');
    assert.strictEqual(wi.halted, true);
    assert.strictEqual(wi.status, 'blocked');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R8: saveBacklog sets planning_position backlog_established', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_plan' });
    genesis.createWorkItem(root, { work_item_id: 'wi_p', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_p', priority: 1 }] });
    assert.strictEqual(genesis.readProject(root).planning_position, 'backlog_established');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R1: mode change at safe checkpoint allowed on start-story resume', () => {
  const root = mkdtemp();
  try {
    const id = setupStoryProject(root);
    saveApprovedBacklog(root, { stories: [{ work_item_id: id, priority: 1 }] });
    genesis.recordStoryStartApproval(root, id, { mode: 'interactive', confirm: 'human' });
    genesis.startStoryDevelopment(root, id, { mode: 'interactive', initRun: () => ({ run_id: 'r1' }) });
    assert.doesNotThrow(() =>
      genesis.startStoryDevelopment(root, id, {
        mode: 'autonomous',
        initRun: () => ({ run_id: 'r1', preserve: true }),
      })
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R1: unrelated work item revision does not invalidate approval', () => {
  const root = mkdtemp();
  try {
    const id = setupStoryProject(root);
    saveApprovedBacklog(root, { stories: [{ work_item_id: id, priority: 1 }] });
    genesis.recordStoryStartApproval(root, id, { confirm: 'human' });
    genesis.updateWorkItem(root, id, (d) => ({
      ...d,
      execution_mode: 'interactive',
      revision: d.revision + 1,
    }));
    assert.doesNotThrow(() =>
      genesis.assertStoryStartTransition(root, id, { mode: 'interactive' })
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R5: migrate refuses unrelated existing work item', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_mig_dup' });
    genesis.createWorkItem(root, { work_item_id: 'wi_mig_new', work_item_type: 'story' });
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({ run_id: 'r', mode: 'interactive', steps: [] }),
      'utf-8'
    );
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_mig_new' }),
      /already exists/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R5: rollback refused after post-migration work item edits', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({ run_id: 'run-pm', issue_id: 'EPH-PM', mode: 'interactive', steps: [] }),
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_pm' });
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_pm' });
    genesis.updateWorkItem(root, 'wi_pm', (d) => ({ ...d, revision: d.revision + 1 }));
    assert.throws(() => genesis.rollbackMigration(root), /Rollback refused/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R6: recovery throws when run_config has extra completed steps', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_extra' });
    genesis.createWorkItem(root, { work_item_id: 'wi_extra', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_extra');
    genesis.updateWorkItem(root, 'wi_extra', (d) => ({
      ...d,
      status: 'active',
      run_id: 'run-extra',
      steps_completed: [],
      revision: d.revision + 1,
    }));
    genesis.writeJsonAtomic(root, genesis.scopedRunConfig(root, 'wi_extra'), {
      run_id: 'run-extra',
      work_item_id: 'wi_extra',
      mode: 'interactive',
      steps: [
        { name: 'capture', status: 'completed', completed_at: new Date().toISOString(), artifacts: [] },
      ],
    });
    assert.throws(() => genesis.recoverRunState(root), /more completed steps than the work item/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R6: recovery throws when equal-length step revision mismatch', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_rev' });
    genesis.createWorkItem(root, { work_item_id: 'wi_rev', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_rev');
    const step = {
      name: 'capture',
      completed_at: new Date().toISOString(),
      artifacts: [],
      state_revision_at_completion: 5,
      recoverability: 'local',
    };
    genesis.updateWorkItem(root, 'wi_rev', (d) => ({
      ...d,
      status: 'active',
      run_id: 'run-rev',
      steps_completed: [step],
      revision: d.revision + 1,
    }));
    genesis.writeJsonAtomic(root, genesis.scopedRunConfig(root, 'wi_rev'), {
      run_id: 'run-rev',
      work_item_id: 'wi_rev',
      mode: 'interactive',
      steps: [
        {
          name: 'capture',
          status: 'completed',
          completed_at: step.completed_at,
          artifacts: [],
          state_revision: 99,
        },
      ],
    });
    assert.throws(() => genesis.recoverRunState(root), /state revision mismatch/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R6: recovery throws when equal length but run_id differs', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_rid' });
    genesis.createWorkItem(root, { work_item_id: 'wi_rid', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_rid');
    const step = {
      name: 'capture',
      completed_at: new Date().toISOString(),
      artifacts: [],
      recoverability: 'local',
    };
    genesis.updateWorkItem(root, 'wi_rid', (d) => ({
      ...d,
      status: 'active',
      run_id: 'run-A',
      workflow_position: 'explore',
      steps_completed: [step],
      revision: d.revision + 1,
    }));
    genesis.writeJsonAtomic(root, genesis.scopedRunConfig(root, 'wi_rid'), {
      run_id: 'run-B',
      work_item_id: 'wi_rid',
      mode: 'interactive',
      steps: [{ name: 'capture', status: 'completed', completed_at: step.completed_at, artifacts: [] }],
    });
    assert.throws(() => genesis.recoverRunState(root), /run_id/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R6: clear-halt resumes blocked work item', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_clr' });
    genesis.createWorkItem(root, { work_item_id: 'wi_clr', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_clr');
    initRun(root, { mode: 'interactive', authorizedByStateCli: true, workItemId: 'wi_clr' });
    haltRun(root, 'explore', 'test halt');
    genesis.clearWorkItemHalt(root, 'wi_clr');
    const wi = genesis.readWorkItem(root, 'wi_clr');
    assert.strictEqual(wi.halted, false);
    assert.strictEqual(wi.status, 'active');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R8: greenfield to initial_development on first story start', () => {
  const root = mkdtemp();
  try {
    const id = setupStoryProject(root);
    saveApprovedBacklog(root, { stories: [{ work_item_id: id, priority: 1 }] });
    genesis.recordStoryStartApproval(root, id, { confirm: 'human' });
    genesis.startStoryDevelopment(root, id, { initRun: () => ({ steps: [] }) });
    assert.strictEqual(genesis.readProject(root).lifecycle, 'initial_development');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R8: baseline evidence content validated', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_base' });
    const bad = path.join(root, 'docs', 'bad_baseline.md');
    fs.mkdirSync(path.dirname(bad), { recursive: true });
    fs.writeFileSync(bad, 'short', 'utf-8');
    assert.throws(
      () => genesis.recordOperationalBaseline(root, { evidence_path: 'docs/bad_baseline.md' }),
      /evidence/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R8: status suggests approve_and_start_story when eligible', () => {
  const root = mkdtemp();
  try {
    const id = setupStoryProject(root);
    saveApprovedBacklog(root, { stories: [{ work_item_id: id, priority: 1 }] });
    const status = genesis.buildProjectStatus(root);
    assert.strictEqual(status.suggested_next, 'approve_and_start_story');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});