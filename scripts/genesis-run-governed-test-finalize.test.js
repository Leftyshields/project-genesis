'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');

const genesis = require('../lib/genesis-state.js');
const run = require('./genesis-run.js');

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

function engage(root, wiId) {
  seedLegacy(root);
  genesis.initProjectStore(root, { project_id: 'proj_fin' });
  genesis.migrateLegacyRunConfig(root, { work_item_id: wiId });
  genesis.updateWorkItem(root, wiId, (d) => ({
    ...d,
    run_id: 'run-fin',
    status: 'active',
    revision: d.revision + 1,
  }));
  genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, wiId), null);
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
    assert.match(path.basename(saved.attempts[1].log_file), /^test_run_/);
    assert.ok(fs.existsSync(path.join(root, saved.attempts[1].log_file)));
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

test('second governed QA prepare refused while first run is in flight', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_inflight');
    const prep1 = prepLocked(root, { attempt: 1 });
    assert.throws(() => prepLocked(root, { attempt: 2 }), /in flight/);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep1, { exitCode: 0, output: 'first run\n' })
    );
    const prep2 = prepLocked(root, { attempt: 2 });
    assert.ok(prep2.qaRunId);
    assert.notStrictEqual(prep2.qaRunId, prep1.qaRunId);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('overlapping governed QA runs keep distinct log paths and results', () => {
  const root = mkdtemp();
  try {
    engage(root, 'wi_overlap');
    const prep1 = prepLocked(root, { attempt: 1 });
    let secondPrepared = false;
    try {
      prepLocked(root, { attempt: 2 });
      secondPrepared = true;
    } catch (err) {
      assert.match(String(err.message), /in flight/);
    }
    assert.strictEqual(secondPrepared, false);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep1, { exitCode: 0, output: 'winner\n' })
    );
    const qaRel = genesis.artifactWritePath(root, 'qa');
    const saved = JSON.parse(fs.readFileSync(path.join(root, qaRel), 'utf-8'));
    assert.strictEqual(saved.final_passed, true);
    assert.strictEqual(saved.attempts.length, 1);
    assert.match(path.basename(saved.attempts[0].log_file), /^test_run_/);
    assert.ok(fs.existsSync(path.join(root, saved.attempts[0].log_file)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});