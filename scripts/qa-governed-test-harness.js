'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const genesis = require('../lib/genesis-test-only-api.js');
const projectMode = require('../lib/genesis-project-mode.js');
const run = require('./genesis-run.js');
const { saveApprovedBacklog } = require('../tests/fixtures/approved-backlog.js');

const STEPS_BEFORE_QA = [
  'capture',
  'explore',
  'design_decisions',
  'create_plan',
  'pre_implementation_checklist',
  'code_review',
];

function mkdtemp(prefix = 'pg-qa-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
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

function seedLegacyWithUnhashedPass(root, options = {}) {
  const issueId = options.issueId ?? 'EPH-LEG';
  const runId = options.runId ?? 'run-legacy';
  const steps =
    options.steps ??
    STEPS_BEFORE_QA.map((name) => ({
      name,
      completed_at: '2020-01-01T00:00:00.000Z',
      artifacts: [],
    }));
  fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
  fs.writeFileSync(
    path.join(root, '.ai', 'context', 'run_config.json'),
    JSON.stringify({
      run_id: runId,
      issue_id: issueId,
      mode: 'interactive',
      steps,
    }),
    'utf-8'
  );
  fs.writeFileSync(
    path.join(root, '.ai', 'context', 'last_capture.md'),
    `# Issue ID\n${issueId}\n`,
    'utf-8'
  );
  fs.writeFileSync(
    path.join(root, '.ai', 'context', 'test_results.json'),
    `${JSON.stringify({ final_passed: true, command: 'npm test' }, null, 2)}\n`,
    'utf-8'
  );
}

function seedLegacyBeforeQaWithUnhashedPass(root, issueId = 'EPH-BUDDY') {
  seedLegacyWithUnhashedPass(root, { issueId });
}

function seedLegacyPastQaWithUnhashedPass(root, issueId = 'EPH-PAST') {
  seedLegacyWithUnhashedPass(root, {
    issueId,
    runId: 'run-past',
    steps: [
      ...STEPS_BEFORE_QA.map((name) => ({
        name,
        completed_at: '2020-01-01T00:00:00.000Z',
        artifacts: [],
      })),
      {
        name: 'qa',
        completed_at: '2020-01-01T00:00:00.000Z',
        artifacts: ['.ai/context/test_results.json'],
      },
    ],
  });
}

function seedLegacyPostmortemCompleteWithUnhashedPass(root, issueId = 'EPH-MIG-DONE') {
  seedLegacyWithUnhashedPass(root, {
    issueId,
    runId: 'run-mig-done',
    steps: [
      ...STEPS_BEFORE_QA.map((name) => ({
        name,
        completed_at: '2020-01-01T00:00:00.000Z',
        artifacts: [],
      })),
      {
        name: 'qa',
        completed_at: '2020-01-01T00:00:00.000Z',
        artifacts: ['.ai/context/test_results.json'],
      },
      {
        name: 'postmortem',
        completed_at: '2020-01-01T00:00:00.000Z',
        artifacts: [],
      },
    ],
  });
}

function resetActiveForQaRuns(root, wiId, runId) {
  const steps_completed = STEPS_BEFORE_QA.map((name) => ({
    name,
    completed_at: '2020-01-01T00:00:00.000Z',
    artifacts: [],
    artifact_content_hashes: {},
    recoverability: 'local',
  }));
  genesis.updateWorkItem(root, wiId, (d) => ({
    ...d,
    run_id: runId,
    status: 'active',
    workflow_position: 'qa',
    delivery_outcome: null,
    qa_latest_generation: d.qa_latest_generation ?? 0,
    steps_completed,
    revision: d.revision + 1,
  }));
  genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, wiId), null);
}

function engageStoryAtQa(root, wiId, projectId = 'proj_qa_governed') {
  seedLegacy(root);
  genesis.initProjectStore(root, { project_id: projectId });
  genesis.migrateLegacyRunConfig(root, { work_item_id: wiId });
  saveApprovedBacklog(root, { stories: [{ work_item_id: wiId, priority: 1 }] });
  genesis.recordStoryStartApproval(root, wiId, { confirm: 'human', mode: 'interactive' });
  genesis.setActiveWorkItem(root, wiId);
  resetActiveForQaRuns(root, wiId, 'run-qa');
}

function installPassingTestPackage(root) {
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify(
      {
        name: 'pg-qa-governed',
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

module.exports = {
  genesis,
  projectMode,
  run,
  STEPS_BEFORE_QA,
  mkdtemp,
  seedLegacyBeforeQaWithUnhashedPass,
  seedLegacyPastQaWithUnhashedPass,
  seedLegacyPostmortemCompleteWithUnhashedPass,
  engageStoryAtQa,
  installPassingTestPackage,
  prepLocked,
  finalizePass,
  changeRequirements,
  changeCriteria,
  reapproveStory,
  identicalReapprove,
  runGovernedTestPass,
};