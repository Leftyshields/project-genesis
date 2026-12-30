'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');

const genesis = require('./genesis-state/index.js');
const { initRun, stepComplete, readRunConfig, mergeGateArtifacts } = require('../scripts/genesis-run.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-gstate-'));
}

test('IDs reject invalid and self dependencies', () => {
  assert.throws(() => genesis.assertValidId('../evil', 'work_item_id'));
  assert.throws(() => genesis.assertValidId('Bad-ID', 'work_item_id'));
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_test' });
    assert.throws(
      () =>
        genesis.createWorkItem(root, {
          work_item_id: 'wi_a',
          depends_on: ['wi_a'],
        }),
      /must not include the work item itself/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('eligible story tie-breaks by work_item_id lexicographic', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_test' });
    genesis.createWorkItem(root, { work_item_id: 'wi_z', work_item_type: 'story' });
    genesis.createWorkItem(root, { work_item_id: 'wi_a', work_item_type: 'story' });
    genesis.saveBacklog(root, {
      stories: [
        { work_item_id: 'wi_z', priority: 1 },
        { work_item_id: 'wi_a', priority: 1 },
      ],
    });
    const { eligible } = genesis.listEligibleStories(root);
    assert.strictEqual(eligible[0].work_item_id, 'wi_a');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('missing and cyclic dependencies reject', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_test' });
    genesis.createWorkItem(root, { work_item_id: 'wi_a', depends_on: ['wi_missing'] });
    genesis.createWorkItem(root, { work_item_id: 'wi_b', work_item_type: 'story' });
    assert.throws(() => genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_b' }] }), /Missing dependency/);

    const root2 = mkdtemp();
    genesis.initProjectStore(root2, { project_id: 'proj_cycle' });
    genesis.createWorkItem(root2, { work_item_id: 'wi_x', depends_on: ['wi_y'] });
    genesis.createWorkItem(root2, { work_item_id: 'wi_y', depends_on: ['wi_x'] });
    assert.throws(
      () => genesis.detectDependencyCycle(genesis.readAllWorkItems(root2)),
      /Cyclic/
    );
    fs.rmSync(root2, { recursive: true, force: true });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('eligibility never starts; start-story requires approval', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_test' });
    genesis.createWorkItem(root, { work_item_id: 'wi_story', work_item_type: 'story' });
    genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_story', priority: 1 }] });
    assert.ok(genesis.listEligibleStories(root).eligible.length);
    assert.throws(() => genesis.assertMayStartStoryDevelopment(root, 'wi_story'), /explicit recorded approval/);
    genesis.recordStoryStartApproval(root, 'wi_story');
    assert.doesNotThrow(() => genesis.assertMayStartStoryDevelopment(root, 'wi_story'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('bug work item skips backlog approval', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_test' });
    genesis.createWorkItem(root, { work_item_id: 'wi_bug', work_item_type: 'bug' });
    assert.doesNotThrow(() => genesis.assertMayStartStoryDevelopment(root, 'wi_bug'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('two story work items stay isolated under one epic', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_epic' });
    genesis.createWorkItem(root, {
      work_item_id: 'wi_story_a',
      work_item_type: 'story',
      epic_id: 'epic_one',
    });
    genesis.createWorkItem(root, {
      work_item_id: 'wi_story_b',
      work_item_type: 'story',
      epic_id: 'epic_one',
      depends_on: ['wi_story_a'],
    });
    genesis.saveBacklog(root, {
      stories: [
        { work_item_id: 'wi_story_a', priority: 1 },
        { work_item_id: 'wi_story_b', priority: 2 },
      ],
    });

    genesis.recordStoryStartApproval(root, 'wi_story_a');
    genesis.activateWorkItemForRun(root, 'wi_story_a');
    genesis.updateWorkItem(root, 'wi_story_a', (doc) => ({
      ...doc,
      status: 'completed',
      workflow_position: 'none',
      revision: doc.revision + 1,
    }));

    const { eligible } = genesis.listEligibleStories(root);
    assert.strictEqual(eligible.length, 1);
    assert.strictEqual(eligible[0].work_item_id, 'wi_story_b');

    const a = genesis.readWorkItem(root, 'wi_story_a');
    const b = genesis.readWorkItem(root, 'wi_story_b');
    assert.strictEqual(a.status, 'completed');
    assert.strictEqual(b.status, 'draft');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('atomic revision stale write rejects and retry succeeds', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_test' });
    genesis.createWorkItem(root, { work_item_id: 'wi_a' });
    const first = genesis.readWorkItem(root, 'wi_a');
    const file = genesis.workItemFile(root, 'wi_a');
    assert.throws(
      () => genesis.updateJsonWithRevision(file, (d) => ({ ...d, revision: d.revision + 1 }), {
        expectedRevision: first.revision + 99,
      }),
      (err) => err.code === 'STALE_REVISION'
    );
    const updated = genesis.updateWorkItem(root, 'wi_a', (d) => ({
      ...d,
      status: 'active',
      revision: d.revision + 1,
    }));
    assert.strictEqual(updated.revision, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('durable write leaves no tmp files behind', () => {
  const root = mkdtemp();
  try {
    const dir = path.join(root, 'state');
    const target = path.join(dir, 'record.json');
    genesis.writeJsonAtomic(target, { revision: 0, ok: true });
    const names = fs.readdirSync(dir);
    assert.ok(!names.some((n) => n.includes('.tmp')));
    assert.ok(fs.existsSync(target));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('migration imports legacy run_config and is repeatable', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({
        run_id: 'run-1',
        issue_id: 'EPH-LEG',
        mode: 'interactive',
        steps: [{ name: 'capture', status: 'completed', artifacts: [] }],
        halted: false,
      }),
      'utf-8'
    );
    const r1 = genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_legacy' });
    const r2 = genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_legacy' });
    assert.ok(r1.complete);
    assert.ok(r2.alreadyComplete);
    assert.strictEqual(genesis.activeStoreKind(root), 'project');
    const wi = genesis.readWorkItem(root, 'wi_legacy');
    assert.strictEqual(wi.capture_issue_id, 'EPH-LEG');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('path confinement blocks traversal and symlink escape', () => {
  const root = mkdtemp();
  try {
    assert.throws(() => genesis.resolveConfinedPath(root, '../outside'), /escape/);
    if (process.platform !== 'win32') {
      const outside = path.join(path.dirname(root), 'pg-secret-out');
      fs.writeFileSync(outside, 'secret', 'utf-8');
      const inside = path.join(root, 'link.md');
      try {
        fs.symlinkSync(outside, inside);
        assert.throws(() => genesis.resolveConfinedPath(root, 'link.md'), /symlink/);
      } finally {
        try {
          fs.unlinkSync(inside);
        } catch {
          /* */
        }
        try {
          fs.unlinkSync(outside);
        } catch {
          /* */
        }
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('trusted records reject secret-like content', () => {
  assert.throws(
    () => genesis.assertNoSecretsInText('token ghp_12345678901234567890123456789012345678'),
    /secret/
  );
});

test('mergeGateArtifacts requires standard artifacts (R5)', () => {
  const merged = mergeGateArtifacts('capture', ['.ai/context/custom_only.md']);
  assert.ok(merged.includes('.ai/context/last_capture.md'));
  assert.ok(merged.includes('.ai/context/custom_only.md'));
});

test('scoped run config when project store active', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_test' });
    genesis.createWorkItem(root, { work_item_id: 'wi_a', work_item_type: 'bug', direct_workflow: true });
    genesis.activateWorkItemForRun(root, 'wi_a');
    initRun(root, { mode: 'interactive' });
    const scoped = genesis.scopedRunConfig(root, 'wi_a');
    assert.ok(fs.existsSync(scoped));
    assert.ok(!fs.existsSync(path.join(root, '.ai/context/run_config.json')));
    assert.ok(readRunConfig(root));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});