'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const { spawnSync } = require('child_process');

const genesis = require('./genesis-test-only-api.js');
const projectMode = require('./genesis-project-mode.js');
const testHooks = require('./genesis-test-hooks.js');
const { saveApprovedBacklog } = require('../tests/fixtures/approved-backlog.js');

const stateCli = path.join(__dirname, '..', 'scripts', 'genesis-state.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-fu38-'));
}

function writeLegacyRun(root, payload) {
  fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
  fs.writeFileSync(
    path.join(root, '.ai', 'context', 'run_config.json'),
    JSON.stringify(payload),
    'utf-8'
  );
}

function runCli(root, args) {
  return spawnSync(process.execPath, [stateCli, ...args], { cwd: root, encoding: 'utf-8' });
}

function setupMigratedStory(root, workItemId = 'wi_up') {
  writeLegacyRun(root, {
    run_id: 'run-up',
    issue_id: 'EPH-UP',
    mode: 'interactive',
    steps: [
      {
        name: 'capture',
        completed_at: '2026-01-01T00:00:00.000Z',
        artifacts: [{ name: 'capture.md', path: '.ai/context/capture.md' }],
      },
    ],
  });
  fs.writeFileSync(path.join(root, '.ai', 'context', 'capture.md'), '# capture\n', 'utf-8');
  genesis.initProjectStore(root, { project_id: 'proj_up' });
  genesis.migrateLegacyRunConfig(root, { work_item_id: workItemId });
  genesis.saveBacklog(root, { stories: [{ work_item_id: workItemId, priority: 1 }] });
  projectMode.recordBacklogApproval(root, { confirm: 'human' });
}

