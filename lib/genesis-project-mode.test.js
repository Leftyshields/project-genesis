'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');

const genesis = require('./genesis-test-only-api.js');
const projectMode = require('./genesis-project-mode.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-pmode-'));
}

function seedStoryBacklog(root) {
  genesis.initProjectStore(root, { project_id: 'proj_pmode' });
  genesis.createWorkItem(root, { work_item_id: 'wi_one', work_item_type: 'story' });
  genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_one', priority: 1 }] });
}

test('enter discovers new project and resume paths', () => {
  const root = mkdtemp();
  try {
    const fresh = projectMode.discoverGenesisEntry(root);
    assert.strictEqual(fresh.situation, 'new_project');

    seedStoryBacklog(root);
    const needs = projectMode.discoverGenesisEntry(root);
    assert.strictEqual(needs.situation, 'backlog_needs_approval');

    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    const ready = projectMode.discoverGenesisEntry(root);
    assert.strictEqual(ready.situation, 'backlog_ready');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('backlog change invalidates approval', () => {
  const root = mkdtemp();
  try {
    seedStoryBacklog(root);
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    assert.ok(projectMode.getBacklogApprovalStatus(root).approved);
    genesis.createWorkItem(root, { work_item_id: 'wi_two', work_item_type: 'story' });
    genesis.saveBacklog(root, {
      stories: [
        { work_item_id: 'wi_one', priority: 1 },
        { work_item_id: 'wi_two', priority: 2 },
      ],
    });
    const stale = projectMode.getBacklogApprovalStatus(root);
    assert.strictEqual(stale.approved, false);
    assert.ok(stale.reason === 'stale_approval' || stale.reason === 'content_mismatch');
    assert.strictEqual(genesis.listEligibleStories(root).eligible.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('agent self-approval rejected for backlog and story start', () => {
  const root = mkdtemp();
  try {
    seedStoryBacklog(root);
    assert.throws(
      () => projectMode.recordBacklogApproval(root, { confirm: 'agent' }),
      /--confirm human/
    );
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    assert.throws(
      () => genesis.recordStoryStartApproval(root, 'wi_one', { confirm: 'agent' }),
      /--confirm human/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('mode switch refused during execute_plan', () => {
  const root = mkdtemp();
  try {
    seedStoryBacklog(root);
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    genesis.updateWorkItem(root, 'wi_one', (doc) => ({
      ...doc,
      workflow_position: 'execute_plan',
      status: 'active',
      revision: doc.revision + 1,
    }));
    const checkpoint = projectMode.assessExecutionModeCheckpoint(root, 'wi_one');
    assert.strictEqual(checkpoint.safe, false);
    assert.throws(
      () => projectMode.switchWorkItemExecutionMode(root, 'wi_one', { mode: 'autonomous' }),
      /execute_plan/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('add requirement creates backlog revision without touching completed story', () => {
  const root = mkdtemp();
  try {
    seedStoryBacklog(root);
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    genesis.updateWorkItem(root, 'wi_one', (doc) => ({
      ...doc,
      status: 'completed',
      workflow_position: 'none',
      delivery_outcome: 'succeeded',
      revision: doc.revision + 1,
    }));
    const beforeRev = genesis.readWorkItem(root, 'wi_one').revision;
    const result = projectMode.addRequirementAfterLaunch(root, {
      text: 'Users need export.',
      stories: [{ work_item_id: 'wi_export', priority: 2 }],
    });
    assert.strictEqual(genesis.readWorkItem(root, 'wi_one').revision, beforeRev);
    assert.ok(result.backlog.revision >= 2);
    assert.strictEqual(projectMode.getBacklogApprovalStatus(root).approved, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('planning apply rejects secret-like acceptance criteria before any write', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_secret_story' });
    const epicsPath = path.join(root, '.genesis/project/planning/epics.json');
    const wiNewPath = path.join(root, '.genesis/project/work_items/wi_new.json');
    assert.throws(
      () =>
        projectMode.applyPlanningSpec(root, {
          epics: [{ epic_id: 'epic_1', title: 'One' }],
          stories: [
            {
              work_item_id: 'wi_new',
              epic_id: 'epic_1',
              priority: 1,
              acceptance_criteria: ['token ghp_12345678901234567890123456789012345678'],
            },
          ],
        }),
      /secret-like material/
    );
    assert.ok(!fs.existsSync(epicsPath));
    assert.ok(!fs.existsSync(wiNewPath));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('requirement add keeps existing story acceptance criteria when omitted', () => {
  const root = mkdtemp();
  try {
    seedStoryBacklog(root);
    genesis.saveBacklog(root, {
      stories: [{ work_item_id: 'wi_one', priority: 1, acceptance_criteria: ['Keep me'] }],
    });
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    projectMode.addRequirementAfterLaunch(root, {
      text: 'Small follow-up scope',
      stories: [{ work_item_id: 'wi_one', priority: 1 }],
    });
    const row = genesis.readBacklog(root).stories.find((s) => s.work_item_id === 'wi_one');
    assert.deepStrictEqual(row.acceptance_criteria, ['Keep me']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('planning apply rejects dangling depends_on', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_dep' });
    assert.throws(
      () =>
        projectMode.applyPlanningSpec(root, {
          stories: [{ work_item_id: 'wi_a', depends_on: ['wi_missing'], priority: 1 }],
        }),
      /Missing dependency/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('definition artifacts stay under .genesis/project', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_def' });
    projectMode.setDefinitionArtifact(root, { artifact: 'vision', text: 'Our vision' });
    const rel = '.genesis/project/definition/vision.md';
    assert.ok(fs.existsSync(path.join(root, rel)));
    assert.throws(
      () => genesis.resolveConfinedPath(root, '../etc/passwd'),
      /escape/
    );
    assert.throws(
      () => projectMode.setDefinitionArtifact(root, { artifact: 'vision', file: '../../../etc/passwd' }),
      /escape|does not exist/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
function listStoreFiles(root) {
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

test('approvals without --confirm human are refused and write nothing', () => {
  const root = mkdtemp();
  try {
    seedStoryBacklog(root);
    const before = listStoreFiles(root);
    assert.throws(() => projectMode.recordBacklogApproval(root, {}), /--confirm human/);
    assert.throws(() => projectMode.recordBacklogApproval(root, { confirm: 'yes' }), /--confirm human/);
    assert.throws(() => genesis.recordStoryStartApproval(root, 'wi_one', {}), /--confirm human/);
    assert.deepStrictEqual(listStoreFiles(root), before);
    assert.strictEqual(projectMode.getBacklogApprovalStatus(root).approved, false);

    const cli = path.join(__dirname, '..', 'scripts', 'genesis-state.js');
    const { spawnSync } = require('child_process');
    for (const args of [['backlog', 'approve'], ['approve-start', 'wi_one']]) {
      const r = spawnSync(process.execPath, [cli, ...args], { cwd: root, encoding: 'utf-8' });
      assert.notStrictEqual(r.status, 0, `${args.join(' ')} should fail without --confirm human`);
    }
    assert.deepStrictEqual(listStoreFiles(root), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function markActiveItem(root, id, fields) {
  genesis.updateWorkItem(root, id, (doc) => ({ ...doc, ...fields, revision: doc.revision + 1 }));
  genesis.writeProject(root, { ...genesis.readProject(root), active_work_item_id: id });
}

test('mode switch is refused on a completed item and leaves it unchanged', () => {
  const root = mkdtemp();
  try {
    seedStoryBacklog(root);
    markActiveItem(root, 'wi_one', { status: 'completed', workflow_position: 'none', delivery_outcome: 'succeeded' });
    const before = genesis.readWorkItem(root, 'wi_one');
    assert.throws(
      () => projectMode.switchWorkItemExecutionMode(root, 'wi_one', { mode: 'autonomous' }),
      /complete/
    );
    assert.deepStrictEqual(genesis.readWorkItem(root, 'wi_one'), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('mode switch on the active blocked item keeps its status and step', () => {
  const root = mkdtemp();
  try {
    seedStoryBacklog(root);
    markActiveItem(root, 'wi_one', { status: 'blocked', workflow_position: 'none' });
    projectMode.switchWorkItemExecutionMode(root, 'wi_one', { mode: 'autonomous' });
    const after = genesis.readWorkItem(root, 'wi_one');
    assert.strictEqual(after.execution_mode, 'autonomous');
    assert.strictEqual(after.status, 'blocked');
    assert.strictEqual(after.workflow_position, 'none');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('requirement add writes nothing when a story is invalid', () => {
  const root = mkdtemp();
  try {
    seedStoryBacklog(root);
    markActiveItem(root, 'wi_one', { status: 'completed', workflow_position: 'none', delivery_outcome: 'succeeded' });
    const before = listStoreFiles(root);
    assert.throws(() =>
      projectMode.addRequirementAfterLaunch(root, { text: 'Change it.', stories: [{ work_item_id: 'wi_one' }] })
    );
    assert.throws(() =>
      projectMode.addRequirementAfterLaunch(root, { text: 'Bad id.', stories: [{ work_item_id: '../x' }] })
    );
    assert.deepStrictEqual(listStoreFiles(root), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
