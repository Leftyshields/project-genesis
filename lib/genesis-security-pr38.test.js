'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const { spawnSync } = require('child_process');

const genesis = require('./genesis-state.js');
const projectMode = require('./genesis-project-mode.js');
const { saveApprovedBacklog } = require('../tests/fixtures/approved-backlog.js');
const { writeRawApprovalFile } = require('../tests/fixtures/raw-approval.js');

const stateCli = path.join(__dirname, '..', 'scripts', 'genesis-state.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-sec38-'));
}

function listStoreSnapshot(root) {
  const out = [];
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else out.push(path.relative(root, full));
    }
  };
  walk(path.join(root, '.genesis'));
  return out.sort();
}

test('SEC38-2: first start-story mode must match approve-start mode', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_a', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_a', priority: 1 }] });
    genesis.recordStoryStartApproval(root, 'wi_a', { confirm: 'human', mode: 'interactive' });
    assert.throws(
      () => genesis.startStoryDevelopment(root, 'wi_a', { mode: 'autonomous', initRun: () => ({}) }),
      /start approval used interactive mode/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SEC38-3: CLI planning apply on fresh project with new epics phases and stories', () => {
  const root = mkdtemp();
  try {
    const run = (args) =>
      spawnSync(process.execPath, [stateCli, ...args], { cwd: root, encoding: 'utf-8' });
    assert.strictEqual(run(['init-project', '--project-id', 'app_cli']).status, 0);
    const spec = {
      epics: [{ epic_id: 'ep_one', title: 'One' }],
      phases: [{ phase_id: 'ph_one', title: 'P1', epic_id: 'ep_one' }],
      stories: [
        {
          work_item_id: 'wi_cli',
          epic_id: 'ep_one',
          phase_id: 'ph_one',
          priority: 1,
          capture_issue_id: 'EPH-CLI',
        },
      ],
    };
    fs.writeFileSync(path.join(root, 'plan.json'), JSON.stringify(spec), 'utf-8');
    assert.strictEqual(run(['planning', 'apply', '--file', 'plan.json']).status, 0);
    assert.strictEqual(run(['backlog', 'approve', '--confirm', 'human']).status, 0);
    assert.strictEqual(
      run(['approve-start', 'wi_cli', '--confirm', 'human', '--mode', 'interactive']).status,
      0
    );
    assert.strictEqual(run(['start-story', 'wi_cli', '--mode', 'interactive']).status, 0);
    assert.strictEqual(genesis.readWorkItem(root, 'wi_cli').workflow_position, 'capture');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SEC38-4: requirement add with missing dependency writes nothing', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_ok', work_item_type: 'story' });
    genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_ok', priority: 1 }] });
    const before = listStoreSnapshot(root);
    assert.throws(
      () =>
        projectMode.addRequirementAfterLaunch(root, {
          text: 'Broken dep',
          stories: [{ work_item_id: 'wi_new', depends_on: ['wi_missing'] }],
        }),
      /Missing dependency/
    );
    assert.deepStrictEqual(listStoreSnapshot(root), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SEC38-4b: requirement add rejects numeric acceptance_criteria without writes', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_ok', work_item_type: 'story' });
    genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_ok', priority: 1 }] });
    const before = listStoreSnapshot(root);
    assert.throws(
      () =>
        projectMode.addRequirementAfterLaunch(root, {
          text: 'Bad criteria type',
          stories: [{ work_item_id: 'wi_new', acceptance_criteria: [1] }],
        }),
      /acceptance_criteria must be an array of strings/
    );
    assert.deepStrictEqual(listStoreSnapshot(root), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SEC38-5: replace keeps a halted story on the backlog', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_hal', work_item_type: 'story' });
    genesis.createWorkItem(root, { work_item_id: 'wi_draft', work_item_type: 'story' });
    saveApprovedBacklog(root, {
      stories: [
        { work_item_id: 'wi_hal', priority: 1 },
        { work_item_id: 'wi_draft', priority: 2 },
      ],
    });
    genesis.updateWorkItem(root, 'wi_hal', (doc) => ({
      ...doc,
      status: 'blocked',
      halted: true,
      halt_step: 'capture',
      workflow_position: 'explore',
      revision: doc.revision + 1,
    }));
    projectMode.applyPlanningSpec(root, {
      stories: [{ work_item_id: 'wi_draft', priority: 1 }],
      backlog_mode: 'replace',
    });
    const ids = genesis.readBacklog(root).stories.map((s) => s.work_item_id).sort();
    assert.deepStrictEqual(ids, ['wi_draft', 'wi_hal']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SEC38-6a: planning apply accepts epic added in the same spec', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    assert.doesNotThrow(() =>
      projectMode.applyPlanningSpec(root, {
        epics: [{ epic_id: 'ep_new', title: 'New' }],
        stories: [{ work_item_id: 'wi_e', epic_id: 'ep_new', priority: 1 }],
      })
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SEC38-6b: planning apply rejects duplicate capture issue ids in one spec', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    assert.throws(
      () =>
        projectMode.applyPlanningSpec(root, {
          stories: [
            { work_item_id: 'wi_x', capture_issue_id: 'EPH-DUP', priority: 1 },
            { work_item_id: 'wi_y', capture_issue_id: 'EPH-DUP', priority: 2 },
          ],
        }),
      /share capture issue id/
    );
    assert.strictEqual(genesis.readWorkItem(root, 'wi_y'), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SEC38-6c: requirement add with stories and no backlog is refused', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    assert.throws(
      () =>
        projectMode.addRequirementAfterLaunch(root, {
          text: 'Need API',
          stories: [{ work_item_id: 'wi_orphan' }],
        }),
      /backlog before adding stories/
    );
    assert.strictEqual(genesis.readWorkItem(root, 'wi_orphan'), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SEC38-7: legacy backlog approval without hash is not approved', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_l', work_item_type: 'story' });
    genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_l', priority: 1 }] });
    writeRawApprovalFile(root, {
      schema_version: genesis.APPROVAL_SCHEMA_VERSION,
      approval_id: 'appr_legacy_backlog',
      approval_type: 'backlog',
      backlog_revision_at_approval: 1,
      recorded_at: new Date().toISOString(),
      approver_kind: 'human',
      authenticated: false,
    });
    const status = projectMode.getBacklogApprovalStatus(root);
    assert.strictEqual(status.approved, false);
    assert.strictEqual(status.reason, 'legacy_approval');
    const eligible = genesis.listEligibleStories(root);
    assert.strictEqual(eligible.eligible.length, 0);
    assert.match(eligible.message, /backlog approve --confirm human/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SEC38-8a: resume rejects story start approval missing binding hash', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_r', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_r', priority: 1 }] });
    genesis.recordStoryStartApproval(root, 'wi_r', { confirm: 'human' });
    genesis.startStoryDevelopment(root, 'wi_r', { mode: 'interactive', initRun: () => ({ run_id: 'r1' }) });
    writeRawApprovalFile(root, {
      schema_version: genesis.APPROVAL_SCHEMA_VERSION,
      approval_id: 'appr_nobind_resume',
      approval_type: 'story_start',
      work_item_id: 'wi_r',
      recorded_at: new Date().toISOString(),
      approver_kind: 'human',
      authenticated: false,
    });
    assert.throws(
      () =>
        genesis.startStoryDevelopment(root, 'wi_r', {
          mode: 'interactive',
          initRun: () => ({ run_id: 'r1' }),
        }),
      /start approval is incomplete/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SEC38-8b: grandfathered migration story needs approve-start before resume', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({
        run_id: 'gf',
        mode: 'interactive',
        steps: [{ name: 'capture', completed_at: '2026-01-01T00:00:00.000Z', artifacts: [] }],
      }),
      'utf-8'
    );
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_gf' });
    genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_gf', priority: 1 }] });
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    assert.throws(
      () =>
        genesis.startStoryDevelopment(root, 'wi_gf', {
          mode: 'interactive',
          initRun: () => ({ run_id: 'gf' }),
        }),
      /approve-start/
    );
    genesis.recordStoryStartApproval(root, 'wi_gf', { confirm: 'human', mode: 'interactive' });
    assert.doesNotThrow(() =>
      genesis.startStoryDevelopment(root, 'wi_gf', {
        mode: 'interactive',
        initRun: () => ({ run_id: 'gf' }),
      })
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SEC38-8c: grandfathered story stops when backlog scope changes without approval', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({
        run_id: 'gc',
        mode: 'interactive',
        steps: [{ name: 'capture', completed_at: '2026-01-01T00:00:00.000Z', artifacts: [] }],
      }),
      'utf-8'
    );
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_gc' });
    saveApprovedBacklog(root, {
      stories: [{ work_item_id: 'wi_gc', priority: 1, acceptance_criteria: ['A'] }],
    });
    genesis.recordStoryStartApproval(root, 'wi_gc', { confirm: 'human', mode: 'interactive' });
    genesis.saveBacklog(root, {
      stories: [{ work_item_id: 'wi_gc', priority: 1, acceptance_criteria: ['B'] }],
    });
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    assert.throws(
      () =>
        genesis.startStoryDevelopment(root, 'wi_gc', {
          mode: 'interactive',
          initRun: () => ({ run_id: 'gc' }),
        }),
      /backlog revision changed|scope changed/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('SEC38-9: governed approval exports are not exposed on genesis-state', () => {
  assert.strictEqual(genesis.writeNewApproval, undefined);
  assert.strictEqual(genesis.persistApproval, undefined);
  assert.strictEqual(genesis.saveGovernedApprovalRecord, undefined);
});

test('SEC38-10: unknown backlog story field is rejected on planning apply', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_u', work_item_type: 'story' });
    assert.throws(
      () =>
        projectMode.applyPlanningSpec(root, {
          stories: [{ work_item_id: 'wi_u', priority: 1, extra_field: 'x' }],
        }),
      /Unknown story field: extra_field/
    );
    assert.throws(
      () =>
        projectMode.applyPlanningSpec(root, {
          backlog_stories: [{ work_item_id: 'wi_u', priority: 1, epic_id: 'e1' }],
        }),
      /Unknown backlog story field: epic_id/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
function storeBytes(root) {
  const out = {};
  const walk = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const name of fs.readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) walk(full);
      else out[path.relative(root, full)] = fs.readFileSync(full, 'utf-8');
    }
  };
  walk(path.join(root, '.genesis'));
  return out;
}

