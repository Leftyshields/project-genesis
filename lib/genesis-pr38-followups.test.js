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

test('PR38-FU1: full upgrade path migrate backlog approve start-story preserves steps', () => {
  const root = mkdtemp();
  try {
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
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_up' });
    const stepsBefore = genesis.readWorkItem(root, 'wi_up').steps_completed;
    assert.strictEqual(stepsBefore.length, 1);
    genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_up', priority: 1 }] });
    assert.ok(!genesis.readWorkItem(root, 'wi_up').grandfather_start_binding_hash);
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    assert.ok(genesis.readWorkItem(root, 'wi_up').grandfather_start_binding_hash);
    genesis.startStoryDevelopment(root, 'wi_up', {
      mode: 'interactive',
      initRun: () => ({ run_id: 'run-up', preserved: true }),
    });
    assert.strictEqual(genesis.readWorkItem(root, 'wi_up').steps_completed.length, 1);
    assert.strictEqual(genesis.readWorkItem(root, 'wi_up').steps_completed[0].name, 'capture');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38-FU2: writeJsonAtomic refuses approval paths and saveGovernedApprovalRecord is not exported', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    assert.strictEqual(genesis.saveGovernedApprovalRecord, undefined);
    assert.throws(
      () =>
        genesis.writeJsonAtomic(root, genesis.approvalFile(root, 'appr_bad'), {
          schema_version: genesis.APPROVAL_SCHEMA_VERSION,
          approval_id: 'appr_bad',
          approval_type: 'backlog',
          approver_kind: 'human',
        }),
      /Approval records can only be created/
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
        genesis.updateWorkItem(root, 'wi_hand', (doc) => ({
          ...doc,
          story_start_approval_grandfathered: true,
          revision: doc.revision + 1,
        })),
      /grandfather markers cannot be set manually/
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

test('PR38-FU4: migration does not grandfather draft legacy runs with no completed steps', () => {
  const root = mkdtemp();
  try {
    writeLegacyRun(root, { run_id: 'run-draft', mode: 'interactive', steps: [] });
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_draft' });
    const wi = genesis.readWorkItem(root, 'wi_draft');
    assert.strictEqual(wi.story_start_approval_grandfathered, undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('PR38-FU5: backlog set rejects unknown fields and protects completed stories', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_done', work_item_type: 'story' });
    genesis.updateWorkItem(root, 'wi_done', (doc) => ({
      ...doc,
      status: 'completed',
      workflow_position: 'none',
      delivery_outcome: 'succeeded',
      revision: doc.revision + 1,
    }));
    genesis.saveBacklog(root, {
      stories: [{ work_item_id: 'wi_done', priority: 1, acceptance_criteria: ['A'] }],
    });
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
          stories: [{ work_item_id: 'wi_done', priority: 1, acceptance_criteria: ['B'] }],
        }),
      /complete and can't be changed/
    );
    assert.throws(
      () => genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_other', priority: 1 }] }),
      /cannot be removed/
    );
  } finally {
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

test('PR38-FU7: requirement add retry does not duplicate requirements text', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    const text = 'Retry-safe billing note';
    projectMode.addRequirementAfterLaunch(root, { text });
    const reqPath = path.join(root, '.genesis/project/definition/requirements.md');
    const once = fs.readFileSync(reqPath, 'utf-8');
    const countOnce = (once.match(/Retry-safe billing note/g) || []).length;
    assert.strictEqual(countOnce, 1);
    projectMode.addRequirementAfterLaunch(root, { text });
    const twice = fs.readFileSync(reqPath, 'utf-8');
    const countTwice = (twice.match(/Retry-safe billing note/g) || []).length;
    assert.strictEqual(countTwice, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});