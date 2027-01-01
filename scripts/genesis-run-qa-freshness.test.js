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
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-qa-fresh-'));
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
    run_id: 'run-fresh',
    status: 'active',
    workflow_position: 'qa',
    delivery_outcome: null,
    qa_latest_generation: d.qa_latest_generation ?? 0,
    steps_completed,
    revision: d.revision + 1,
  }));
  genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, wiId), null);
}

function engageStoryAtQa(root, wiId) {
  seedLegacy(root);
  genesis.initProjectStore(root, { project_id: 'proj_qa_fresh' });
  genesis.migrateLegacyRunConfig(root, { work_item_id: wiId });
  saveApprovedBacklog(root, { stories: [{ work_item_id: wiId, priority: 1 }] });
  genesis.recordStoryStartApproval(root, wiId, { confirm: 'human', mode: 'interactive' });
  genesis.setActiveWorkItem(root, wiId);
  resetActiveForQaRuns(root, wiId);
}

function installPassingTestPackage(root) {
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify(
      {
        name: 'pg-qa-fresh',
        version: '1.0.0',
        private: true,
        scripts: { test: 'node -e "process.exit(0)"' },
      },
      null,
      2
    )
  );
}

function prepLocked(root, options = { attempt: 1, testCommand: 'npm test' }) {
  return genesis.withGenesisStoreLock(root, () => run.prepareRunTests(root, options));
}

function finalizePass(root, prep) {
  genesis.withGenesisStoreLock(root, () =>
    run.finalizeRunTests(root, {}, prep, { exitCode: 0, output: 'ok\n' })
  );
}

function changeRequirements(root, suffix) {
  projectMode.setDefinitionArtifact(root, {
    artifact: 'requirements',
    text: `# Requirements\n\nChanged scope ${suffix}.\n`,
  });
}

function changeCriteria(root, wiId, suffix) {
  saveApprovedBacklog(root, {
    stories: [
      {
        work_item_id: wiId,
        priority: 1,
        acceptance_criteria: [`Criterion ${suffix}`],
      },
    ],
  });
}

function reapproveStory(root, wiId) {
  projectMode.recordBacklogApproval(root, { confirm: 'human' });
  genesis.recordStoryStartApproval(root, wiId, { confirm: 'human', mode: 'interactive' });
}

function identicalReapprove(root, wiId) {
  genesis.recordStoryStartApproval(root, wiId, { confirm: 'human', mode: 'interactive' });
}

function runGovernedTestPass(root) {
  installPassingTestPackage(root);
  const prep = prepLocked(root);
  finalizePass(root, prep);
  return prep;
}

