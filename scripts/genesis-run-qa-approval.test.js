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
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-qa-appr-'));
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
    run_id: 'run-qa-appr',
    status: 'active',
    workflow_position: 'qa',
    delivery_outcome: null,
    qa_latest_generation: d.qa_latest_generation ?? 0,
    steps_completed,
    revision: d.revision + 1,
  }));
  genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, wiId), null);
}

function engageStoryAtQa(root, wiId, { withStartApproval = true } = {}) {
  seedLegacy(root);
  genesis.initProjectStore(root, { project_id: 'proj_qa_appr' });
  genesis.migrateLegacyRunConfig(root, { work_item_id: wiId });
  saveApprovedBacklog(root, { stories: [{ work_item_id: wiId, priority: 1 }] });
  if (withStartApproval) {
    genesis.recordStoryStartApproval(root, wiId, { confirm: 'human', mode: 'interactive' });
  }
  genesis.setActiveWorkItem(root, wiId);
  resetActiveForQaRuns(root, wiId);
}

function qaStoreFingerprint(root, wiId) {
  const wi = genesis.readWorkItem(root, wiId);
  const histRel = path.join('.ai', 'context', 'genesis', 'governed-qa-history.json');
  const histPath = path.join(root, histRel);
  return {
    revision: wi.revision,
    qa_latest_generation: wi.qa_latest_generation ?? 0,
    qa_execution_id: wi.qa_execution_id ?? null,
    history: fs.existsSync(histPath) ? fs.readFileSync(histPath, 'utf8') : null,
  };
}

function prepLocked(root, options = { attempt: 1, testCommand: 'npm test' }) {
  return genesis.withGenesisStoreLock(root, () => run.prepareRunTests(root, options));
}

function installPassingTestPackage(root) {
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify(
      { name: 'pg-qa-appr', version: '1.0.0', private: true, scripts: { test: 'node -e "process.exit(0)"' } },
      null,
      2
    )
  );
}

function runCliTest(root) {
  return spawnSync(process.execPath, [runCli, 'test'], { cwd: root, encoding: 'utf-8' });
}

test('QA-APPR-1: governed test prep refused without start approval', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_no_appr', { withStartApproval: false });
    const before = qaStoreFingerprint(root, 'wi_no_appr');
    assert.throws(() => prepLocked(root), /approve-start wi_no_appr --confirm human/);
    assert.deepStrictEqual(qaStoreFingerprint(root, 'wi_no_appr'), before);
    installPassingTestPackage(root);
    const cli = runCliTest(root);
    assert.notStrictEqual(cli.status, 0);
    assert.match(cli.stderr + cli.stdout, /approve-start wi_no_appr --confirm human/);
    assert.deepStrictEqual(qaStoreFingerprint(root, 'wi_no_appr'), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-APPR-2: governed test prep refused after requirements change', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_stale_req');
    projectMode.setDefinitionArtifact(root, {
      artifact: 'requirements',
      text: '# Requirements\n\nChanged scope for QA gate test.\n',
    });
    const before = qaStoreFingerprint(root, 'wi_stale_req');
    assert.throws(() => prepLocked(root), /approve-start wi_stale_req --confirm human/);
    assert.deepStrictEqual(qaStoreFingerprint(root, 'wi_stale_req'), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-APPR-3: governed test prep refused when story is off the backlog', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_off');
    const backlogPath = path.join(root, '.genesis', 'project', 'backlog.json');
    const backlog = JSON.parse(fs.readFileSync(backlogPath, 'utf-8'));
    backlog.stories = [];
    fs.writeFileSync(backlogPath, `${JSON.stringify(backlog, null, 2)}\n`, 'utf-8');
    const before = qaStoreFingerprint(root, 'wi_off');
    assert.throws(() => prepLocked(root), /not on the backlog/);
    assert.deepStrictEqual(qaStoreFingerprint(root, 'wi_off'), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-APPR-4: governed test finalize refused when approval went stale after prep', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_fin_stale');
    const prep = prepLocked(root);
    const beforeFinalize = qaStoreFingerprint(root, 'wi_fin_stale');
    projectMode.setDefinitionArtifact(root, {
      artifact: 'requirements',
      text: '# Requirements\n\nInvalidate between prep and finalize.\n',
    });
    const executed = { exitCode: 0, output: 'ok\n' };
    assert.throws(
      () => genesis.withGenesisStoreLock(root, () => run.finalizeRunTests(root, {}, prep, executed)),
      /approve-start wi_fin_stale --confirm human/
    );
    assert.deepStrictEqual(qaStoreFingerprint(root, 'wi_fin_stale'), beforeFinalize);
    assert.ok(prep.evidenceDirRel);
    const evidenceResults = path.join(root, prep.evidenceDirRel, 'test_results.json');
    assert.ok(!fs.existsSync(evidenceResults));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-APPR-5: governed test prep and finalize succeed with valid approval', () => {
  const root = mkdtemp();
  try {
    engageStoryAtQa(root, 'wi_ok');
    installPassingTestPackage(root);
    const cli = runCliTest(root);
    assert.strictEqual(cli.status, 0, cli.stderr + cli.stdout);
    const wi = genesis.readWorkItem(root, 'wi_ok');
    assert.ok((wi.qa_latest_generation ?? 0) >= 1);
    const qaJson = genesis.readQaResultsJson(root, 'wi_ok');
    assert.ok(qaJson && qaJson.final_passed);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('QA-APPR-6: one-off bug QA test prep still works without backlog approvals', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_bug' });
    const project = genesis.readProject(root);
    genesis.writeProject(root, {
      ...project,
      workflow_governance_engaged: true,
      revision: project.revision + 1,
    });
    genesis.createWorkItem(root, { work_item_id: 'wi_bug', work_item_type: 'bug' });
    genesis.startOneOffWork(root, 'wi_bug', {
      mode: 'interactive',
      initRun: () => ({ run_id: 'run-bug' }),
    });
    resetActiveForQaRuns(root, 'wi_bug');
    installPassingTestPackage(root);
    const prep = prepLocked(root);
    assert.strictEqual(prep.workItemId, 'wi_bug');
    genesis.withGenesisStoreLock(root, () =>
      run.finalizeRunTests(root, {}, prep, { exitCode: 0, output: 'ok\n' })
    );
    assert.ok((genesis.readWorkItem(root, 'wi_bug').qa_latest_generation ?? 0) >= 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});