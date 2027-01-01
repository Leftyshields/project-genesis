'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');

const genesis = require('./genesis-state.js');
const projectMode = require('./genesis-project-mode.js');
const { spawnSync } = require('child_process');

const { saveApprovedBacklog } = require('../tests/fixtures/approved-backlog.js');
const { initRun } = require('../scripts/genesis-run.js');

const stateCli = path.join(__dirname, '..', 'scripts', 'genesis-state.js');
const { STEP_ORDER } = genesis;

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-pr38-'));
}

function wiSnapshot(wi) {
  return {
    status: wi.status,
    workflow_position: wi.workflow_position,
    steps_completed: (wi.steps_completed || []).map((s) => ({
      name: s.name,
      artifacts: (s.artifacts || []).slice(),
    })),
  };
}

function setupPausedStoryAtStep(stepIndex) {
  const root = mkdtemp();
  const workItemId = 'wi_pause';
  genesis.initProjectStore(root, { project_id: 'proj_pause' });
  genesis.createWorkItem(root, { work_item_id: workItemId, work_item_type: 'story' });
  saveApprovedBacklog(root, { stories: [{ work_item_id: workItemId, priority: 1 }] });
  genesis.recordStoryStartApproval(root, workItemId, { confirm: 'human', mode: 'interactive' });
  genesis.startStoryDevelopment(root, workItemId, {
    mode: 'interactive',
    initRun: () => ({ run_id: 'run_pause' }),
  });
  const position = STEP_ORDER[stepIndex];
  const stepsCompleted = STEP_ORDER.slice(0, stepIndex).map((name) => ({
    name,
    completed_at: '2026-01-01T00:00:00.000Z',
    artifacts: [],
  }));
  genesis.updateWorkItem(root, workItemId, (doc) => ({
    ...doc,
    status: 'active',
    workflow_position: position,
    steps_completed: stepsCompleted,
    execution_mode: 'interactive',
    revision: doc.revision + 1,
  }));
  genesis.writeProject(root, {
    ...genesis.readProject(root),
    active_work_item_id: workItemId,
    workflow_governance_engaged: true,
  });
  const expected = wiSnapshot(genesis.readWorkItem(root, workItemId));
  return { root, workItemId, expected };
}

function resumeStory(root, workItemId, mode) {
  return genesis.startStoryDevelopment(root, workItemId, {
    mode,
    initRun: () => ({ run_id: 'run_pause', preserved: true }),
  });
}

function listStoreSnapshot(root) {
  const out = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else out.push(`${path.relative(root, full)}:${fs.readFileSync(full, 'utf-8')}`);
    }
  };
  walk(path.join(root, '.genesis'));
  return out;
}