test('QA-FRESH-1: pass, requirement change, reapproval blocks qa step until rerun', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_req');
    runGovernedTestPass(root);
    changeRequirements(root, 'req1');
    reapproveStory(root, 'wi_req');
    const qaRel = genesis.artifactWritePath(root, 'qa');
    assert.throws(
      () =>
        genesis.completeGovernedStep(root, {
          stepName: 'qa',
          gateArtifacts: [qaRel],
          skipGateCheck: false,
        }),
      new RegExp(genesis.QA_PASS_STALE_MSG.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    );
    runGovernedTestPass(root);
    genesis.completeGovernedStep(root, {
      stepName: 'qa',
      gateArtifacts: [qaRel],
      skipGateCheck: false,
    });
    const wi = genesis.readWorkItem(root, 'wi_req');
    assert.ok((wi.steps_completed || []).some((s) => s.name === 'qa'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-FRESH-2: in progress run after requirement change does not publish counting result', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_prog');
    const prep = prepLocked(root);
    changeRequirements(root, 'prog');
    reapproveStory(root, 'wi_prog');
    const out = genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep, { exitCode: 0, output: 'ok\n' })
    );
    assert.strictEqual(out.publishRefused, true);
    assert.strictEqual(out.publishRefusedMessage, run.QA_RUN_SCOPE_SNAPSHOT_MSG);
    const effective = genesis.readEffectiveQaResults(root, 'wi_prog');
    assert.ok(!effective || effective.qa_incomplete || !effective.final_passed);
    const evidencePath = path.join(root, prep.evidenceDirRel, 'test_results.json');
    assert.ok(fs.existsSync(evidencePath));
    assert.ok(fs.existsSync(path.join(root, prep.evidenceDirRel, 'test_run.log')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-FRESH-3: criteria change stale pass behaves like requirements change', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_crit');
    runGovernedTestPass(root);
    changeCriteria(root, 'wi_crit', 'x');
    reapproveStory(root, 'wi_crit');
    const qaRel = genesis.artifactWritePath(root, 'qa');
    assert.throws(
      () =>
        genesis.completeGovernedStep(root, {
          stepName: 'qa',
          gateArtifacts: [qaRel],
          skipGateCheck: false,
        }),
      /latest scope or requirements change/
    );
    const prep = prepLocked(root);
    changeCriteria(root, 'wi_crit', 'inflight');
    reapproveStory(root, 'wi_crit');
    const out = genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep, { exitCode: 0, output: 'ok\n' })
    );
    assert.strictEqual(out.publishRefused, true);
    assert.strictEqual(out.publishRefusedMessage, run.QA_RUN_SCOPE_SNAPSHOT_MSG);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-FRESH-4: identical reapprove does not force a rerun', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_same');
    runGovernedTestPass(root);
    identicalReapprove(root, 'wi_same');
    const effective = genesis.readEffectiveQaResults(root, 'wi_same');
    assert.ok(effective && effective.final_passed && !effective.qa_incomplete);
    const qaRel = genesis.artifactWritePath(root, 'qa');
    genesis.completeGovernedStep(root, {
      stepName: 'qa',
      gateArtifacts: [qaRel],
      skipGateCheck: false,
    });
    assert.throws(() => prepLocked(root), /QA step is already complete/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-FRESH-5: postmortem blocked after scope change until fresh run', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_pm');
    runGovernedTestPass(root);
    const qaRel = genesis.artifactWritePath(root, 'qa');
    genesis.completeGovernedStep(root, {
      stepName: 'qa',
      gateArtifacts: [qaRel],
      skipGateCheck: false,
    });
    const postRel = genesis.scopedArtifactRel('wi_pm', '.ai/context/postmortem.md');
    const closureRel = genesis.scopedArtifactRel('wi_pm', '.ai/context/closure_EPH-PM.md');
    for (const rel of [postRel, closureRel]) {
      const full = path.join(root, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, '# Notes\n\nEnough content for gate.\n', 'utf-8');
    }
    changeRequirements(root, 'pm');
    reapproveStory(root, 'wi_pm');
    assert.throws(
      () =>
        genesis.completeGovernedStep(root, {
          stepName: 'postmortem',
          gateArtifacts: [postRel, closureRel],
          skipGateCheck: false,
        }),
      /latest scope or requirements change/
    );
    runGovernedTestPass(root);
    genesis.completeGovernedStep(root, {
      stepName: 'postmortem',
      gateArtifacts: [postRel, closureRel],
      skipGateCheck: false,
    });
    assert.strictEqual(genesis.readWorkItem(root, 'wi_pm').status, 'completed');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-FRESH-6: completed delivered story is not retroactively invalidated', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_done');
    runGovernedTestPass(root);
    const qaRel = genesis.scopedArtifactRel('wi_done', '.ai/context/test_results.json');
    genesis.updateWorkItem(root, 'wi_done', (d) => ({
      ...d,
      status: 'completed',
      workflow_position: 'none',
      delivery_outcome: 'succeeded',
      steps_completed: [
        ...(d.steps_completed || []),
        {
          name: 'qa',
          completed_at: '2020-01-01T00:00:00.000Z',
          artifacts: [qaRel],
          artifact_content_hashes: {},
          recoverability: 'local',
        },
        {
          name: 'postmortem',
          completed_at: '2020-01-01T00:00:00.000Z',
          artifacts: [],
          artifact_content_hashes: {},
          recoverability: 'local',
        },
      ],
      revision: d.revision + 1,
    }));
    changeRequirements(root, 'done');
    const outcome = genesis.resolveDeliveryOutcome(
      genesis.readWorkItem(root, 'wi_done'),
      root,
      'wi_done'
    );
    assert.strictEqual(outcome, 'succeeded');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-FRESH-7: stale runs keep evidence files on disk', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_disk');
    const prep1 = runGovernedTestPass(root);
    const dir1 = prep1.evidenceDirRel;
    changeRequirements(root, 'disk');
    reapproveStory(root, 'wi_disk');
    const prep2 = prepLocked(root);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep2, { exitCode: 0, output: 'ok\n' })
    );
    assert.ok(fs.existsSync(path.join(root, dir1, 'test_results.json')));
    assert.ok(fs.existsSync(path.join(root, prep2.evidenceDirRel, 'test_results.json')));
    const auth = genesis.readQaResultsJson(root, 'wi_disk');
    assert.ok(
      auth && auth.approval_binding_hash_at_qa,
      'fresh authoritative result should carry scope hashes'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});