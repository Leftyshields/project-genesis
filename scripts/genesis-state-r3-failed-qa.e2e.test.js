'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const { execSync } = require('child_process');

const repoRoot = path.join(__dirname, '..');
const genesis = require('../lib/genesis-test-only-api.js');
const { STEP_ORDER } = require('./genesis-run.js');
const stateCli = path.join(repoRoot, 'scripts', 'genesis-state.js');
const runCli = path.join(repoRoot, 'scripts', 'genesis-run.js');

const STEP_SCOPED_BASENAMES = {
  capture: 'last_capture.md',
  explore: 'last_explore.md',
  design_decisions: 'design_decisions.md',
  create_plan: 'last_plan.md',
  pre_implementation_checklist: 'pre_implementation_result.md',
  code_review: 'code_review_changelog.md',
  postmortem: 'postmortem.md',
};

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-r3-qa-'));
}

function runNode(cli, args, cwd) {
  execSync(`node ${cli} ${args.join(' ')}`, { cwd, encoding: 'utf-8', stdio: 'pipe' });
}

function writeScopedArtifact(cwd, workItemId, stepName, issueId) {
  const base = STEP_SCOPED_BASENAMES[stepName];
  const rel = `.ai/context/genesis/runs/${workItemId}/artifacts/${base}`;
  const full = path.join(cwd, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  if (stepName === 'capture' || stepName === 'create_plan') {
    fs.writeFileSync(full, `# Issue ID\n${issueId}\n\n# Body\ncontent for ${stepName}\n`, 'utf-8');
  } else {
    fs.writeFileSync(full, `# ${stepName}\n\nDetail for gate validation.\n`, 'utf-8');
  }
  return rel;
}

test('R3: failed QA flow allows postmortem with failed delivery and blocks dependent', () => {
  const root = mkdtemp();
  const issueId = 'EPH-R3-FAIL';
  try {
    runNode(stateCli, ['init-project', '--project-id', 'proj_r3'], root);
    runNode(
      stateCli,
      [
        'work-item',
        'create',
        '--id',
        'wi_a',
        '--type',
        'story',
        '--capture-issue-id',
        issueId,
      ],
      root
    );
    runNode(
      stateCli,
      [
        'work-item',
        'create',
        '--id',
        'wi_b',
        '--type',
        'story',
        '--depends-on',
        'wi_a',
      ],
      root
    );
    const backlogPath = path.join(root, 'backlog.json');
    fs.writeFileSync(
      backlogPath,
      JSON.stringify({
        stories: [
          { work_item_id: 'wi_a', priority: 1 },
          { work_item_id: 'wi_b', priority: 2 },
        ],
      }),
      'utf-8'
    );
    runNode(stateCli, ['backlog', 'set', '--file', 'backlog.json'], root);
    runNode(stateCli, ['backlog', 'approve', '--confirm', 'human'], root);
    runNode(stateCli, ['approve-start', 'wi_a', '--mode', 'interactive', '--confirm', 'human'], root);
    runNode(stateCli, ['start-story', 'wi_a', '--mode', 'interactive'], root);

    const preQa = STEP_ORDER.slice(0, STEP_ORDER.indexOf('qa'));
    for (const step of preQa) {
      const art = writeScopedArtifact(root, 'wi_a', step, issueId);
      runNode(runCli, ['step-complete', step, '--artifacts', art], root);
    }

    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: 'r3-fail-fixture',
        private: true,
        scripts: { test: 'node -e "process.exit(1)"' },
      }),
      'utf-8'
    );
    try {
      runNode(runCli, ['test'], root);
    } catch {
      /* CLI exits nonzero when tests fail; JSON is still written */
    }

    const qaRel = genesis.scopedArtifactRel('wi_a', '.ai/context/test_results.json');
    const qaJson = JSON.parse(fs.readFileSync(path.join(root, qaRel), 'utf-8'));
    assert.strictEqual(qaJson.final_passed, false);
    const logRel = qaJson.attempts[0]?.log_file;
    assert.ok(logRel, 'QA results must record a log file path');
    assert.strictEqual(path.basename(logRel), 'test_run.log');
    assert.ok(logRel.includes('qa_exec_'));
    assert.ok(fs.existsSync(path.join(root, logRel)), 'QA log must be scoped with test results');

    assert.throws(() => {
      runNode(runCli, ['step-complete', 'qa', '--artifacts', qaRel], root);
    });

    const postRel = writeScopedArtifact(root, 'wi_a', 'postmortem', issueId);
    const closureRel = `.ai/context/genesis/runs/wi_a/artifacts/closure_${issueId}.md`;
    fs.writeFileSync(
      path.join(root, closureRel),
      `# Closure ${issueId}\n\nFailed QA; documented ship state.\n`,
      'utf-8'
    );
    runNode(
      runCli,
      ['step-complete', 'postmortem', '--artifacts', `${postRel},${closureRel}`],
      root
    );

    const wiA = genesis.readWorkItem(root, 'wi_a');
    assert.strictEqual(wiA.status, 'completed');
    assert.strictEqual(wiA.delivery_outcome, 'failed');
    assert.ok(!wiA.steps_completed.some((s) => s.name === 'qa'));

    const eligible = genesis.listEligibleStories(root);
    assert.ok(!eligible.eligible.some((e) => e.work_item_id === 'wi_b'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});