'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const test = require('node:test');
const { spawnSync } = require('child_process');

const {
  genesis,
  projectMode,
  run,
  mkdtemp,
  engageStoryAtQa,
  seedLegacyBeforeQaWithUnhashedPass,
  seedLegacyPastQaWithUnhashedPass,
  seedLegacyPostmortemCompleteWithUnhashedPass,
  installPassingTestPackage,
  prepLocked,
  finalizePass,
  changeRequirements,
  changeCriteria,
  reapproveStory,
  identicalReapprove,
  runGovernedTestPass,
} = require('./qa-governed-test-harness.js');
const { saveApprovedBacklog } = require('../tests/fixtures/approved-backlog.js');

const runCli = path.join(__dirname, 'genesis-run.js');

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
    installPassingTestPackage(root);
    const prep = prepLocked(root);
    changeRequirements(root, '1a');
    reapproveStory(root, 'wi_1a');
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep, { exitCode: 0, output: 'ok\n' })
    );
    const cli = runCliStepCompleteQa(root);
    assert.notStrictEqual(cli.status, 0);
    const out = cli.stderr + cli.stdout;
    assert.strictEqual(out.trim(), genesis.QA_INVALIDATED_RUN_MSG);
    assert.ok(!/Step gate failed/i.test(out));
    assert.ok(!/Artifact missing:/i.test(out));
    assert.ok(!/passing QA run/i.test(out));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-MSG-1b: postmortem after failed rerun points to remediation path', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_1b');
    installPassingTestPackage(root);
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
    changeRequirements(root, '1b');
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
    installPassingTestPackage(root);
    const prep = prepLocked(root);
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep, { exitCode: 1, output: 'fail\n' })
    );
    changeRequirements(root, '1c');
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
    runGovernedTestPass(root);
    changeRequirements(root, '1d');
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
    changeRequirements(root, 'leg');
    reapproveStory(root, 'wi_leg');
    assert.throws(
      () =>
        genesis.completeGovernedStep(root, {
          stepName: 'qa',
          gateArtifacts: [genesis.artifactWritePath(root, 'qa')],
          skipGateCheck: false,
        }),
      new RegExp(genesis.QA_LEGACY_UNTRACKED_MSG.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-MSG-2b: legacy pass without hashes with unchanged scope cites pre-tracking message', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_leg_ok');
    const qaRel = genesis.scopedArtifactRel('wi_leg_ok', '.ai/context/test_results.json');
    const qaFull = path.join(root, qaRel);
    fs.mkdirSync(path.dirname(qaFull), { recursive: true });
    fs.writeFileSync(
      qaFull,
      `${JSON.stringify({ final_passed: true, command: 'npm test' }, null, 2)}\n`,
      'utf-8'
    );
    assert.throws(
      () =>
        genesis.completeGovernedStep(root, {
          stepName: 'qa',
          gateArtifacts: [genesis.artifactWritePath(root, 'qa')],
          skipGateCheck: false,
        }),
      new RegExp(genesis.QA_LEGACY_UNTRACKED_MSG.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-MSG-3: stale finalize reads on-disk reservation when prep omits reserve hashes', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_res');
    installPassingTestPackage(root);
    const prep = prepLocked(root);
    const prepSimulated = {
      ...prep,
      qaExecution: {
        executionId: prep.qaExecution.executionId,
        generation: prep.qaExecution.generation,
        workItemId: prep.qaExecution.workItemId,
        runId: prep.qaExecution.runId,
        revision: prep.qaExecution.revision,
        reservedAtRevision: prep.qaExecution.reservedAtRevision,
      },
    };
    changeRequirements(root, 'crossproc');
    reapproveStory(root, 'wi_res');
    const out = genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prepSimulated, { exitCode: 0, output: 'ok\n' })
    );
    assert.strictEqual(out.publishRefused, true);
    assert.strictEqual(out.publishRefusedMessage, run.QA_RUN_SCOPE_SNAPSHOT_MSG);
    assert.ok(!genesis.readQaResultsJson(root, 'wi_res')?.final_passed);
    const evidencePath = path.join(root, prep.evidenceDirRel, 'test_results.json');
    assert.ok(fs.existsSync(evidencePath));
    const evidence = JSON.parse(fs.readFileSync(evidencePath, 'utf-8'));
    assert.ok(typeof evidence.approval_binding_hash_at_qa === 'string');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-LEG-1: Buddy repro migrated unhashed pass refused after requirement add at step-complete qa', () => {
  const root = mkdtemp();
  try {
    seedLegacyBeforeQaWithUnhashedPass(root);
    genesis.initProjectStore(root, { project_id: 'proj_buddy' });
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_buddy' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_buddy', priority: 1 }] });
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    genesis.recordStoryStartApproval(root, 'wi_buddy', { confirm: 'human', mode: 'interactive' });
    genesis.setActiveWorkItem(root, 'wi_buddy');
    projectMode.addRequirementAfterLaunch(root, { text: 'Buddy requirement add after legacy QA pass.' });
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    genesis.recordStoryStartApproval(root, 'wi_buddy', { confirm: 'human', mode: 'interactive' });
    const cli = runCliStepCompleteQa(root);
    assert.notStrictEqual(cli.status, 0);
    const out = cli.stderr + cli.stdout;
    assert.match(
      out,
      new RegExp(genesis.QA_LEGACY_UNTRACKED_MSG.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-LEG-3: legacy pass past QA step blocks postmortem until fresh hashed run', () => {
  const root = mkdtemp();
  try {
    const wiId = 'wi_past';
    seedLegacyPastQaWithUnhashedPass(root);
    genesis.initProjectStore(root, { project_id: 'proj_past' });
    genesis.migrateLegacyRunConfig(root, { work_item_id: wiId });
    saveApprovedBacklog(root, { stories: [{ work_item_id: wiId, priority: 1 }] });
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    genesis.recordStoryStartApproval(root, wiId, { confirm: 'human', mode: 'interactive' });
    genesis.setActiveWorkItem(root, wiId);
    installPassingTestPackage(root);
    const postRel = genesis.scopedArtifactRel(wiId, '.ai/context/postmortem.md');
    const closureRel = genesis.scopedArtifactRel(wiId, `.ai/context/closure_EPH-PAST.md`);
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
      new RegExp(genesis.QA_LEGACY_UNTRACKED_MSG.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    );
    runGovernedTestPass(root);
    genesis.completeGovernedStep(root, {
      stepName: 'postmortem',
      gateArtifacts: [postRel, closureRel],
      skipGateCheck: false,
    });
    assert.strictEqual(genesis.readWorkItem(root, wiId).status, 'completed');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-LEG-5: migrate legacy postmortem-complete run records delivery succeeded', () => {
  const root = mkdtemp();
  try {
    const wiId = 'wi_mig_done';
    seedLegacyPostmortemCompleteWithUnhashedPass(root);
    genesis.initProjectStore(root, { project_id: 'proj_mig_done' });
    genesis.migrateLegacyRunConfig(root, { work_item_id: wiId });
    const wi = genesis.readWorkItem(root, wiId);
    assert.strictEqual(wi.delivery_outcome, 'succeeded');
    const effective = genesis.readEffectiveQaResults(root, wiId);
    assert.ok(effective && effective.final_passed && !effective.qa_incomplete);
    assert.ok((wi.steps_completed || []).some((s) => s.name === 'postmortem'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-LEG-4: completed delivered story keeps unhashed legacy pass', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_delivered');
    const qaRel = genesis.scopedArtifactRel('wi_delivered', '.ai/context/test_results.json');
    const qaFull = path.join(root, qaRel);
    fs.mkdirSync(path.dirname(qaFull), { recursive: true });
    fs.writeFileSync(
      qaFull,
      `${JSON.stringify({ final_passed: true, command: 'npm test' }, null, 2)}\n`,
      'utf-8'
    );
    genesis.updateWorkItem(root, 'wi_delivered', (d) => ({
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
    changeRequirements(root, 'delivered');
    const outcome = genesis.resolveDeliveryOutcome(
      genesis.readWorkItem(root, 'wi_delivered'),
      root,
      'wi_delivered'
    );
    assert.strictEqual(outcome, 'succeeded');
    const effective = genesis.readEffectiveQaResults(root, 'wi_delivered');
    assert.ok(effective && effective.final_passed && !effective.qa_incomplete);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-MSG-3b: finalize refuses when reservation file is missing', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_nores');
    installPassingTestPackage(root);
    const prep = prepLocked(root);
    const metaPath = path.join(root, prep.evidenceDirRel, 'qa_reservation.json');
    fs.unlinkSync(metaPath);
    const out = genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep, { exitCode: 0, output: 'ok\n' })
    );
    assert.strictEqual(out.publishRefused, true);
    assert.strictEqual(out.publishRefusedMessage, run.QA_GOVERNED_RESERVATION_MISSING_MSG);
    assert.ok(fs.existsSync(path.join(root, prep.evidenceDirRel, 'test_run.log')));
    assert.ok(!fs.existsSync(path.join(root, prep.evidenceDirRel, 'test_results.json')));
    assert.ok(!genesis.readQaResultsJson(root, 'wi_nores'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});