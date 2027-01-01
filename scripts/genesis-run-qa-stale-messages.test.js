'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const { spawnSync } = require('child_process');

const genesis = require('../lib/genesis-test-only-api.js');
const projectMode = require('../lib/genesis-project-mode.js');
const run = require('./genesis-run.js');
const { saveApprovedBacklog } = require('../tests/fixtures/approved-backlog.js');

const runCli = path.join(__dirname, 'genesis-run.js');

const STEPS_BEFORE_QA = [
  'capture',
  'explore',
  'design_decisions',
  'create_plan',
  'pre_implementation_checklist',
  'code_review',
];

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-qa-msg-'));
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
}

function engageStoryAtQa(root, wiId) {
  seedLegacy(root);
  genesis.initProjectStore(root, { project_id: 'proj_qa_msg' });
  genesis.migrateLegacyRunConfig(root, { work_item_id: wiId });
  saveApprovedBacklog(root, { stories: [{ work_item_id: wiId, priority: 1 }] });
  genesis.recordStoryStartApproval(root, wiId, { confirm: 'human', mode: 'interactive' });
  genesis.setActiveWorkItem(root, wiId);
  const steps_completed = STEPS_BEFORE_QA.map((name) => ({
    name,
    completed_at: '2020-01-01T00:00:00.000Z',
    artifacts: [],
    artifact_content_hashes: {},
    recoverability: 'local',
  }));
  genesis.updateWorkItem(root, wiId, (d) => ({
    ...d,
    run_id: 'run-msg',
    status: 'active',
    workflow_position: 'qa',
    delivery_outcome: null,
    qa_latest_generation: d.qa_latest_generation ?? 0,
    steps_completed,
    revision: d.revision + 1,
  }));
  genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, wiId), null);
}

function reapproveStory(root, wiId) {
  projectMode.recordBacklogApproval(root, { confirm: 'human' });
  genesis.recordStoryStartApproval(root, wiId, { confirm: 'human', mode: 'interactive' });
}

function changeRequirements(root) {
  projectMode.setDefinitionArtifact(root, {
    artifact: 'requirements',
    text: '# Requirements\n\nChanged for message tests.\n',
  });
}

function prepLocked(root) {
  return genesis.withGenesisStoreLock(root, () =>
    run.prepareRunTests(root, { attempt: 1, testCommand: 'npm test' })
  );
}

function runCliStepCompleteQa(root) {
  const qaRel = genesis.artifactWritePath(root, 'qa');
  return spawnSync(process.execPath, [runCli, 'step-complete', 'qa', '--artifacts', qaRel], {
    cwd: root,
    encoding: 'utf-8',
  });
}

test('QA-MSG-1a: invalidated in-progress QA step-complete cites fresh test not missing file', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_1a');
    const prep = prepLocked(root);
    changeRequirements(root);
    reapproveStory(root, 'wi_1a');
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep, { exitCode: 0, output: 'ok\n' })
    );
    const cli = runCliStepCompleteQa(root);
    assert.notStrictEqual(cli.status, 0);
    const out = cli.stderr + cli.stdout;
    assert.match(out, /latest scope or requirements change/);
    assert.match(out, /node scripts\/genesis-run\.js test/);
    assert.ok(!/Artifact missing:/i.test(out));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-MSG-1b: postmortem after failed rerun points to remediation path', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_1b');
    const prep1 = prepLocked(root);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep1, { exitCode: 0, output: 'ok\n' })
    );
    const qaRel = genesis.artifactWritePath(root, 'qa');
    genesis.completeGovernedStep(root, {
      stepName: 'qa',
      gateArtifacts: [qaRel],
      skipGateCheck: false,
    });
    changeRequirements(root);
    reapproveStory(root, 'wi_1b');
    const prep2 = prepLocked(root);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep2, { exitCode: 1, output: 'fail\n' })
    );
    const postRel = genesis.scopedArtifactRel('wi_1b', '.ai/context/postmortem.md');
    const closureRel = genesis.scopedArtifactRel('wi_1b', '.ai/context/closure_EPH-1B.md');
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
      new RegExp(genesis.QA_FAILED_REMEDIATION_MSG.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-MSG-1c: postmortem after failed QA and scope change asks for fresh test', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_1c');
    const prep = prepLocked(root);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep, { exitCode: 1, output: 'fail\n' })
    );
    changeRequirements(root);
    reapproveStory(root, 'wi_1c');
    const postRel = genesis.scopedArtifactRel('wi_1c', '.ai/context/postmortem.md');
    const closureRel = genesis.scopedArtifactRel('wi_1c', '.ai/context/closure_EPH-1C.md');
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
      (err) => {
        assert.match(err.message, /not complete for the current scope/);
        assert.match(err.message, /node scripts\/genesis-run\.js test/);
        assert.ok(!/let the newest test run finish/i.test(err.message));
        return true;
      }
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-MSG-1d: mode switch with stale QA cites fresh test', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_1d');
    const prep = prepLocked(root);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep, { exitCode: 0, output: 'ok\n' })
    );
    changeRequirements(root);
    reapproveStory(root, 'wi_1d');
    const checkpoint = projectMode.assessExecutionModeCheckpoint(root, 'wi_1d');
    assert.strictEqual(checkpoint.safe, false);
    assert.strictEqual(checkpoint.reason, genesis.QA_PASS_STALE_MSG);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-MSG-2: legacy pass without hashes blocked after scope change before QA step', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_leg');
    const qaRel = genesis.scopedArtifactRel('wi_leg', '.ai/context/test_results.json');
    const qaFull = path.join(root, qaRel);
    fs.mkdirSync(path.dirname(qaFull), { recursive: true });
    fs.writeFileSync(
      qaFull,
      `${JSON.stringify({ final_passed: true, command: 'npm test' }, null, 2)}\n`,
      'utf-8'
    );
    prepLocked(root);
    changeRequirements(root);
    reapproveStory(root, 'wi_leg');
    assert.throws(
      () =>
        genesis.completeGovernedStep(root, {
          stepName: 'qa',
          gateArtifacts: [genesis.artifactWritePath(root, 'qa')],
          skipGateCheck: false,
        }),
      /latest scope or requirements change/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-MSG-3: reservation json persisted at prep for cross-process finalize checks', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_res');
    const prep = prepLocked(root);
    const metaRel = path.join(
      root,
      prep.evidenceDirRel,
      'qa_reservation.json'
    );
    assert.ok(fs.existsSync(metaRel));
    const meta = JSON.parse(fs.readFileSync(metaRel, 'utf-8'));
    assert.strictEqual(meta.execution_id, prep.qaExecution.executionId);
    assert.ok(meta.approval_binding_hash_at_reserve);
    assert.ok(Object.prototype.hasOwnProperty.call(meta, 'requirements_scope_hash_at_reserve'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});