test('PR38: invalid planning apply leaves store byte-identical and backlog approval intact', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_plan' });
    genesis.createWorkItem(root, { work_item_id: 'wi_ok', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_ok', priority: 1 }] });
    assert.ok(projectMode.getBacklogApprovalStatus(root).approved);
    const before = listStoreSnapshot(root);
    assert.throws(
      () =>
        projectMode.applyPlanningSpec(root, {
          stories: [{ work_item_id: 'wi_ok', depends_on: ['wi_missing'] }],
        }),
      /Missing dependency/
    );
    assert.deepStrictEqual(listStoreSnapshot(root), before);
    assert.ok(projectMode.getBacklogApprovalStatus(root).approved);
    assert.deepStrictEqual(genesis.readWorkItem(root, 'wi_ok').depends_on, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38: planning apply merge does not drop an existing backlog story', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_merge' });
    genesis.createWorkItem(root, { work_item_id: 'wi_a', work_item_type: 'story' });
    genesis.createWorkItem(root, { work_item_id: 'wi_b', work_item_type: 'story' });
    genesis.saveBacklog(root, {
      stories: [
        { work_item_id: 'wi_a', priority: 1 },
        { work_item_id: 'wi_b', priority: 2 },
      ],
    });
    projectMode.applyPlanningSpec(root, {
      stories: [{ work_item_id: 'wi_a', priority: 1, acceptance_criteria: ['Done'] }],
    });
    const ids = genesis.readBacklog(root).stories.map((s) => s.work_item_id);
    assert.deepStrictEqual(ids.sort(), ['wi_a', 'wi_b']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38: empty depends_on on reapply clears previous dependencies', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_dep' });
    genesis.createWorkItem(root, {
      work_item_id: 'wi_a',
      work_item_type: 'story',
      depends_on: ['wi_b'],
    });
    genesis.createWorkItem(root, { work_item_id: 'wi_b', work_item_type: 'story' });
    projectMode.applyPlanningSpec(root, {
      stories: [{ work_item_id: 'wi_a', depends_on: [] }],
      backlog_stories: [
        { work_item_id: 'wi_a', priority: 1 },
        { work_item_id: 'wi_b', priority: 2 },
      ],
    });
    assert.deepStrictEqual(genesis.readWorkItem(root, 'wi_a').depends_on, []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38: start-story during execute_plan cannot bypass mode checkpoint', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_mode' });
    genesis.createWorkItem(root, { work_item_id: 'wi_run', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_run', priority: 1 }] });
    genesis.recordStoryStartApproval(root, 'wi_run', { confirm: 'human' });
    genesis.startStoryDevelopment(root, 'wi_run', { mode: 'interactive', initRun: () => ({ run_id: 'r1' }) });
    genesis.updateWorkItem(root, 'wi_run', (doc) => ({
      ...doc,
      workflow_position: 'execute_plan',
      status: 'active',
      revision: doc.revision + 1,
    }));
    assert.throws(
      () => genesis.startStoryDevelopment(root, 'wi_run', { mode: 'autonomous', initRun: () => ({}) }),
      /execute_plan/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38: resume after mode switch at Capture without new approve-start', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_resume' });
    genesis.createWorkItem(root, { work_item_id: 'wi_cap', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_cap', priority: 1 }] });
    genesis.recordStoryStartApproval(root, 'wi_cap', { confirm: 'human', mode: 'interactive' });
    genesis.startStoryDevelopment(root, 'wi_cap', { mode: 'interactive', initRun: () => ({ run_id: 'r1' }) });
    projectMode.switchWorkItemExecutionMode(root, 'wi_cap', { mode: 'autonomous' });
    assert.doesNotThrow(() =>
      genesis.startStoryDevelopment(root, 'wi_cap', {
        mode: 'autonomous',
        initRun: () => ({ run_id: 'r1', preserve: true }),
      })
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38: backlog scope change invalidates story start approval', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_scope' });
    genesis.createWorkItem(root, { work_item_id: 'wi_s', work_item_type: 'story' });
    saveApprovedBacklog(root, {
      stories: [{ work_item_id: 'wi_s', priority: 1, acceptance_criteria: ['A'] }],
    });
    genesis.recordStoryStartApproval(root, 'wi_s', { confirm: 'human' });
    genesis.saveBacklog(root, {
      stories: [{ work_item_id: 'wi_s', priority: 1, acceptance_criteria: ['B'] }],
    });
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    assert.throws(
      () => genesis.assertMayStartStoryDevelopment(root, 'wi_s'),
      /scope changed|approve-start/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38: deleted backlog recreated cannot revive old backlog approval hash', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_revive' });
    genesis.createWorkItem(root, { work_item_id: 'wi_r', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_r', priority: 1 }] });
    const appr = projectMode.getLatestBacklogApproval(root);
    fs.rmSync(path.join(root, '.genesis/project/backlog.json'));
    genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_r', priority: 1 }] });
    assert.strictEqual(genesis.readBacklog(root).revision, 1);
    const status = projectMode.getBacklogApprovalStatus(root);
    assert.strictEqual(status.approved, false);
    assert.ok(appr.backlog_content_hash);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38: enter reports backlog_complete and suggests requirement add', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_day2' });
    genesis.createWorkItem(root, { work_item_id: 'wi_done', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_done', priority: 1 }] });
    genesis.updateWorkItem(root, 'wi_done', (doc) => ({
      ...doc,
      status: 'completed',
      workflow_position: 'none',
      delivery_outcome: 'succeeded',
      revision: doc.revision + 1,
    }));
    const entry = projectMode.discoverGenesisEntry(root);
    assert.strictEqual(entry.situation, 'backlog_complete');
    assert.ok(entry.suggested_commands.some((c) => c.includes('requirement add')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38: requirement add idempotent retry does not duplicate requirement text', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_idem' });
    const payload = { text: 'Add billing export' };
    projectMode.addRequirementAfterLaunch(root, payload);
    const afterFirst = fs.readFileSync(
      path.join(root, '.genesis/project/definition/requirements.md'),
      'utf-8'
    );
    projectMode.addRequirementAfterLaunch(root, payload);
    const afterSecond = fs.readFileSync(
      path.join(root, '.genesis/project/definition/requirements.md'),
      'utf-8'
    );
    assert.strictEqual(afterSecond, afterFirst);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38: requirement add preserves completed story history and approvals', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_hist' });
    genesis.createWorkItem(root, { work_item_id: 'wi_old', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_old', priority: 1 }] });
    genesis.recordStoryStartApproval(root, 'wi_old', { confirm: 'human' });
    genesis.updateWorkItem(root, 'wi_old', (doc) => ({
      ...doc,
      status: 'completed',
      workflow_position: 'none',
      delivery_outcome: 'succeeded',
      steps_completed: [{ name: 'capture', completed_at: 't', artifacts: [] }],
      revision: doc.revision + 1,
    }));
    const beforeWi = JSON.stringify(genesis.readWorkItem(root, 'wi_old'));
    const apprCount = fs.readdirSync(path.join(root, '.genesis/project/approvals')).length;
    projectMode.addRequirementAfterLaunch(root, {
      text: 'New feature',
      stories: [{ work_item_id: 'wi_new', priority: 2 }],
    });
    assert.strictEqual(JSON.stringify(genesis.readWorkItem(root, 'wi_old')), beforeWi);
    assert.strictEqual(fs.readdirSync(path.join(root, '.genesis/project/approvals')).length, apprCount);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38: upgrade path backlog approve then resume in-flight story without re-approval', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_upgrade' });
    genesis.createWorkItem(root, {
      work_item_id: 'wi_legacy',
      work_item_type: 'story',
      status: 'draft',
      workflow_position: 'none',
    });
    genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_legacy', priority: 1 }] });
    genesis.updateWorkItem(root, 'wi_legacy', (doc) => ({
      ...doc,
      status: 'active',
      workflow_position: 'capture',
      story_start_approval_grandfathered: true,
      grandfather_start_binding_hash: genesis.hashStoryStartApprovalBinding(root, {
        work_item_id: 'wi_legacy',
        work_item_type: 'story',
        depends_on: [],
      }),
      revision: doc.revision + 1,
    }));
    genesis.writeProject(root, {
      ...genesis.readProject(root),
      active_work_item_id: 'wi_legacy',
      workflow_governance_engaged: true,
    });
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    assert.doesNotThrow(() =>
      genesis.startStoryDevelopment(root, 'wi_legacy', {
        mode: 'interactive',
        initRun: () => ({ run_id: 'legacy' }),
      })
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38: planning apply blocked during unfinished migration', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_mig' });
    genesis.writeMigrationState(root, { status: 'in_progress', revision: 0 });
    assert.throws(
      () =>
        projectMode.applyPlanningSpec(root, {
          stories: [{ work_item_id: 'wi_x' }],
          backlog_stories: [{ work_item_id: 'wi_x', priority: 1 }],
        }),
      /migration/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38: definition set rejected without init-project', () => {
  const root = mkdtemp();
  try {
    assert.throws(
      () => projectMode.setDefinitionArtifact(root, { artifact: 'vision', text: 'x' }),
      /init-project/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

for (let stepIndex = 0; stepIndex < STEP_ORDER.length; stepIndex += 1) {
  const position = STEP_ORDER[stepIndex];
  if (position === 'execute_plan') continue;

  test(`PR38: disconnect resume at ${position} preserves state (interactive and autonomous)`, () => {
    const { root, workItemId, expected } = setupPausedStoryAtStep(stepIndex);
    try {
      for (const mode of ['interactive', 'autonomous']) {
        resumeStory(root, workItemId, mode);
        const after = wiSnapshot(genesis.readWorkItem(root, workItemId));
        assert.deepStrictEqual(after, expected);
        assert.strictEqual(genesis.readWorkItem(root, workItemId).execution_mode, mode);
      }
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
}

test('PR38: disconnect resume during execute_plan allows same mode only', () => {
  const executeIndex = STEP_ORDER.indexOf('execute_plan');
  const { root, workItemId, expected } = setupPausedStoryAtStep(executeIndex);
  try {
    resumeStory(root, workItemId, 'interactive');
    assert.deepStrictEqual(wiSnapshot(genesis.readWorkItem(root, workItemId)), expected);
    assert.throws(() => resumeStory(root, workItemId, 'autonomous'), /execute_plan/);
    assert.throws(
      () => projectMode.switchWorkItemExecutionMode(root, workItemId, { mode: 'autonomous' }),
      /execute_plan/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38: mode change refused while QA run is in progress', () => {
  const qaIndex = STEP_ORDER.indexOf('qa');
  const { root, workItemId } = setupPausedStoryAtStep(qaIndex);
  try {
    genesis.reserveGovernedQaExecution(root, workItemId);
    const checkpoint = projectMode.assessExecutionModeCheckpoint(root, workItemId);
    assert.strictEqual(checkpoint.safe, false);
    assert.throws(() => resumeStory(root, workItemId, 'autonomous'), /QA test run is in progress/);
    assert.throws(
      () => projectMode.switchWorkItemExecutionMode(root, workItemId, { mode: 'autonomous' }),
      /QA test run is in progress/
    );
    resumeStory(root, workItemId, 'interactive');
    assert.deepStrictEqual(genesis.readWorkItem(root, workItemId).workflow_position, 'qa');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38: planning apply replace drops a not-started backlog story', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_rep' });
    genesis.createWorkItem(root, { work_item_id: 'wi_keep', work_item_type: 'story' });
    genesis.createWorkItem(root, { work_item_id: 'wi_drop', work_item_type: 'story', status: 'draft' });
    saveApprovedBacklog(root, {
      stories: [
        { work_item_id: 'wi_keep', priority: 1 },
        { work_item_id: 'wi_drop', priority: 2 },
      ],
    });
    projectMode.applyPlanningSpec(root, {
      stories: [{ work_item_id: 'wi_keep', priority: 1 }],
      backlog_mode: 'replace',
    });
    const ids = genesis.readBacklog(root).stories.map((s) => s.work_item_id);
    assert.deepStrictEqual(ids, ['wi_keep']);
    assert.strictEqual(projectMode.getBacklogApprovalStatus(root).approved, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38: planning apply replace keeps completed and started stories on the backlog', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_replock' });
    genesis.createWorkItem(root, { work_item_id: 'wi_active', work_item_type: 'story' });
    genesis.createWorkItem(root, { work_item_id: 'wi_done', work_item_type: 'story' });
    genesis.createWorkItem(root, { work_item_id: 'wi_draft', work_item_type: 'story' });
    saveApprovedBacklog(root, {
      stories: [
        { work_item_id: 'wi_active', priority: 1 },
        { work_item_id: 'wi_done', priority: 2 },
        { work_item_id: 'wi_draft', priority: 3 },
      ],
    });
    genesis.updateWorkItem(root, 'wi_active', (doc) => ({
      ...doc,
      status: 'active',
      workflow_position: 'capture',
      revision: doc.revision + 1,
    }));
    genesis.updateWorkItem(root, 'wi_done', (doc) => ({
      ...doc,
      status: 'completed',
      workflow_position: 'none',
      delivery_outcome: 'succeeded',
      revision: doc.revision + 1,
    }));
    projectMode.applyPlanningSpec(root, {
      stories: [{ work_item_id: 'wi_active', priority: 1 }],
      backlog_mode: 'replace',
    });
    const ids = genesis.readBacklog(root).stories.map((s) => s.work_item_id).sort();
    assert.deepStrictEqual(ids, ['wi_active', 'wi_done']);
    assert.strictEqual(projectMode.getBacklogApprovalStatus(root).approved, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38: CLI planning apply --replace matches backlog_mode replace', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_cli' });
    genesis.createWorkItem(root, { work_item_id: 'wi_a', work_item_type: 'story' });
    genesis.createWorkItem(root, { work_item_id: 'wi_b', work_item_type: 'story' });
    genesis.saveBacklog(root, {
      stories: [
        { work_item_id: 'wi_a', priority: 1 },
        { work_item_id: 'wi_b', priority: 2 },
      ],
    });
    const specPath = path.join(root, 'spec.json');
    fs.writeFileSync(
      specPath,
      JSON.stringify({ stories: [{ work_item_id: 'wi_a', priority: 1 }] }),
      'utf-8'
    );
    const rel = path.relative(root, specPath);
    const r = spawnSync(process.execPath, [stateCli, 'planning', 'apply', '--file', rel, '--replace'], {
      cwd: root,
      encoding: 'utf-8',
    });
    assert.strictEqual(r.status, 0, r.stderr || r.stdout);
    const ids = genesis.readBacklog(root).stories.map((s) => s.work_item_id);
    assert.deepStrictEqual(ids, ['wi_a']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});