'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const { fork, spawn } = require('child_process');

const genesis = require('../lib/genesis-test-only-api.js');
const run = require('./genesis-run.js');
const { saveApprovedBacklog } = require('../tests/fixtures/approved-backlog.js');
const genesisLibPath = path.join(__dirname, '..', 'lib', 'genesis-state.js');
const sleepChild = path.join(__dirname, 'genesis-run-test-sleep-child.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-run-test-fin-'));
}

function seedLegacy(root) {
  fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
  fs.writeFileSync(
    path.join(root, '.ai', 'context', 'run_config.json'),
    JSON.stringify({
      run_id: 'run-leg',
      issue_id: 'EPH-LEG',
      mode: 'interactive',
      steps: [{ name: 'postmortem', completed_at: 't', artifacts: [] }],
    }),
    'utf-8'
  );
  fs.writeFileSync(
    path.join(root, '.ai', 'context', 'last_capture.md'),
    '# Issue ID\nEPH-LEG\n',
    'utf-8'
  );
}

const STEPS_BEFORE_QA = [
  'capture',
  'explore',
  'design_decisions',
  'create_plan',
  'pre_implementation_checklist',
  'code_review',
];

function resetActiveForQaRuns(root, wiId) {
  const steps_completed = STEPS_BEFORE_QA.map((name) => ({
    name,
    completed_at: '2020-01-01T00:00:00.000Z',
    artifacts: [],
    artifact_content_hashes: {},
    recoverability: 'local',
  }));
  genesis.updateWorkItem(root, wiId, (d) => ({
    ...d,
    run_id: 'run-fin',
    status: 'active',
    workflow_position: 'qa',
    delivery_outcome: null,
    qa_latest_generation: d.qa_latest_generation ?? 0,
    steps_completed,
    revision: d.revision + 1,
  }));
  genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, wiId), null);
}

function engage(root, wiId) {
  seedLegacy(root);
  genesis.initProjectStore(root, { project_id: 'proj_fin' });
  genesis.migrateLegacyRunConfig(root, { work_item_id: wiId });
  saveApprovedBacklog(root, { stories: [{ work_item_id: wiId, priority: 1 }] });
  genesis.recordStoryStartApproval(root, wiId, { confirm: 'human', mode: 'interactive' });
  resetActiveForQaRuns(root, wiId);
}

function prepLocked(root, options = { attempt: 1, testCommand: 'npm test' }) {
  return genesis.withGenesisStoreLock(root, () => run.prepareRunTests(root, options));
}

function mockPrepExecute(root, overrides = {}) {
  const prep = prepLocked(root);
  const prepMerged = { ...prep, ...overrides };
  const executed = { exitCode: 0, output: 'ok\n' };
  return { prep: prepMerged, executed };
}

