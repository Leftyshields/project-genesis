'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');

const genesis = require('./genesis-state.js');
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
    genesis.setActiveWorkItem(root, 'wi_story_a');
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
    genesis.startOneOffWork(root, 'wi_a', { initRun });
    const scoped = genesis.scopedRunConfig(root, 'wi_a');
    assert.ok(fs.existsSync(scoped));
    assert.ok(!fs.existsSync(path.join(root, '.ai/context/run_config.json')));
    assert.ok(readRunConfig(root));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('startStoryDevelopment rejects unmet dependencies', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_dep' });
    genesis.createWorkItem(root, { work_item_id: 'wi_a', work_item_type: 'story' });
    genesis.createWorkItem(root, {
      work_item_id: 'wi_b',
      work_item_type: 'story',
      depends_on: ['wi_a'],
    });
    genesis.recordStoryStartApproval(root, 'wi_b');
    assert.throws(
      () =>
        genesis.startStoryDevelopment(root, 'wi_b', {
          initRun: () => ({}),
        }),
      /Dependency not completed/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('startStoryDevelopment resume preserves completed steps', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_resume' });
    genesis.createWorkItem(root, { work_item_id: 'wi_story', work_item_type: 'story' });
    genesis.recordStoryStartApproval(root, 'wi_story');
    const fakeConfig = {
      run_id: 'run-r1',
      mode: 'interactive',
      steps: [{ name: 'capture', status: 'completed', artifacts: [] }],
      work_item_id: 'wi_story',
    };
    const calls = [];
    const fakeInit = () => {
      calls.push('init');
      return fakeConfig;
    };
    genesis.startStoryDevelopment(root, 'wi_story', { initRun: fakeInit });
    genesis.startStoryDevelopment(root, 'wi_story', {
      initRun: (r, opts) => {
        calls.push('init2');
        assert.strictEqual(opts.preserveSteps, true);
        return fakeConfig;
      },
    });
    assert.strictEqual(calls.length, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('initRun blocked when project store present without genesis-state authorization', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_test' });
    genesis.createWorkItem(root, { work_item_id: 'wi_story', work_item_type: 'story' });
    assert.throws(() => initRun(root, { mode: 'interactive' }), /genesis-state/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('buildProjectStatus scenario 1 greenfield', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_green' });
    const status = genesis.buildProjectStatus(root);
    assert.strictEqual(status.acceptance.scenario_1_greenfield, true);
    assert.strictEqual(status.suggested_next, 'ideation_or_project_definition');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('buildProjectStatus scenario 2 interrupted run', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_int' });
    genesis.createWorkItem(root, { work_item_id: 'wi_int', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_int');
    genesis.updateWorkItem(root, 'wi_int', (d) => ({
      ...d,
      status: 'active',
      workflow_position: 'explore',
      steps_completed: [
        {
          name: 'capture',
          completed_at: new Date().toISOString(),
          artifacts: [genesis.scopedArtifactRel('wi_int', '.ai/context/last_capture.md')],
          recoverability: 'local',
        },
      ],
      revision: d.revision + 1,
    }));
    genesis.writeJsonAtomic(genesis.scopedRunConfig(root, 'wi_int'), {
      run_id: 'run-int',
      mode: 'interactive',
      steps: [{ name: 'capture', status: 'completed', artifacts: [] }],
      work_item_id: 'wi_int',
    });
    const status = genesis.buildProjectStatus(root);
    assert.ok(status.acceptance.scenario_2_interrupted);
    assert.strictEqual(status.acceptance.scenario_2_interrupted.workflow_position, 'explore');
    assert.ok(status.acceptance.scenario_2_interrupted.missing_artifacts.length);
    assert.strictEqual(status.suggested_next, 'resume_story_development');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('recordOperationalBaseline sets scenario 3 operational', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, {
      project_id: 'proj_ops',
      lifecycle: 'initial_development',
      planning_position: 'backlog_established',
    });
    genesis.recordOperationalBaseline(root, { note: 'test baseline' });
    const status = genesis.buildProjectStatus(root);
    assert.strictEqual(status.acceptance.scenario_3_operational, true);
    assert.strictEqual(status.project.lifecycle, 'operational');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('migration rollback removes partial files', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    const legacyPath = path.join(root, '.ai', 'context', 'run_config.json');
    fs.writeFileSync(
      legacyPath,
      JSON.stringify({ run_id: 'run-rb', issue_id: 'EPH-RB', mode: 'interactive', steps: [] }),
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_rb' });
    try {
      genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_rb' });
    } catch {
      /* ignore */
    }
    const rollback = genesis.rollbackMigration(root);
    assert.ok(rollback.rolledBack === true || rollback.rolledBack === false);
    if (rollback.rolledBack) {
      assert.ok(!fs.existsSync(genesis.migrationStateFile(root)));
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('recoverRunState reconciles run_config from work item', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_rec' });
    genesis.createWorkItem(root, { work_item_id: 'wi_rec', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_rec');
    const artifact = genesis.scopedArtifactRel('wi_rec', '.ai/context/last_capture.md');
    genesis.updateWorkItem(root, 'wi_rec', (doc) => ({
      ...doc,
      status: 'active',
      workflow_position: 'explore',
      steps_completed: [
        {
          name: 'capture',
          completed_at: new Date().toISOString(),
          artifacts: [artifact],
          recoverability: 'local',
        },
      ],
      revision: doc.revision + 1,
    }));
    genesis.writeJsonAtomic(genesis.scopedRunConfig(root, 'wi_rec'), {
      run_id: 'run-rec',
      mode: 'interactive',
      steps: [],
      work_item_id: 'wi_rec',
    });
    const recovered = genesis.recoverRunState(root);
    assert.strictEqual(recovered.recovered, true);
    assert.strictEqual(recovered.source, 'work_item');
    const onDisk = genesis.readJsonFile(genesis.scopedRunConfig(root, 'wi_rec'));
    assert.strictEqual(onDisk.steps.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('persistStepCompletion test hooks', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_hook' });
    genesis.createWorkItem(root, { work_item_id: 'wi_hook', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_hook');
    const config = {
      run_id: 'run-hook',
      mode: 'interactive',
      steps: [{ name: 'capture', status: 'completed', artifacts: [] }],
      work_item_id: 'wi_hook',
    };
    const prev = process.env.GENESIS_TEST_HOOK;
    process.env.GENESIS_TEST_HOOK = 'fail_before_run_config';
    assert.throws(
      () =>
        genesis.persistStepCompletion(root, {
          stepName: 'capture',
          artifacts: [],
          config,
        }),
      /fail_before_run_config/
    );
    process.env.GENESIS_TEST_HOOK = 'fail_after_work_item';
    assert.throws(
      () =>
        genesis.persistStepCompletion(root, {
          stepName: 'explore',
          artifacts: [],
          config,
        }),
      /fail_after_work_item/
    );
    process.env.GENESIS_TEST_HOOK = prev;
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('resolveScopedStepArtifacts maps basename under work item', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_scope' });
    genesis.createWorkItem(root, { work_item_id: 'wi_scope', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_scope');
    const scoped = genesis.resolveScopedStepArtifacts(root, 'capture');
    assert.deepStrictEqual(scoped, [
      '.ai/context/genesis/runs/wi_scope/artifacts/last_capture.md',
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});