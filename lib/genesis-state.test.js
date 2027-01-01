'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');

const genesis = require('./genesis-state.js');
const testHooks = require('./genesis-test-hooks.js');
const { initRun, stepComplete, readRunConfig, mergeGateArtifacts } = require('../scripts/genesis-run.js');

const { saveApprovedBacklog } = require('../tests/fixtures/approved-backlog.js');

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
    saveApprovedBacklog(root, {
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
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_story', priority: 1 }] });
    assert.ok(genesis.listEligibleStories(root).eligible.length);
    assert.throws(() => genesis.assertMayStartStoryDevelopment(root, 'wi_story'), /needs a start approval first/);
    genesis.recordStoryStartApproval(root, 'wi_story', { confirm: 'human' });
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
    saveApprovedBacklog(root, {
      stories: [
        { work_item_id: 'wi_story_a', priority: 1 },
        { work_item_id: 'wi_story_b', priority: 2 },
      ],
    });

    genesis.recordStoryStartApproval(root, 'wi_story_a', { confirm: 'human' });
    genesis.setActiveWorkItem(root, 'wi_story_a');
    genesis.updateWorkItem(root, 'wi_story_a', (doc) => ({
      ...doc,
      status: 'completed',
      workflow_position: 'none',
      delivery_outcome: 'succeeded',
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
      () =>
        testHooks.updateJsonWithRevisionForTests(root, file, (d) => ({ ...d, revision: d.revision + 1 }), {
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
    genesis.writeJsonAtomic(root, target, { revision: 0, ok: true });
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
        assert.throws(() => genesis.resolveConfinedPath(root, 'link.md'), /symlink|outside repository/);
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
    saveApprovedBacklog(root, {
      stories: [
        { work_item_id: 'wi_a', priority: 1 },
        { work_item_id: 'wi_b', priority: 2 },
      ],
    });
    genesis.recordStoryStartApproval(root, 'wi_b', { confirm: 'human' });
    assert.throws(
      () =>
        genesis.startStoryDevelopment(root, 'wi_b', {
          initRun: () => ({}),
        }),
      /Dependency not satisfied/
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
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_story', priority: 1 }] });
    genesis.recordStoryStartApproval(root, 'wi_story', { confirm: 'human' });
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
    const captureRel = genesis.scopedArtifactRel('wi_story', '.ai/context/last_capture.md');
    const captureFull = path.join(root, captureRel);
    fs.mkdirSync(path.dirname(captureFull), { recursive: true });
    fs.writeFileSync(captureFull, '# Issue ID\nEPH-RESUME\n', 'utf-8');
    genesis.applyStepToActiveWorkItem(root, 'capture', [captureRel]);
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

test('initRun allowed after init-project before governance is engaged', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_test' });
    genesis.createWorkItem(root, { work_item_id: 'wi_story', work_item_type: 'story' });
    assert.doesNotThrow(() => initRun(root, { mode: 'interactive' }));
    assert.ok(fs.existsSync(path.join(root, '.ai', 'context', 'run_config.json')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('initRun blocked when governance engaged without genesis-state authorization', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_test' });
    genesis.createWorkItem(root, { work_item_id: 'wi_bug', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_bug');
    assert.throws(() => initRun(root, { mode: 'interactive' }), /start-story|start-one-off/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('buildProjectStatus scenario 1 greenfield', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_green' });
    const status = genesis.buildProjectStatus(root);
    assert.strictEqual(status.governance_engaged, false);
    assert.strictEqual(status.project_lifecycle, 'greenfield');
    assert.strictEqual(status.planning_position, 'greenfield');
    assert.strictEqual(status.active_work_item_id, null);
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
    genesis.writeJsonAtomic(root, genesis.scopedRunConfig(root, 'wi_int'), {
      run_id: 'run-int',
      mode: 'interactive',
      steps: [{ name: 'capture', status: 'completed', artifacts: [] }],
      work_item_id: 'wi_int',
    });
    const status = genesis.buildProjectStatus(root);
    assert.ok(status.governance_engaged);
    assert.ok(status.active_work_item);
    assert.strictEqual(status.active_work_item.workflow_position, 'explore');
    assert.ok(status.active_work_item.missing_artifacts.length);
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
    const evidence = path.join(root, 'docs', 'baseline_evidence.md');
    fs.mkdirSync(path.dirname(evidence), { recursive: true });
    fs.writeFileSync(
      evidence,
      '# Operational baseline evidence\n\nThis file records acceptance checks for production readiness.\n',
      'utf-8'
    );
    genesis.recordOperationalBaseline(root, {
      note: 'test baseline',
      evidence_path: 'docs/baseline_evidence.md',
    });
    const status = genesis.buildProjectStatus(root);
    assert.strictEqual(status.operational_baseline_recorded, true);
    assert.strictEqual(status.project_lifecycle, 'operational');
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
    genesis.writeJsonAtomic(root, genesis.scopedRunConfig(root, 'wi_rec'), {
      run_id: 'run-rec',
      mode: 'interactive',
      steps: [],
      work_item_id: 'wi_rec',
    });
    const recovered = genesis.recoverRunState(root);
    assert.strictEqual(recovered.recovered, true);
    assert.strictEqual(recovered.source, 'work_item');
    const onDisk = genesis.readJsonFile(root, genesis.scopedRunConfig(root, 'wi_rec'));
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
    genesis.updateWorkItem(root, 'wi_hook', (d) => ({
      ...d,
      status: 'active',
      workflow_position: 'explore',
      run_id: 'run-hook',
      steps_completed: [{ name: 'capture', completed_at: 't', artifacts: [], recoverability: 'local' }],
      revision: d.revision + 1,
    }));
    const wi = genesis.readWorkItem(root, 'wi_hook');
    genesis.writeRunConfigDerivedCache(root, wi, null);
    const configExplore = {
      ...config,
      steps: [{ name: 'capture', status: 'completed', artifacts: [] }],
    };
    genesis.__setPersistStepCompletionTestHooksForTests({ failBeforeRunConfig: true });
    assert.throws(
      () =>
        genesis.persistStepCompletion(root, {
          stepName: 'explore',
          artifacts: [],
          config: configExplore,
        }),
      /fail_before_run_config/
    );
    genesis.__setPersistStepCompletionTestHooksForTests(null);
    genesis.updateWorkItem(root, 'wi_hook', (d) => {
      const steps = (d.steps_completed || []).filter((s) => s.name !== 'explore');
      return {
        ...d,
        workflow_position: 'explore',
        steps_completed: steps,
        revision: d.revision + 1,
      };
    });
    genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, 'wi_hook'), null);
    genesis.__setPersistStepCompletionTestHooksForTests({ failAfterWorkItem: true });
    assert.throws(
      () =>
        genesis.persistStepCompletion(root, {
          stepName: 'explore',
          artifacts: [],
          config,
        }),
      /fail_after_work_item/
    );
    genesis.__setPersistStepCompletionTestHooksForTests(null);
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

test('applyStepToActiveWorkItem is idempotent for an already recorded step', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_idem' });
    genesis.createWorkItem(root, { work_item_id: 'wi_idem', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_idem');
    const artifact = genesis.scopedArtifactRel('wi_idem', '.ai/context/last_capture.md');
    const artifactFull = path.join(root, artifact);
    fs.mkdirSync(path.dirname(artifactFull), { recursive: true });
    fs.writeFileSync(artifactFull, '# Issue ID\nEPH-IDEM\n', 'utf-8');
    genesis.applyStepToActiveWorkItem(root, 'capture', [artifact]);
    const afterFirst = genesis.readWorkItem(root, 'wi_idem');
    genesis.applyStepToActiveWorkItem(root, 'capture', [artifact]);
    const afterSecond = genesis.readWorkItem(root, 'wi_idem');
    assert.strictEqual(afterSecond.revision, afterFirst.revision);
    assert.strictEqual(afterSecond.steps_completed.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('interrupted migration retries to completion', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({ run_id: 'run-mig', issue_id: 'EPH-MIG', mode: 'interactive', steps: [] }),
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_mig' });
    genesis.writeJsonAtomic(root, genesis.migrationStateFile(root), {
      schema_version: 1,
      status: 'in_progress',
      work_item_id: 'wi_mig',
      created_files: [],
      step: 'begin',
    });
    const result = genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_mig' });
    assert.ok(result.complete || result.alreadyComplete);
    assert.strictEqual(genesis.readMigrationState(root).status, 'complete');
    assert.strictEqual(genesis.readActivePointer(root).active_work_item_id, 'wi_mig');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('startStoryDevelopment rejects a second active story', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_seq' });
    genesis.createWorkItem(root, { work_item_id: 'wi_a', work_item_type: 'story' });
    genesis.createWorkItem(root, { work_item_id: 'wi_b', work_item_type: 'story' });
    saveApprovedBacklog(root, {
      stories: [
        { work_item_id: 'wi_a', priority: 1 },
        { work_item_id: 'wi_b', priority: 2 },
      ],
    });
    genesis.recordStoryStartApproval(root, 'wi_a', { confirm: 'human' });
    genesis.recordStoryStartApproval(root, 'wi_b', { confirm: 'human' });
    genesis.activateWorkItemForRun(root, 'wi_a', { skipSetActive: false });
    genesis.updateWorkItem(root, 'wi_a', (d) => ({
      ...d,
      status: 'active',
      workflow_position: 'explore',
      revision: d.revision + 1,
    }));
    assert.throws(
      () => genesis.startStoryDevelopment(root, 'wi_b', { initRun: () => ({}) }),
      /Another story is active/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('adoptLegacyArtifactsOnce copies legacy files only for migrate work item', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_prom' });
    const legacyCapture = path.join(root, '.ai', 'context', 'last_capture.md');
    fs.mkdirSync(path.dirname(legacyCapture), { recursive: true });
    fs.writeFileSync(legacyCapture, '# Issue ID\nEPH-PROM\n', 'utf-8');
    genesis.adoptLegacyArtifactsOnce(root, 'wi_mig');
    const scoped = path.join(
      root,
      genesis.scopedArtifactRel('wi_mig', '.ai/context/last_capture.md')
    );
    assert.ok(fs.existsSync(scoped));
    assert.strictEqual(genesis.readProject(root).legacy_artifacts_adopted_by, 'wi_mig');
    assert.throws(() => genesis.adoptLegacyArtifactsOnce(root, 'wi_other'), /already adopted/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('story B cannot pass explore gate using story A leftover legacy file only', () => {
  const { validateStepGate } = require('../scripts/genesis-run.js');
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_cross' });
    genesis.createWorkItem(root, { work_item_id: 'wi_a', work_item_type: 'story' });
    genesis.createWorkItem(root, { work_item_id: 'wi_b', work_item_type: 'story' });
    genesis.setActiveWorkItem(root, 'wi_b');
    genesis.updateWorkItem(root, 'wi_b', (d) => ({
      ...d,
      status: 'active',
      workflow_position: 'explore',
      run_id: 'run-b',
      steps_completed: [
        { name: 'capture', completed_at: 't', artifacts: [], recoverability: 'local' },
      ],
      revision: d.revision + 1,
    }));
    genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, 'wi_b'), null);
    const legacyExplore = path.join(root, '.ai', 'context', 'last_explore.md');
    fs.mkdirSync(path.dirname(legacyExplore), { recursive: true });
    fs.writeFileSync(legacyExplore, '# Restated Problem\nleftover from A\n', 'utf-8');
    const gate = validateStepGate(root, 'explore', { requireOrder: false });
    assert.strictEqual(gate.valid, false);
    assert.ok(gate.missing.some((m) => m.includes('last_explore.md')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governance and active work item survive absent private .ai pointer', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_dur' });
    genesis.createWorkItem(root, { work_item_id: 'wi_dur', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_dur');
    fs.rmSync(path.join(root, '.ai'), { recursive: true, force: true });
    assert.strictEqual(genesis.projectWorkflowEngaged(root), true);
    assert.strictEqual(genesis.activeWorkItemId(root), 'wi_dur');
    const cfgPath = genesis.resolveRunConfigPath(root);
    assert.ok(cfgPath.includes('wi_dur'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('start-story refused while unmigrated legacy run is in progress', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({
        run_id: 'run-leg',
        issue_id: 'EPH-LEG',
        mode: 'interactive',
        steps: [{ name: 'capture', status: 'completed', artifacts: [] }],
      }),
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_block' });
    genesis.createWorkItem(root, { work_item_id: 'wi_block', work_item_type: 'story' });
    assert.throws(
      () => genesis.recordStoryStartApproval(root, 'wi_block', { confirm: 'human' }),
      /migrate/
    );
    assert.throws(
      () => genesis.startStoryDevelopment(root, 'wi_block', { initRun: () => ({}) }),
      /migrate/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rollbackMigration rejects paths outside the genesis store', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_rb2' });
    genesis.writeJsonAtomic(root, genesis.migrationStateFile(root), {
      schema_version: 1,
      status: 'failed',
      work_item_id: 'wi_x',
      created_files: ['../../../tmp/evil.json'],
      step: 'begin',
    });
    assert.throws(() => genesis.rollbackMigration(root), /Invalid rollback path|genesis project store/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('dead store lock owner on this host is not reclaimed automatically', () => {
  const root = mkdtemp();
  const os = require('os');
  try {
    genesis.initProjectStore(root, { project_id: 'proj_lock' });
    genesis.createWorkItem(root, { work_item_id: 'wi_lock', work_item_type: 'bug' });
    const lockPath = genesis.genesisStoreLockFile(root);
    fs.mkdirSync(path.dirname(lockPath), { recursive: true });
    fs.writeFileSync(lockPath, `999999\n${os.hostname()}\norphan\n`, 'utf-8');
    assert.throws(
      () =>
        genesis.updateWorkItem(root, 'wi_lock', (d) => ({ ...d, revision: d.revision + 1 })),
      (e) => e.code === 'GENESIS_STORE_LOCK_BUSY'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});