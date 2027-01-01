'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const genesis = require('./genesis-test-only-api.js');

const { saveApprovedBacklog } = require('../tests/fixtures/approved-backlog.js');
const { writeRawApprovalFile } = require('../tests/fixtures/raw-approval.js');

const repoRoot = path.join(__dirname, '..');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-sec-'));
}

test('security: active_work_item_id with invalid id rejected on read', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_active_bad' });
    assert.throws(
      () =>
        genesis.writeProject(root, {
          ...genesis.readProject(root),
          active_work_item_id: '../escape',
          revision: 1,
        }),
      /active_work_item_id/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('security: story direct_workflow rejected in normalize', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_dw' });
    assert.throws(
      () =>
        genesis.writeWorkItem(root, {
          schema_version: genesis.WORK_ITEM_SCHEMA_VERSION,
          work_item_id: 'wi_story',
          work_item_type: 'story',
          status: 'draft',
          workflow_position: 'none',
          revision: 0,
          depends_on: [],
          direct_workflow: true,
        }),
      /direct_workflow/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('security: approval without binding hash rejected at start', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_nobind' });
    genesis.createWorkItem(root, {
      work_item_id: 'wi_nb',
      work_item_type: 'story',
      capture_issue_id: 'EPH-NB',
    });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_nb', priority: 1 }] });
    writeRawApprovalFile(root, {
      schema_version: genesis.APPROVAL_SCHEMA_VERSION,
      approval_id: 'appr_legacytest',
      approval_type: 'story_start',
      work_item_id: 'wi_nb',
      recorded_at: new Date().toISOString(),
      approver_kind: 'human',
      authenticated: false,
    });
    assert.throws(
      () => genesis.assertStoryStartTransition(root, 'wi_nb', {}),
      /start approval is incomplete/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('security: tampered capture detected at explore gate', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_cap_tamper' });
    genesis.createWorkItem(root, { work_item_id: 'wi_ct', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_ct');
    const cap = genesis.scopedArtifactRel('wi_ct', '.ai/context/last_capture.md');
    const capFull = path.join(root, cap);
    fs.mkdirSync(path.dirname(capFull), { recursive: true });
    fs.writeFileSync(capFull, '# Issue ID\nEPH-CT\n\nOriginal.\n', 'utf-8');
    genesis.applyStepToActiveWorkItem(root, 'capture', [cap]);
    const explore = genesis.scopedArtifactRel('wi_ct', '.ai/context/last_explore.md');
    const exploreFull = path.join(root, explore);
    fs.writeFileSync(exploreFull, '# Restated Problem\nExplore notes.\n', 'utf-8');
    fs.appendFileSync(capFull, '\n# tamper\n', 'utf-8');
    assert.throws(
      () => genesis.validateGovernedStepGateContent(root, 'explore', [explore]),
      /Artifact content changed/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('security: rollback cannot delete genesis project store root', () => {
  assert.throws(
    () => genesis.validateMigrationRollbackRel('/tmp', '.genesis/project'),
    /cannot delete the genesis project store root/
  );
});

test('security: symlink segment under .genesis is rejected on write', () => {
  const root = mkdtemp();
  try {
    const outer = mkdtemp();
    const realStore = path.join(outer, 'real-project');
    fs.mkdirSync(realStore, { recursive: true });
  } catch {
    // use inner layout
  }
  try {
    const repo = mkdtemp();
    const realDir = path.join(repo, 'real-store');
    fs.mkdirSync(realDir, { recursive: true });
    fs.mkdirSync(path.join(repo, '.genesis'), { recursive: true });
    fs.symlinkSync(realDir, path.join(repo, '.genesis', 'project'), 'dir');
    assert.throws(() => genesis.initProjectStore(repo, { project_id: 'proj_sym' }), /symbolic link/);
    fs.rmSync(repo, { recursive: true, force: true });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('security: dangling symlink under .ai/context rejected on decision append', () => {
  const repo = mkdtemp();
  try {
    fs.mkdirSync(path.join(repo, '.ai', 'context'), { recursive: true });
    fs.symlinkSync('/tmp/genesis-nonexistent-decisions-target', path.join(repo, '.ai', 'context', 'decisions.tsv'));
    const { appendDecisionRow } = require('../scripts/decision-log.js');
    assert.throws(() => appendDecisionRow(repo, 'x', 'y', 'z', 'e', 'r'), /symbolic link/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('security: path outside repo root rejected', () => {
  const repo = mkdtemp();
  const gfs = require('./genesis-fs.js');
  try {
    assert.throws(
      () => gfs.writeFileSync(repo, '../../../etc/passwd', 'x', 'utf-8'),
      /outside repository/
    );
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('security regression: docs/../../outside refused for read and hash', () => {
  const repo = mkdtemp();
  const outsideName = `pg-outside-read-${process.pid}-${Date.now()}.txt`;
  const outside = path.join(path.dirname(repo), outsideName);
  const gfs = require('./genesis-fs.js');
  try {
    fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'docs', 'inside.txt'), 'inside', 'utf-8');
    fs.writeFileSync(outside, 'secret-outside', 'utf-8');
    const escapeRel = `docs/../../${outsideName}`;
    assert.throws(() => gfs.readFileSync(repo, escapeRel, 'utf-8'), /outside repository/);
    assert.throws(() => genesis.hashArtifactFile(repo, escapeRel), /outside repository/);
  } finally {
    try {
      fs.unlinkSync(outside);
    } catch {
      /* */
    }
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('security regression: docs/../.ai/context/genesis traversal refused', () => {
  const repo = mkdtemp();
  const gfs = require('./genesis-fs.js');
  try {
    fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
    fs.mkdirSync(path.join(repo, '.ai', 'context', 'genesis', 'runs', 'wi_trav', 'artifacts'), {
      recursive: true,
    });
    fs.writeFileSync(
      path.join(repo, '.ai', 'context', 'genesis', 'runs', 'wi_trav', 'artifacts', 'probe.txt'),
      'scoped',
      'utf-8'
    );
    const traversal = 'docs/../.ai/context/genesis/runs/wi_trav/artifacts/probe.txt';
    assert.throws(() => gfs.readFileSync(repo, traversal, 'utf-8'), /outside repository/);
    assert.throws(() => genesis.hashArtifactFile(repo, traversal), /outside repository/);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('security regression: docs symlink to outside refused for hash and read', () => {
  const repo = mkdtemp();
  const outside = path.join(os.tmpdir(), `pg-docs-out-${process.pid}-${Date.now()}.txt`);
  try {
    fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
    fs.writeFileSync(outside, 'outside-secret', 'utf-8');
    fs.symlinkSync(outside, path.join(repo, 'docs', 'link-out'));
    const rel = 'docs/link-out';
    assert.throws(() => genesis.hashArtifactFile(repo, rel), /outside repository/);
    const gfs = require('./genesis-fs.js');
    assert.throws(() => gfs.readFileSync(repo, rel, 'utf-8'), /outside repository/);
  } finally {
    try {
      fs.unlinkSync(outside);
    } catch {
      /* */
    }
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('security regression: docs symlink to internal file is allowed', () => {
  const repo = mkdtemp();
  try {
    fs.mkdirSync(path.join(repo, 'docs'), { recursive: true });
    const internal = path.join(repo, 'internal-secret.txt');
    fs.writeFileSync(internal, 'inside-ok', 'utf-8');
    fs.symlinkSync(internal, path.join(repo, 'docs', 'link-in'));
    const hash = genesis.hashArtifactFile(repo, 'docs/link-in');
    assert.ok(hash);
    const gfs = require('./genesis-fs.js');
    assert.strictEqual(gfs.readFileSync(repo, 'docs/link-in', 'utf-8'), 'inside-ok');
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('security regression: recorded artifact path with .. segment refused for hash and QA read', () => {
  const repo = mkdtemp();
  try {
    fs.mkdirSync(path.join(repo, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(repo, '.ai', 'context', 'test_results.json'),
      JSON.stringify({ final_passed: true }),
      'utf-8'
    );
    genesis.initProjectStore(repo, { project_id: 'proj_dotdot' });
    genesis.createWorkItem(repo, { work_item_id: 'wi_dot', work_item_type: 'story' });
    const badArtifact = 'docs/../.ai/context/test_results.json';
    const wi = {
      ...genesis.readWorkItem(repo, 'wi_dot'),
      steps_completed: [
        {
          name: 'qa',
          completed_at: 't',
          artifacts: [badArtifact],
          recoverability: 'local',
        },
      ],
    };
    assert.throws(() => genesis.hashArtifactFile(repo, badArtifact), /outside repository/);
    assert.throws(
      () => genesis.resolveDeliveryOutcome(wi, repo, 'wi_dot'),
      /requires QA test_results/
    );
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
});

test('security: gitignore blocks store lock and atomic write temps', () => {
  const gi = fs.readFileSync(path.join(repoRoot, '.gitignore'), 'utf-8');
  assert.ok(gi.includes('.genesis/project/.store.lock'));
  assert.ok(gi.includes('.genesis/project/.store.lock.reclaim'));
  assert.ok(gi.includes('work_items/.*.lock'));
  assert.ok(gi.includes('.tmp'));
});