test('governed test finalize rejects halt during npm test', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_halt');
    const { prep, executed } = mockPrepExecute(root);
    genesis.updateWorkItem(root, 'wi_halt', (d) => ({
      ...d,
      halted: true,
      halt_step: 'qa',
      halt_reason: 'stop',
      revision: d.revision + 1,
    }));
    assert.throws(
      () => run.finalizeRunTests(root, { remediationAttempted: false }, prep, executed),
      /halted/
    );
    const qaRel = genesis.artifactWritePath(root, 'qa');
    assert.ok(!fs.existsSync(path.join(root, qaRel)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed test finalize rejects closed work item', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_close');
    const { prep, executed } = mockPrepExecute(root);
    genesis.updateWorkItem(root, 'wi_close', (d) => ({
      ...d,
      status: 'completed',
      revision: d.revision + 1,
    }));
    assert.throws(
      () => run.finalizeRunTests(root, { remediationAttempted: false }, prep, executed),
      /closed/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed test finalize rejects new run id on same work item', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_newrun');
    const { prep, executed } = mockPrepExecute(root);
    genesis.updateWorkItem(root, 'wi_newrun', (d) => ({
      ...d,
      run_id: 'run-other',
      revision: d.revision + 1,
    }));
    assert.throws(
      () => run.finalizeRunTests(root, { remediationAttempted: false }, prep, executed),
      /Run id changed/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed test finalize merges attempts instead of dropping prior results', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_merge');
    const qaRel = genesis.artifactWritePath(root, 'qa');
    const qaPath = path.join(root, qaRel);
    fs.mkdirSync(path.dirname(qaPath), { recursive: true });
    fs.writeFileSync(
      qaPath,
      JSON.stringify({
        command: 'npm test',
        attempts: [{ attempt: 1, exit_code: 1, passed: false, log_file: 'old.log' }],
        remediation_attempted: false,
        final_passed: false,
      }),
      'utf-8'
    );
    const prep = prepLocked(root, { attempt: 2, testCommand: 'npm test' });
    const executed = { exitCode: 0, output: 'pass\n' };
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, { remediationAttempted: false }, prep, executed)
    );
    const saved = JSON.parse(fs.readFileSync(qaPath, 'utf-8'));
    assert.strictEqual(saved.attempts.length, 2);
    assert.strictEqual(saved.attempts[0].attempt, 1);
    assert.strictEqual(saved.final_passed, true);
    assert.strictEqual(path.basename(saved.attempts[1].log_file), 'test_run.log');
    assert.ok(fs.existsSync(path.join(root, saved.attempts[1].log_file)));
    assert.ok(saved.attempts[1].log_file.includes('qa_exec_'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed test finalize rejects revision change during npm test', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_rev');
    const prep = prepLocked(root);
    genesis.updateWorkItem(root, 'wi_rev', (d) => ({ ...d, revision: d.revision + 1 }));
    const executed = { exitCode: 0, output: 'ok\n' };
    assert.throws(
      () => run.finalizeRunTests(root, {}, prep, executed),
      /revision changed/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function finalizeWithoutNpm(root, prepOverrides = {}) {
  const prep = { ...prepLocked(root), ...prepOverrides };
  const executed = { exitCode: 0, output: 'ok\n' };
  genesis.withGenesisStoreLock(root, () =>
    run.finalizeRunTests(root, { remediationAttempted: false }, prep, executed)
  );
  return prep;
}

test('governed test finalize allows missing run_id and missing scoped run_config cache', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_no_run' });
    genesis.createWorkItem(root, { work_item_id: 'wi_bug', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_bug');
    genesis.updateWorkItem(root, 'wi_bug', (d) => ({
      ...d,
      status: 'active',
      revision: d.revision + 1,
    }));
    const cfg = genesis.scopedRunConfig(root, 'wi_bug');
    try {
      fs.rmSync(cfg, { force: true });
    } catch {
      /* */
    }
    finalizeWithoutNpm(root);
    const qaRel = genesis.artifactWritePath(root, 'qa');
    assert.ok(fs.existsSync(path.join(root, qaRel)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed test finalize allows migrated legacy with no run_id after cache removed', () => {
  const root = mkdtemp();
  try {
    seedLegacy(root);
    const leg = JSON.parse(fs.readFileSync(path.join(root, '.ai/context/run_config.json'), 'utf-8'));
    delete leg.run_id;
    fs.writeFileSync(
      path.join(root, '.ai/context/run_config.json'),
      JSON.stringify(leg),
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_mig_norun' });
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_q' });
    genesis.setActiveWorkItem(root, 'wi_q');
    resetActiveForQaRuns(root, 'wi_q');
    ensureGovernedStoryCanRunQa(root, 'wi_q');
    const cfg = genesis.scopedRunConfig(root, 'wi_q');
    fs.rmSync(cfg, { force: true });
    finalizeWithoutNpm(root);
    assert.ok(fs.existsSync(path.join(root, genesis.artifactWritePath(root, 'qa'))));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed test finalize still checks persisted scoped run_config run_id', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_persist');
    const cfgPath = genesis.scopedRunConfig(root, 'wi_persist');
    const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
    cfg.run_id = 'run-persist';
    fs.writeFileSync(cfgPath, JSON.stringify(cfg), 'utf-8');
    const prep = prepLocked(root);
    cfg.run_id = 'run-changed';
    fs.writeFileSync(cfgPath, JSON.stringify(cfg), 'utf-8');
    const executed = { exitCode: 0, output: 'x' };
    assert.throws(
      () => run.finalizeRunTests(root, {}, prep, executed),
      /Persisted run config run id changed/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed test finalize rejects active work item switch', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_a');
    genesis.createWorkItem(root, { work_item_id: 'wi_b', work_item_type: 'bug' });
    const prep = prepLocked(root);
    genesis.setActiveWorkItem(root, 'wi_b');
    const executed = { exitCode: 0, output: 'x' };
    assert.throws(
      () => run.finalizeRunTests(root, {}, prep, executed),
      /Active work item changed/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('concurrent governed QA prepares get distinct generations and evidence dirs', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_overlap');
    const prep1 = prepLocked(root, { attempt: 1 });
    const prep2 = prepLocked(root, { attempt: 2 });
    assert.notStrictEqual(prep1.qaExecution.executionId, prep2.qaExecution.executionId);
    assert.ok(prep2.qaExecution.generation > prep1.qaExecution.generation);
    assert.notStrictEqual(prep1.evidenceDirRel, prep2.evidenceDirRel);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('older QA execution cannot supersede newer authoritative result (B finishes failed, A passes)', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_ab');
    const prepA = prepLocked(root, { attempt: 1 });
    const prepB = prepLocked(root, { attempt: 2 });
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prepB, { exitCode: 1, output: 'fail b\n' })
    );
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prepA, { exitCode: 0, output: 'pass a\n' })
    );
    const qaRel = genesis.artifactWritePath(root, 'qa');
    const authoritative = JSON.parse(fs.readFileSync(path.join(root, qaRel), 'utf-8'));
    assert.strictEqual(authoritative.final_passed, false);
    assert.strictEqual(authoritative.published_generation, prepB.qaExecution.generation);
    const aSaved = JSON.parse(
      fs.readFileSync(path.join(root, prepA.evidenceDirRel, 'test_results.json'), 'utf-8')
    );
    assert.strictEqual(aSaved.superseded, true);
    assert.strictEqual(aSaved.final_passed, true);
    assert.ok(fs.existsSync(path.join(root, prepA.evidenceDirRel, 'test_run.log')));
    assert.ok(fs.existsSync(path.join(root, prepB.evidenceDirRel, 'test_results.json')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('newest QA execution left unfinished leaves QA incomplete even when an older passed', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_incomplete');
    const prepOld = prepLocked(root);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prepOld, { exitCode: 0, output: 'old pass\n' })
    );
    prepLocked(root, { attempt: 2 });
    const effective = genesis.readEffectiveQaResults(root, 'wi_incomplete');
    assert.strictEqual(effective.qa_incomplete, true);
    assert.strictEqual(effective.final_passed, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('governed QA finalize refused when work item halted', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_fin_marker');
    const prep = prepLocked(root);
    genesis.updateWorkItem(root, 'wi_fin_marker', (d) => ({
      ...d,
      halted: true,
      halt_step: 'qa',
      halt_reason: 'x',
      revision: d.revision + 1,
    }));
    assert.throws(
      () =>
        genesis.withGenesisStoreLock(root, () =>
          run.finalizeRunTests(root, {}, prep, { exitCode: 0, output: '' })
        ),
      /halted/
    );
    const qaRel = genesis.artifactWritePath(root, 'qa');
    assert.ok(!fs.existsSync(path.join(root, qaRel)));
    assert.ok(!fs.existsSync(path.join(root, prep.evidenceDirRel, 'test_run.log')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('overlapping governed QA runs keep distinct evidence paths', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_paths');
    const prep1 = prepLocked(root, { attempt: 1 });
    const prep2 = prepLocked(root, { attempt: 2 });
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep2, { exitCode: 0, output: 'winner\n' })
    );
    const qaRel = genesis.artifactWritePath(root, 'qa');
    const saved = JSON.parse(fs.readFileSync(path.join(root, qaRel), 'utf-8'));
    assert.strictEqual(saved.final_passed, true);
    assert.ok(fs.existsSync(path.join(root, prep1.evidenceDirRel)));
    assert.ok(fs.existsSync(path.join(root, prep2.evidenceDirRel, 'test_run.log')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function engageThroughCodeReview(root, wiId) {
  engage(root, wiId);
}

test('R9 B1: after QA step complete, interrupted newer generation blocks postmortem and dependents', () => {
  const root = mkdtemp();
  try {
    engageThroughCodeReview(root, 'wi_a');
    genesis.createWorkItem(root, {
      work_item_id: 'wi_b',
      work_item_type: 'story',
      depends_on: ['wi_a'],
    });
    const prep1 = prepLocked(root, { attempt: 1 });
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep1, { exitCode: 0, output: 'gen1 pass\n' })
    );
    const qaRel = genesis.artifactWritePath(root, 'qa');
    genesis.completeGovernedStep(root, {
      stepName: 'qa',
      gateArtifacts: [qaRel],
      skipGateCheck: false,
    });
    genesis.withGenesisStoreLock(root, () =>
      genesis.reserveGovernedQaExecution(root, 'wi_a')
    );
    const postRel = genesis.scopedArtifactRel('wi_a', '.ai/context/postmortem.md');
    const closureRel = genesis.scopedArtifactRel('wi_a', '.ai/context/closure_EPH-A.md');
    for (const rel of [postRel, closureRel]) {
      const full = path.join(root, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, '# Notes\n\nEnough content for gate.\n', 'utf-8');
    }
    assert.throws(
      () => genesis.validateGovernedStepGateContent(root, 'postmortem', [postRel, closureRel]),
      /incomplete/i
    );
    assert.throws(
      () => genesis.resolveDeliveryOutcome(null, root, 'wi_a'),
      /complete QA evidence/i
    );
    assert.throws(
      () => genesis.assertStoryDependenciesMet(root, 'wi_b'),
      /Dependency not satisfied: wi_a/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R9 B2: stale QA finalize refused after rollback, remigrate, and newer failed run', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_mig');
    const prepOld = prepLocked(root);
    genesis.rollbackMigration(root, { force: true });
    seedLegacy(root);
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_mig' });
    genesis.setActiveWorkItem(root, 'wi_mig');
    const steps_completed = STEPS_BEFORE_QA.map((name) => ({
      name,
      completed_at: '2020-01-01T00:00:00.000Z',
      artifacts: [],
      artifact_content_hashes: {},
      recoverability: 'local',
    }));
    genesis.updateWorkItem(root, 'wi_mig', (d) => ({
      ...d,
      status: 'active',
      workflow_position: 'qa',
      delivery_outcome: null,
      steps_completed,
      qa_latest_generation: 0,
      qa_execution_id: null,
      run_id: 'run-fin',
      revision: d.revision + 1,
    }));
    genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, 'wi_mig'), null);
    const prepNew = prepLocked(root, { attempt: 1 });
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prepNew, { exitCode: 1, output: 'new fail\n' })
    );
    const staleOut = genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prepOld, { exitCode: 0, output: 'stale pass\n' })
    );
    assert.strictEqual(staleOut.publishRefused, true);
    assert.ok(fs.existsSync(path.join(root, prepOld.evidenceDirRel, 'test_results.json')));
    const effective = genesis.readEffectiveQaResults(root, 'wi_mig');
    assert.strictEqual(effective.final_passed, false);
    assert.strictEqual(effective.published_generation, prepNew.qaExecution.generation);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R9 S3: postmortem refused while newest QA run is incomplete', () => {
  const root = mkdtemp();
  try {
    engageThroughCodeReview(root, 'wi_s3');
    const prep1 = prepLocked(root);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep1, { exitCode: 0, output: 'pass\n' })
    );
    prepLocked(root, { attempt: 2 });
    const postRel = genesis.scopedArtifactRel('wi_s3', '.ai/context/postmortem.md');
    const closureRel = genesis.scopedArtifactRel('wi_s3', '.ai/context/closure_EPH-S3.md');
    for (const rel of [postRel, closureRel]) {
      const full = path.join(root, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, '# Notes\n\nEnough content for gate.\n', 'utf-8');
    }
    assert.throws(
      () =>
        genesis.completeGovernedStep(root, {
          stepName: 'postmortem',
          gateArtifacts: [postRel, closureRel],
          skipGateCheck: false,
        }),
      /incomplete/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R9 S4: validate-gate qa invalid when newest run is unfinished', () => {
  const root = mkdtemp();
  try {
    engageThroughCodeReview(root, 'wi_gate');
    const prep1 = prepLocked(root);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep1, { exitCode: 0, output: 'pass\n' })
    );
    prepLocked(root, { attempt: 2 });
    const gate = run.validateStepGate(root, 'qa', { requireOrder: false });
    assert.strictEqual(gate.valid, false);
    assert.ok(gate.missing.some((m) => /newest test run/i.test(m)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R9 S4: governed qa gate content rejects stale pass when newer run is unfinished', () => {
  const root = mkdtemp();
  try {
    engageThroughCodeReview(root, 'wi_step_qa');
    const prep1 = prepLocked(root);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep1, { exitCode: 0, output: 'pass\n' })
    );
    prepLocked(root, { attempt: 2 });
    const qaRel = genesis.artifactWritePath(root, 'qa');
    assert.throws(
      () => genesis.validateGovernedStepGateContent(root, 'qa', [qaRel]),
      /newest test run to finish and pass/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R9 S5: new test run refused after QA step is complete', () => {
  const root = mkdtemp();
  try {
    engageThroughCodeReview(root, 'wi_s5');
    const prep1 = prepLocked(root);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep1, { exitCode: 0, output: 'pass\n' })
    );
    const qaRel = genesis.artifactWritePath(root, 'qa');
    genesis.completeGovernedStep(root, {
      stepName: 'qa',
      gateArtifacts: [qaRel],
      skipGateCheck: false,
    });
    assert.throws(
      () => prepLocked(root, { attempt: 2 }),
      /QA step is already complete/
    );
    assert.throws(
      () =>
        genesis.assertGovernedMutationAllowed(root, { kind: 'test', workItemId: 'wi_s5' }),
      /refused/
    );
    const wi = genesis.readWorkItem(root, 'wi_s5');
    assert.strictEqual(wi.qa_latest_generation, prep1.qaExecution.generation);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function installTestPackage(root, testScript) {
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify(
      { name: 'pg-qa-test-harness', version: '1.0.0', private: true, scripts: { test: testScript } },
      null,
      2
    )
  );
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('R10: nested store write during npm test succeeds without holding store lock', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_active');
    const acquireScript = path.join(root, 'acquire-lock-during-test.js');
    fs.writeFileSync(
      acquireScript,
      `'use strict';
const fs = require('fs');
const path = require('path');
const g = require(${JSON.stringify(genesisLibPath)});
const root = ${JSON.stringify(root)};
const handle = g.__tryAcquireGenesisStoreLockForTests(root, 5);
fs.writeFileSync(path.join(root, '.lock_acquired_marker'), '1');
g.__releaseGenesisStoreLockForTests(root, handle);
`
    );
    installTestPackage(root, 'node acquire-lock-during-test.js');
    run.runTests(root);
    assert.ok(fs.existsSync(path.join(root, '.lock_acquired_marker')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R10: second governed test prepare during a running npm test completes and newest counts', async () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_overlap_run');
    installTestPackage(root, 'node -e "setTimeout(() => process.exit(0), 800)"');
    const prep1 = prepLocked(root);
    const npmChild = spawn('npm', ['test'], { cwd: root, stdio: 'ignore', shell: false });
    await sleepMs(120);
    const prep2 = prepLocked(root, { attempt: 2 });
    await new Promise((resolve, reject) => {
      npmChild.on('exit', () => resolve());
      npmChild.on('error', reject);
    });
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep1, { exitCode: 0, output: 'first\n' })
    );
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep2, { exitCode: 0, output: 'second\n' })
    );
    const qaRel = genesis.artifactWritePath(root, 'qa');
    const authoritative = JSON.parse(fs.readFileSync(path.join(root, qaRel), 'utf-8'));
    assert.strictEqual(authoritative.published_generation, prep2.qaExecution.generation);
    const aEvidence = JSON.parse(
      fs.readFileSync(path.join(root, prep1.evidenceDirRel, 'test_results.json'), 'utf-8')
    );
    assert.strictEqual(aEvidence.superseded, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R10: SIGKILL during npm test leaves no store lock file', async () => {
  const root = mkdtemp();
  const lockPath = path.join(root, '.genesis/project/.store.lock');
  try {
    engage(root, 'wi_sigkill');
    installTestPackage(root, 'node -e "setTimeout(() => {}, 120000)"');
    const child = fork(sleepChild, [root], { stdio: 'ignore' });
    await sleepMs(400);
    child.kill('SIGKILL');
    await sleepMs(200);
    assert.ok(!fs.existsSync(lockPath));
  } finally {
    try {
      fs.rmSync(root, { recursive: true, force: true });
    } catch {
      /* */
    }
  }
});

test('R10: finalize refuses missing caller execution id but keeps evidence', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_noid');
    const prep = prepLocked(root);
    const noId = {
      ...prep,
      qaExecution: { ...prep.qaExecution, executionId: null },
    };
    const out = genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, noId, { exitCode: 0, output: 'orphan\n' })
    );
    assert.strictEqual(out.publishRefused, true);
    assert.strictEqual(out.publishRefusedMessage, run.QA_GOVERNED_RESERVATION_MISSING_MSG);
    const qaRel = genesis.artifactWritePath(root, 'qa');
    assert.ok(!fs.existsSync(path.join(root, qaRel)));
    assert.ok(fs.existsSync(path.join(root, prep.evidenceDirRel, 'test_run.log')));
    assert.ok(!fs.existsSync(path.join(root, prep.evidenceDirRel, 'test_results.json')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R10: finalize refuses when work item qa_execution_id was cleared but keeps evidence', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_clr');
    const prep = prepLocked(root);
    const wiClr = genesis.readWorkItem(root, 'wi_clr');
    genesis.writeWorkItem(root, { ...wiClr, qa_execution_id: null });
    const out = genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep, { exitCode: 0, output: 'cleared\n' })
    );
    assert.strictEqual(out.publishRefused, true);
    assert.ok(fs.existsSync(path.join(root, prep.evidenceDirRel, 'test_run.log')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R10: second finalize of the same execution after publish is refused', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_dupfin');
    const prep = prepLocked(root);
    const executed = { exitCode: 0, output: 'once\n' };
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep, executed)
    );
    assert.throws(
      () =>
        genesis.withGenesisStoreLock(root, () =>
          run.finalizeRunTests(root, {}, prep, executed)
        ),
      /already recorded/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R10: completeGovernedStep qa on incomplete newest generation uses QA incomplete message', () => {
  const root = mkdtemp();
  try {
    engageThroughCodeReview(root, 'wi_qa_msg');
    const prep1 = prepLocked(root);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep1, { exitCode: 0, output: 'pass\n' })
    );
    prepLocked(root, { attempt: 2 });
    const qaRel = genesis.artifactWritePath(root, 'qa');
    assert.throws(
      () =>
        genesis.completeGovernedStep(root, {
          stepName: 'qa',
          gateArtifacts: [qaRel],
          skipGateCheck: false,
        }),
      /newest test run to finish and pass/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R11: publication refused when both qa reservation fields cleared on work item', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_pub_both');
    const prep = prepLocked(root);
    genesis.writeWorkItem(root, {
      ...genesis.readWorkItem(root, 'wi_pub_both'),
      qa_execution_id: null,
      qa_latest_generation: undefined,
    });
    const wi = genesis.readWorkItem(root, 'wi_pub_both');
    assert.strictEqual(run.governedQaMayPublishAuthoritative(genesis, root, wi, prep), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R11: publication refused when only qa_execution_id cleared', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_pub_id');
    const prep = prepLocked(root);
    const wi0 = genesis.readWorkItem(root, 'wi_pub_id');
    genesis.writeWorkItem(root, { ...wi0, qa_execution_id: null });
    const wi = genesis.readWorkItem(root, 'wi_pub_id');
    assert.strictEqual(run.governedQaMayPublishAuthoritative(genesis, root, wi, prep), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R11: publication refused when only qa_latest_generation cleared', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_pub_gen');
    const prep = prepLocked(root);
    const wi0 = genesis.readWorkItem(root, 'wi_pub_gen');
    delete wi0.qa_latest_generation;
    genesis.writeWorkItem(root, wi0);
    const wi = genesis.readWorkItem(root, 'wi_pub_gen');
    assert.strictEqual(run.governedQaMayPublishAuthoritative(genesis, root, wi, prep), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R11: publication refused on generation mismatch', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_pub_gm');
    const prep1 = prepLocked(root);
    const prep2 = prepLocked(root, { attempt: 2 });
    const wi = genesis.readWorkItem(root, 'wi_pub_gm');
    assert.strictEqual(
      run.governedQaMayPublishAuthoritative(genesis, root, wi, prep1),
      false
    );
    assert.strictEqual(
      run.governedQaMayPublishAuthoritative(genesis, root, wi, prep2),
      true
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R11: publication refused on execution id mismatch', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_pub_im');
    const prep = prepLocked(root);
    const wi = genesis.readWorkItem(root, 'wi_pub_im');
    genesis.writeWorkItem(root, {
      ...wi,
      qa_execution_id: '00000000-0000-4000-8000-000000000001',
    });
    const wiBad = genesis.readWorkItem(root, 'wi_pub_im');
    assert.strictEqual(run.governedQaMayPublishAuthoritative(genesis, root, wiBad, prep), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R11: second finalize does not overwrite immutable evidence', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_immut');
    const prep = prepLocked(root);
    const good = { exitCode: 0, output: 'GOOD_LOG_BYTES\n' };
    genesis.withGenesisStoreLock(root, () => run.finalizeRunTests(root, {}, prep, good));
    const logPath = path.join(root, prep.evidenceDirRel, 'test_run.log');
    const beforeLog = fs.readFileSync(logPath);
    const beforeResults = fs.readFileSync(
      path.join(root, prep.evidenceDirRel, 'test_results.json'),
      'utf-8'
    );
    assert.throws(
      () =>
        genesis.withGenesisStoreLock(root, () =>
          run.finalizeRunTests(root, {}, prep, { exitCode: 1, output: 'BAD\n' })
        ),
      /already recorded/i
    );
    assert.deepStrictEqual(fs.readFileSync(logPath), beforeLog);
    assert.strictEqual(
      fs.readFileSync(path.join(root, prep.evidenceDirRel, 'test_results.json'), 'utf-8'),
      beforeResults
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R11: stale passing finalize resolves to nonzero exit code', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_exit_stale');
    const prep1 = prepLocked(root);
    const prep2 = prepLocked(root, { attempt: 2 });
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep2, { exitCode: 1, output: 'newer\n' })
    );
    const out = genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep1, { exitCode: 0, output: 'stale pass\n' })
    );
    assert.strictEqual(out.passed, true);
    assert.strictEqual(out.publishRefused, true);
    assert.strictEqual(run.resolveRunTestsProcessExitCode(out), 1);
    assert.strictEqual(out.publishRefusedMessage, run.QA_RUN_NO_LONGER_CURRENT_MSG);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R11: double finalize resolves to nonzero exit via thrown error', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_exit_dup');
    const prep = prepLocked(root);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep, { exitCode: 0, output: 'ok\n' })
    );
    let threw = false;
    try {
      genesis.withGenesisStoreLock(root, () =>
        run.finalizeRunTests(root, {}, prep, { exitCode: 0, output: 'ok\n' })
      );
    } catch (err) {
      threw = true;
      assert.match(err.message, /already recorded/i);
    }
    assert.ok(threw);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R11: status progression hints finish QA when newest run is incomplete', () => {
  const root = mkdtemp();
  try {
    engageThroughCodeReview(root, 'wi_stat_qa');
    genesis.updateWorkItem(root, 'wi_stat_qa', (d) => ({
      ...d,
      workflow_position: 'qa',
      revision: d.revision + 1,
    }));
    genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, 'wi_stat_qa'), null);
    const prep1 = prepLocked(root);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep1, { exitCode: 0, output: 'pass\n' })
    );
    prepLocked(root, { attempt: 2 });
    const status = genesis.buildProjectStatus(root);
    assert.ok(status.active_work_item);
    assert.match(status.active_work_item.progression_hint, /finish QA/i);
    assert.strictEqual(status.active_work_item.workflow_next_step, 'qa');
    assert.notStrictEqual(status.active_work_item.workflow_next_step, 'postmortem');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R12: rollback and remigrate leaves stale authoritative QA ineffective', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_q');
    const prep1 = prepLocked(root, { attempt: 1 });
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep1, { exitCode: 0, output: 'gen1 pass\n' })
    );
    prepLocked(root, { attempt: 2 });
    genesis.rollbackMigration(root, { force: true });
    seedLegacy(root);
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_q' });
    genesis.setActiveWorkItem(root, 'wi_q');
    const steps_completed = STEPS_BEFORE_QA.map((name) => ({
      name,
      completed_at: '2020-01-01T00:00:00.000Z',
      artifacts: [],
      artifact_content_hashes: {},
      recoverability: 'local',
    }));
    genesis.updateWorkItem(root, 'wi_q', (d) => ({
      ...d,
      status: 'active',
      workflow_position: 'qa',
      delivery_outcome: null,
      qa_latest_generation: undefined,
      qa_execution_id: undefined,
      steps_completed,
      revision: d.revision + 1,
    }));
    genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, 'wi_q'), null);
    const effective = genesis.readEffectiveQaResults(root, 'wi_q');
    assert.strictEqual(effective.qa_incomplete, true);
    const postRel = genesis.scopedArtifactRel('wi_q', '.ai/context/postmortem.md');
    const closureRel = genesis.scopedArtifactRel('wi_q', '.ai/context/closure_EPH-Q.md');
    for (const rel of [postRel, closureRel]) {
      const full = path.join(root, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, '# Notes\n\nEnough content for gate.\n', 'utf-8');
    }
    assert.throws(
      () =>
        genesis.validateGovernedStepGateContent(root, 'postmortem', [postRel, closureRel]),
      /incomplete|scope or requirements change|not complete for the current scope/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R12: hand-deleted qa_latest_generation makes effective QA incomplete and invalidates qa gate', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_delgen');
    const prep1 = prepLocked(root);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep1, { exitCode: 0, output: 'pass\n' })
    );
    prepLocked(root, { attempt: 2 });
    const wi0 = genesis.readWorkItem(root, 'wi_delgen');
    delete wi0.qa_latest_generation;
    genesis.writeWorkItem(root, wi0);
    const effective = genesis.readEffectiveQaResults(root, 'wi_delgen');
    assert.strictEqual(effective.qa_incomplete, true);
    assert.throws(
      () => run.validateStepGate(root, 'qa', { requireOrder: false }),
      /not complete for the current scope/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R12: legacy authoritative QA without generation still passes when item never reserved', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_leg_qa' });
    genesis.createWorkItem(root, { work_item_id: 'wi_leg', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_leg');
    const qaRel = genesis.scopedArtifactRel('wi_leg', '.ai/context/test_results.json');
    const qaFull = path.join(root, qaRel);
    fs.mkdirSync(path.dirname(qaFull), { recursive: true });
    fs.writeFileSync(
      qaFull,
      JSON.stringify({ final_passed: true, command: 'npm test' }),
      'utf-8'
    );
    genesis.updateWorkItem(root, 'wi_leg', (d) => ({
      ...d,
      status: 'active',
      run_id: 'run-leg',
      revision: d.revision + 1,
    }));
    const effective = genesis.readEffectiveQaResults(root, 'wi_leg');
    assert.strictEqual(effective.qa_incomplete, undefined);
    assert.strictEqual(effective.final_passed, true);
    assert.notStrictEqual(effective.qa_incomplete, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R12: per-run evidence results uses hard link and leaves no temp at final path on crash guard', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_hlink');
    const prep = prepLocked(root);
    let hardLinked = false;
    run.__setGovernedQaEvidenceWriteTestHooksForTests({
      afterHardLink(repoRoot, tempRel, finalRel) {
        const tempFull = path.join(repoRoot, tempRel);
        const finalFull = path.join(repoRoot, finalRel);
        assert.strictEqual(fs.statSync(tempFull).ino, fs.statSync(finalFull).ino);
        assert.ok(fs.statSync(finalFull).nlink >= 2);
        hardLinked = true;
      },
    });
  try {
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep, { exitCode: 0, output: 'linked\n' })
    );
  } finally {
    run.__setGovernedQaEvidenceWriteTestHooksForTests(null);
  }
    assert.ok(hardLinked);
    const evidenceDir = path.join(root, prep.evidenceDirRel);
    const names = fs.readdirSync(evidenceDir);
    assert.ok(names.includes('test_results.json'));
    assert.ok(!names.some((n) => n.includes('.tmp-')));
    assert.throws(
      () =>
        genesis.withGenesisStoreLock(root, () =>
          run.finalizeRunTests(root, {}, prep, { exitCode: 1, output: 'retry\n' })
        ),
      /already recorded/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R12: status hints finish QA when first governed run is reserved only', () => {
  const root = mkdtemp();
  try {
    engageThroughCodeReview(root, 'wi_first');
    genesis.updateWorkItem(root, 'wi_first', (d) => ({
      ...d,
      workflow_position: 'qa',
      revision: d.revision + 1,
    }));
    genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, 'wi_first'), null);
    prepLocked(root);
    const status = genesis.buildProjectStatus(root);
    assert.match(status.active_work_item.progression_hint, /finish QA/i);
    assert.strictEqual(status.active_work_item.workflow_next_step, 'qa');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R12: interrupted finalize uses incomplete-recording message not already recorded', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_part');
    const prep = prepLocked(root);
    const logPath = path.join(root, prep.evidenceDirRel, 'test_run.log');
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.writeFileSync(logPath, 'partial log\n', { flag: 'wx' });
    assert.throws(
      () =>
        genesis.withGenesisStoreLock(root, () =>
          run.finalizeRunTests(root, {}, prep, { exitCode: 0, output: 'more\n' })
        ),
      (err) => err.message === run.QA_INTERRUPTED_FINALIZE_MSG
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function writeLegacyUngovernedQaPass(root) {
  seedLegacy(root);
  const legacyQa = path.join(root, '.ai/context/test_results.json');
  fs.mkdirSync(path.dirname(legacyQa), { recursive: true });
  fs.writeFileSync(
    legacyQa,
    `${JSON.stringify({ final_passed: true, command: 'npm test' }, null, 2)}\n`,
    'utf-8'
  );
}

function ensureGovernedStoryCanRunQa(root, wiId) {
  saveApprovedBacklog(root, { stories: [{ work_item_id: wiId, priority: 1 }] });
  genesis.recordStoryStartApproval(root, wiId, { confirm: 'human', mode: 'interactive' });
}

function remigrateWorkItem(root, wiId) {
  if (!genesis.stateStorePresent(root)) {
    genesis.initProjectStore(root, { project_id: 'proj_r13' });
  }
  genesis.migrateLegacyRunConfig(root, { work_item_id: wiId });
  resetActiveForQaRuns(root, wiId);
  genesis.setActiveWorkItem(root, wiId);
  ensureGovernedStoryCanRunQa(root, wiId);
}

test('R13: legacy pass not re-adopted after governed fail, rollback, and remigrate', () => {
  const root = mkdtemp();
  try {
    writeLegacyUngovernedQaPass(root);
    remigrateWorkItem(root, 'wi_rb');
    const prep = prepLocked(root);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep, { exitCode: 1, output: 'governed fail\n' })
    );
    assert.ok(fs.existsSync(path.join(root, '.ai/context/genesis/governed-qa-history.json')));
    genesis.rollbackMigration(root, { force: true });
    assert.ok(
      fs.existsSync(path.join(root, '.ai/context/genesis/governed-qa-history.json')),
      'history survives rollback'
    );
    remigrateWorkItem(root, 'wi_rb');
    const effective = genesis.readEffectiveQaResults(root, 'wi_rb');
    assert.strictEqual(effective.qa_incomplete, true);
    const postRel = genesis.scopedArtifactRel('wi_rb', '.ai/context/postmortem.md');
    const closureRel = genesis.scopedArtifactRel('wi_rb', '.ai/context/closure_EPH-RB.md');
    for (const rel of [postRel, closureRel]) {
      const full = path.join(root, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, '# Notes\n\nEnough content for gate.\n', 'utf-8');
    }
    assert.throws(
      () => genesis.validateGovernedStepGateContent(root, 'postmortem', [postRel, closureRel]),
      /incomplete|scope or requirements change|not complete for the current scope/i
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R13: legacy pass not re-adopted when governed run pending then rollback remigrate', () => {
  const root = mkdtemp();
  try {
    writeLegacyUngovernedQaPass(root);
    remigrateWorkItem(root, 'wi_pend');
    prepLocked(root);
    genesis.rollbackMigration(root, { force: true });
    remigrateWorkItem(root, 'wi_pend');
    const effective = genesis.readEffectiveQaResults(root, 'wi_pend');
    assert.strictEqual(effective.qa_incomplete, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R13: legacy pass without governed history is still adopted on migrate', () => {
  const root = mkdtemp();
  try {
    writeLegacyUngovernedQaPass(root);
    remigrateWorkItem(root, 'wi_clean');
    const effective = genesis.readEffectiveQaResults(root, 'wi_clean');
    assert.strictEqual(effective.final_passed, true);
    assert.notStrictEqual(effective.qa_incomplete, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R13: wrong typed governed metadata on authoritative QA is incomplete not legacy', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_type' });
    genesis.createWorkItem(root, { work_item_id: 'wi_type', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_type');
    const qaRel = genesis.scopedArtifactRel('wi_type', '.ai/context/test_results.json');
    const qaFull = path.join(root, qaRel);
    fs.mkdirSync(path.dirname(qaFull), { recursive: true });
    fs.writeFileSync(
      qaFull,
      JSON.stringify({ final_passed: true, published_generation: '1', execution_id: 'x' }),
      'utf-8'
    );
    genesis.updateWorkItem(root, 'wi_type', (d) => ({
      ...d,
      status: 'active',
      run_id: 'run-type',
      revision: d.revision + 1,
    }));
    const effective = genesis.readEffectiveQaResults(root, 'wi_type');
    assert.strictEqual(effective.qa_incomplete, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R13: failed complete QA status hints rerun QA when next step is postmortem', () => {
  const root = mkdtemp();
  try {
    engageThroughCodeReview(root, 'wi_fail');
    genesis.updateWorkItem(root, 'wi_fail', (d) => ({
      ...d,
      workflow_position: 'qa',
      revision: d.revision + 1,
    }));
    genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, 'wi_fail'), null);
    const prep = prepLocked(root);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep, { exitCode: 1, output: 'fail\n' })
    );
    const status = genesis.buildProjectStatus(root);
    assert.strictEqual(status.active_work_item.workflow_next_step, 'postmortem');
    assert.match(status.active_work_item.progression_hint, /rerun QA/i);
    assert.ok(!/finish QA/i.test(status.active_work_item.progression_hint || ''));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R13: partial per-execution finalize before publish uses interrupted message', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_partial_pub');
    const prep = prepLocked(root);
    const logPath = path.join(root, prep.evidenceDirRel, 'test_run.log');
    const resultsPath = path.join(root, prep.evidenceDirRel, 'test_results.json');
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.writeFileSync(logPath, 'done log\n', { flag: 'wx' });
    fs.writeFileSync(resultsPath, '{"final_passed":true}\n', { flag: 'wx' });
    assert.throws(
      () =>
        genesis.withGenesisStoreLock(root, () =>
          run.finalizeRunTests(root, {}, prep, { exitCode: 0, output: 'more\n' })
        ),
      (err) => err.message === run.QA_INTERRUPTED_FINALIZE_MSG
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R14: history write failure before work item leaves no reservation', () => {
  const root = mkdtemp();
  try {
    writeLegacyUngovernedQaPass(root);
    remigrateWorkItem(root, 'wi_ord');
    genesis.__setQaHistoryTestHooksForTests({ failOnWrite: 'history write failed' });
    assert.throws(
      () => prepLocked(root),
      /history write failed/
    );
    genesis.__setQaHistoryTestHooksForTests(null);
    const wi = genesis.readWorkItem(root, 'wi_ord');
    assert.strictEqual(wi.qa_execution_id, undefined);
    assert.strictEqual(wi.qa_latest_generation, 0);
  } finally {
    genesis.__setQaHistoryTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R14: history recorded before work item survives rollback and blocks legacy pass', () => {
  const root = mkdtemp();
  try {
    writeLegacyUngovernedQaPass(root);
    remigrateWorkItem(root, 'wi_hist');
    genesis.__setQaHistoryTestHooksForTests({
      failAfterHistoryWriteBeforeWorkItem: 'crash before work item',
    });
    assert.throws(() => prepLocked(root), /crash before work item/);
    genesis.__setQaHistoryTestHooksForTests(null);
    assert.ok(fs.existsSync(path.join(root, '.ai/context/genesis/governed-qa-history.json')));
    const wi = genesis.readWorkItem(root, 'wi_hist');
    assert.strictEqual(wi.qa_execution_id, undefined);
    genesis.rollbackMigration(root, { force: true });
    remigrateWorkItem(root, 'wi_hist');
    const effective = genesis.readEffectiveQaResults(root, 'wi_hist');
    assert.strictEqual(effective.qa_incomplete, true);
  } finally {
    genesis.__setQaHistoryTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R14: corrupt QA history file blocks untagged legacy pass', () => {
  const root = mkdtemp();
  try {
    writeLegacyUngovernedQaPass(root);
    remigrateWorkItem(root, 'wi_cor');
    const histPath = path.join(root, '.ai/context/genesis/governed-qa-history.json');
    fs.mkdirSync(path.dirname(histPath), { recursive: true });
    fs.writeFileSync(histPath, '{}\n', 'utf-8');
    const effective = genesis.readEffectiveQaResults(root, 'wi_cor');
    assert.strictEqual(effective.qa_incomplete, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R14: missing history blocks legacy when qa_exec artifact dir survives', () => {
  const root = mkdtemp();
  try {
    writeLegacyUngovernedQaPass(root);
    remigrateWorkItem(root, 'wi_exec');
    const execDir = path.join(
      root,
      '.ai/context/genesis/runs/wi_exec/artifacts/qa_exec_survivor'
    );
    fs.mkdirSync(execDir, { recursive: true });
    fs.writeFileSync(path.join(execDir, 'test_run.log'), 'orphan\n', 'utf-8');
    const effective = genesis.readEffectiveQaResults(root, 'wi_exec');
    assert.strictEqual(effective.qa_incomplete, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R14: reserve preserves corrupt history aside and writes valid history', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_pcor');
    const corruptPath = path.join(root, '.ai/context/genesis/governed-qa-history.json');
    fs.mkdirSync(path.dirname(corruptPath), { recursive: true });
    fs.writeFileSync(corruptPath, 'not json\n', 'utf-8');
    prepLocked(root);
    const genesisDir = path.join(root, '.ai/context/genesis');
    const aside = fs.readdirSync(genesisDir).filter((n) => n.startsWith('governed-qa-history.corrupt-'));
    assert.strictEqual(aside.length, 1);
    assert.match(fs.readFileSync(path.join(genesisDir, aside[0]), 'utf-8'), /not json/);
    const valid = JSON.parse(fs.readFileSync(corruptPath, 'utf-8'));
    assert.strictEqual(valid.governed_qa_started, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R14: superseded finalize uses replaced message when newer run published', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_sup');
    const prep1 = prepLocked(root, { attempt: 1 });
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep1, { exitCode: 0, output: 'first\n' })
    );
    const prep2 = prepLocked(root, { attempt: 2 });
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep2, { exitCode: 1, output: 'second\n' })
    );
    const logPath = path.join(root, prep1.evidenceDirRel, 'test_run.log');
    const resultsPath = path.join(root, prep1.evidenceDirRel, 'test_results.json');
    assert.ok(fs.existsSync(logPath));
    assert.ok(fs.existsSync(resultsPath));
    assert.throws(
      () =>
        genesis.withGenesisStoreLock(root, () =>
          run.finalizeRunTests(root, {}, prep1, { exitCode: 0, output: 'retry old\n' })
        ),
      (err) => err.message === run.QA_SUPERSEDED_ALREADY_RECORDED_MSG
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});