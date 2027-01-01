'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');

const genesis = require('./genesis-state.js');
const projectMode = require('./genesis-project-mode.js');
const { saveApprovedBacklog } = require('../tests/fixtures/approved-backlog.js');
const { initRun } = require('../scripts/genesis-run.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-pr38-'));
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
      status: 'active',
      workflow_position: 'capture',
    });
    genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_legacy', priority: 1 }] });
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