test('PR38-FU1: migrated story refuses start-story until approve-start', () => {
  const root = mkdtemp();
  try {
    setupMigratedStory(root);
    assert.ok(genesis.readWorkItem(root, 'wi_up').story_start_approval_grandfathered);
    assert.throws(
      () =>
        genesis.startStoryDevelopment(root, 'wi_up', {
          mode: 'interactive',
          initRun: () => ({ run_id: 'run-up' }),
        }),
      /approve-start/
    );
    genesis.recordStoryStartApproval(root, 'wi_up', { confirm: 'human', mode: 'interactive' });
    const stepsBefore = genesis.readWorkItem(root, 'wi_up').steps_completed.length;
    genesis.startStoryDevelopment(root, 'wi_up', {
      mode: 'interactive',
      initRun: () => ({ run_id: 'run-up', preserved: true }),
    });
    assert.strictEqual(genesis.readWorkItem(root, 'wi_up').steps_completed.length, stepsBefore);
    assert.strictEqual(genesis.readWorkItem(root, 'wi_up').steps_completed[0].name, 'capture');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38-FU1b: backlog scope change after approve-start requires fresh approve-start', () => {
  const root = mkdtemp();
  try {
    setupMigratedStory(root, 'wi_gc2');
    genesis.recordStoryStartApproval(root, 'wi_gc2', { confirm: 'human', mode: 'interactive' });
    genesis.saveBacklog(root, {
      stories: [{ work_item_id: 'wi_gc2', priority: 1, acceptance_criteria: ['B'] }],
    });
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    assert.throws(
      () =>
        genesis.startStoryDevelopment(root, 'wi_gc2', {
          mode: 'interactive',
          initRun: () => ({ run_id: 'run-up' }),
        }),
      /scope changed/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38-FU1c: deleting or corrupting approval records never allows start', () => {
  const root = mkdtemp();
  try {
    setupMigratedStory(root, 'wi_appr');
    genesis.recordStoryStartApproval(root, 'wi_appr', { confirm: 'human', mode: 'interactive' });
    const apprDir = path.join(root, '.genesis/project/approvals');
    for (const f of fs.readdirSync(apprDir)) {
      if (f.endsWith('.json')) fs.unlinkSync(path.join(apprDir, f));
    }
    assert.throws(
      () =>
        genesis.startStoryDevelopment(root, 'wi_appr', {
          mode: 'interactive',
          initRun: () => ({ run_id: 'run-up' }),
        }),
      /backlog approve --confirm human/
    );
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    assert.throws(
      () =>
        genesis.startStoryDevelopment(root, 'wi_appr', {
          mode: 'interactive',
          initRun: () => ({ run_id: 'run-up' }),
        }),
      /approve-start/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38-FU2: writeJsonAtomic refuses approval paths case-insensitively', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    assert.strictEqual(genesis.saveGovernedApprovalRecord, undefined);
    const relApprovals = path.join(root, '.genesis/project/Approvals/appr_case.json');
    assert.throws(
      () =>
        genesis.writeJsonAtomic(root, relApprovals, {
          schema_version: genesis.APPROVAL_SCHEMA_VERSION,
          approval_id: 'appr_case',
          approval_type: 'backlog',
          approver_kind: 'human',
        }),
      /Approval records can only be created/
    );
    const relOps = path.join(root, '.genesis/PROJECT/requirement_ops.json');
    assert.throws(
      () => genesis.writeJsonAtomic(root, relOps, { pending: {} }),
      /genesis-state commands/
    );
    const relMig = path.join(root, '.genesis/project/.migration/state.json');
    assert.throws(
      () => genesis.writeJsonAtomic(root, relMig, { status: 'failed' }),
      /genesis-state commands/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38-FU3: hand-set grandfather markers are rejected and deleted approval cannot resume', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_hand', work_item_type: 'story' });
    assert.throws(
      () =>
        genesis.createWorkItem(root, {
          work_item_id: 'wi_bad',
          work_item_type: 'story',
          story_start_approval_grandfathered: true,
        }),
      /Upgraded story markers can't be set by hand/
    );
    assert.throws(
      () =>
        genesis.updateWorkItem(root, 'wi_hand', (doc) => ({
          ...doc,
          story_start_approval_grandfathered: true,
          revision: doc.revision + 1,
        })),
      /Upgraded story markers can't be set by hand/
    );
    writeLegacyRun(root, {
      run_id: 'r1',
      mode: 'interactive',
      steps: [{ name: 'capture', completed_at: '2026-01-01T00:00:00.000Z', artifacts: [] }],
    });
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_mig' });
    genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_mig', priority: 1 }] });
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    const apprDir = path.join(root, '.genesis/project/approvals');
    for (const f of fs.readdirSync(apprDir)) {
      if (f.endsWith('.json')) fs.unlinkSync(path.join(apprDir, f));
    }
    assert.throws(
      () =>
        genesis.startStoryDevelopment(root, 'wi_mig', {
          mode: 'interactive',
          initRun: () => ({ run_id: 'r1' }),
        }),
      /backlog approve --confirm human/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38-FU4: migration does not grandfather idle legacy runs with no steps and no run work', () => {
  const root = mkdtemp();
  try {
    writeLegacyRun(root, { mode: 'interactive', steps: [] });
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_draft' });
    const wi = genesis.readWorkItem(root, 'wi_draft');
    assert.strictEqual(wi.story_start_approval_grandfathered, undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38-FU4b: migration grandfathers legacy run active on first step with no completed steps', () => {
  const root = mkdtemp();
  try {
    writeLegacyRun(root, { run_id: 'run-first', mode: 'interactive', steps: [] });
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_first' });
    const wi = genesis.readWorkItem(root, 'wi_first');
    assert.strictEqual(wi.story_start_approval_grandfathered, true);
    assert.strictEqual(wi.status, 'active');
    assert.strictEqual(wi.workflow_position, 'capture');
    genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_first', priority: 1 }] });
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    genesis.recordStoryStartApproval(root, 'wi_first', { confirm: 'human', mode: 'interactive' });
    assert.doesNotThrow(() =>
      genesis.startStoryDevelopment(root, 'wi_first', {
        mode: 'interactive',
        initRun: () => ({ run_id: 'run-first' }),
      })
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38-FU5: backlog set rejects unknown fields and protects completed stories', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_done', work_item_type: 'story' });
    genesis.saveBacklog(root, {
      stories: [{ work_item_id: 'wi_done', priority: 1, acceptance_criteria: ['A'] }],
    });
    genesis.updateWorkItem(root, 'wi_done', (doc) => ({
      ...doc,
      status: 'completed',
      workflow_position: 'none',
      delivery_outcome: 'succeeded',
      revision: doc.revision + 1,
    }));
    assert.throws(
      () => genesis.saveBacklog(root, { stories: [], extra: 1 }),
      /Unknown backlog field/
    );
    assert.throws(
      () =>
        genesis.saveBacklog(root, {
          stories: [{ work_item_id: 'wi_done', priority: 1, extra_field: 1 }],
        }),
      /Unknown backlog story field/
    );
    assert.throws(
      () =>
        genesis.saveBacklog(root, {
          stories: [{ work_item_id: 'wi_done', priority: 2, acceptance_criteria: ['A'] }],
        }),
      /complete and can't be changed/
    );
    assert.throws(
      () => genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_other', priority: 1 }] }),
      /can't be removed/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38-FU5b: CLI backlog set rejects duplicate story rows', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_dup', work_item_type: 'story' });
    const file = path.join(root, 'backlog-dup.json');
    fs.writeFileSync(
      file,
      JSON.stringify({
        stories: [
          { work_item_id: 'wi_dup', priority: 1 },
          { work_item_id: 'wi_dup', priority: 2 },
        ],
      }),
      'utf-8'
    );
    const out = runCli(root, ['backlog', 'set', '--file', file]);
    assert.notStrictEqual(out.status, 0);
    assert.match(out.stderr + out.stdout, /more than once/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38-FU5c: CLI backlog set rejects completed story priority change', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_pri', work_item_type: 'story' });
    genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_pri', priority: 1 }] });
    genesis.updateWorkItem(root, 'wi_pri', (doc) => ({
      ...doc,
      status: 'completed',
      workflow_position: 'none',
      delivery_outcome: 'succeeded',
      revision: doc.revision + 1,
    }));
    const file = path.join(root, 'backlog-pri.json');
    fs.writeFileSync(
      file,
      JSON.stringify({ stories: [{ work_item_id: 'wi_pri', priority: 2 }] }),
      'utf-8'
    );
    const out = runCli(root, ['backlog', 'set', '--file', file]);
    assert.notStrictEqual(out.status, 0);
    assert.match(out.stderr + out.stdout, /complete and can't be changed/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38-FU6c: requirement add with stories bumps before text and invalidates approval', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_base', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_base', priority: 1 }] });
    const revBefore = genesis.readBacklog(root).revision;
    testHooks.setRequirementAddTestHooks({ failAfterBacklogBump: true });
    assert.throws(
      () =>
        projectMode.addRequirementAfterLaunch(root, {
          text: 'New epic slice',
          stories: [{ work_item_id: 'wi_new', priority: 2 }],
        }),
      /fail_after_backlog_bump/
    );
    testHooks.setRequirementAddTestHooks(null);
    assert.ok(genesis.readBacklog(root).revision > revBefore);
    assert.strictEqual(projectMode.getBacklogApprovalStatus(root).approved, false);
    const reqPath = path.join(root, '.genesis/project/definition/requirements.md');
    if (fs.existsSync(reqPath)) {
      assert.ok(!fs.readFileSync(reqPath, 'utf-8').includes('New epic slice'));
    }
  } finally {
    testHooks.setRequirementAddTestHooks(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38-FU6: requirement text change invalidates backlog approval for eligible', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_el', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_el', priority: 1 }] });
    projectMode.addRequirementAfterLaunch(root, { text: 'Add billing export' });
    const eligible = genesis.listEligibleStories(root);
    assert.strictEqual(eligible.eligible.length, 0);
    assert.match(eligible.message, /backlog approve --confirm human/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38-FU6b: definition set requirements invalidates backlog approval', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_def', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_def', priority: 1 }] });
    projectMode.setDefinitionArtifact(root, { artifact: 'requirements', text: '# Requirements\n\nNew scope.\n' });
    assert.strictEqual(projectMode.getBacklogApprovalStatus(root).approved, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38-FU7: requirement add crash after backlog bump leaves requirements unchanged', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_cr', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_cr', priority: 1 }] });
    const revBefore = genesis.readBacklog(root).revision;
    testHooks.setRequirementAddTestHooks({ failAfterBacklogBump: true });
    assert.throws(
      () => projectMode.addRequirementAfterLaunch(root, { text: 'Crash before write' }),
      /fail_after_backlog_bump/
    );
    testHooks.setRequirementAddTestHooks(null);
    const reqPath = path.join(root, '.genesis/project/definition/requirements.md');
    assert.ok(!fs.existsSync(reqPath) || !fs.readFileSync(reqPath, 'utf-8').includes('Crash before write'));
    assert.ok(genesis.readBacklog(root).revision > revBefore);
    assert.strictEqual(projectMode.getBacklogApprovalStatus(root).approved, false);
    projectMode.addRequirementAfterLaunch(root, { text: 'Crash before write' });
    assert.strictEqual((fs.readFileSync(reqPath, 'utf-8').match(/Crash before write/g) || []).length, 1);
  } finally {
    testHooks.setRequirementAddTestHooks(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38-FU7c: requirement add crash after text write retries without duplicate text', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_dup', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_dup', priority: 1 }] });
    testHooks.setRequirementAddTestHooks({ failAfterRequirementsWrite: true });
    assert.throws(
      () => projectMode.addRequirementAfterLaunch(root, { text: 'Idempotent line' }),
      /fail_after_requirements_write/
    );
    testHooks.setRequirementAddTestHooks(null);
    const reqPath = path.join(root, '.genesis/project/definition/requirements.md');
    assert.ok(fs.existsSync(reqPath));
    assert.strictEqual((fs.readFileSync(reqPath, 'utf-8').match(/Idempotent line/g) || []).length, 1);
    projectMode.addRequirementAfterLaunch(root, { text: 'Idempotent line' });
    assert.strictEqual((fs.readFileSync(reqPath, 'utf-8').match(/Idempotent line/g) || []).length, 1);
  } finally {
    testHooks.setRequirementAddTestHooks(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38-FU7b: definition set crash after backlog bump leaves requirements file unchanged', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_d', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_d', priority: 1 }] });
    const reqPath = path.join(root, '.genesis/project/definition/requirements.md');
    fs.mkdirSync(path.dirname(reqPath), { recursive: true });
    fs.writeFileSync(reqPath, '# Requirements\n\nExisting.\n', 'utf-8');
    testHooks.setDefinitionSetTestHooks({ failAfterBacklogBump: true });
    assert.throws(
      () =>
        projectMode.setDefinitionArtifact(root, {
          artifact: 'requirements',
          text: '# Requirements\n\nReplacement.\n',
        }),
      /fail_after_backlog_bump/
    );
    testHooks.setDefinitionSetTestHooks(null);
    assert.strictEqual(fs.readFileSync(reqPath, 'utf-8').includes('Replacement'), false);
    assert.strictEqual(projectMode.getBacklogApprovalStatus(root).approved, false);
  } finally {
    testHooks.setDefinitionSetTestHooks(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});