test('GPT38-1: capture ids differing only in case are refused before any write', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_old', work_item_type: 'story', capture_issue_id: 'DUP-1' });
    const before = storeBytes(root);
    assert.throws(
      () =>
        projectMode.applyPlanningSpec(root, {
          epics: [{ epic_id: 'epic_new', title: 'New' }],
          stories: [{ work_item_id: 'wi_new', epic_id: 'epic_new', capture_issue_id: 'dup-1', priority: 1 }],
        }),
      /share capture issue id/
    );
    assert.deepStrictEqual(storeBytes(root), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('GPT38-2: planning apply cannot change a completed story\'s acceptance criteria', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_done', work_item_type: 'story' });
    saveApprovedBacklog(root, {
      stories: [{ work_item_id: 'wi_done', priority: 1, acceptance_criteria: ['User can sign in'] }],
    });
    genesis.updateWorkItem(root, 'wi_done', (doc) => ({
      ...doc,
      status: 'completed',
      workflow_position: 'none',
      delivery_outcome: 'succeeded',
      revision: doc.revision + 1,
    }));
    const before = storeBytes(root);
    for (const spec of [
      { stories: [{ work_item_id: 'wi_done', priority: 1, acceptance_criteria: ['Something else'] }] },
      { backlog_stories: [{ work_item_id: 'wi_done', priority: 1, acceptance_criteria: [] }] },
    ]) {
      assert.throws(() => projectMode.applyPlanningSpec(root, spec), /is complete and can't be changed/);
      assert.deepStrictEqual(storeBytes(root), before);
    }
    // Leaving criteria out keeps them.
    projectMode.applyPlanningSpec(root, { stories: [{ work_item_id: 'wi_done', priority: 1 }] });
    const row = genesis.readBacklog(root).stories.find((s) => s.work_item_id === 'wi_done');
    assert.deepStrictEqual(row.acceptance_criteria, ['User can sign in']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('GPT38-3: a backlog saved without lineage is approved by the documented recovery command', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_a', work_item_type: 'story' });
    genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_a', priority: 1 }] });
    const file = path.join(root, '.genesis', 'project', 'backlog.json');
    const legacy = JSON.parse(fs.readFileSync(file, 'utf-8'));
    delete legacy.backlog_lineage;
    fs.writeFileSync(file, JSON.stringify(legacy, null, 2) + '\n');
    assert.strictEqual(projectMode.getBacklogApprovalStatus(root).approved, false);

    const r = spawnSync(process.execPath, [stateCli, 'backlog', 'approve', '--confirm', 'human'], {
      cwd: root,
      encoding: 'utf-8',
    });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(projectMode.getBacklogApprovalStatus(root).approved, true);
    assert.deepStrictEqual(
      genesis.listEligibleStories(root).eligible.map((s) => s.work_item_id || s),
      ['wi_a']
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
