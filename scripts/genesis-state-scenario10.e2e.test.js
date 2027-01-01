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
  qa: 'test_results.json',
  postmortem: 'postmortem.md',
};

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-gstate-e2e10-'));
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
    fs.writeFileSync(full, `# Issue ID\n${issueId}\n`, 'utf-8');
  } else if (stepName === 'qa') {
    fs.writeFileSync(full, '{"final_passed":true}\n', 'utf-8');
  } else {
    fs.writeFileSync(full, `# ${stepName}\n`, 'utf-8');
  }
  return rel;
}

test('scenario 10 epic two stories dependency and artifact isolation via CLI', () => {
  const root = mkdtemp();
  try {
    runNode(stateCli, ['init-project', '--project-id', 'proj_epic10'], root);
    runNode(
      stateCli,
      [
        'work-item',
        'create',
        '--id',
        'wi_story_a',
        '--type',
        'story',
        '--epic-id',
        'epic_two',
      ],
      root
    );
    runNode(
      stateCli,
      [
        'work-item',
        'create',
        '--id',
        'wi_story_b',
        '--type',
        'story',
        '--epic-id',
        'epic_two',
        '--depends-on',
        'wi_story_a',
      ],
      root
    );
    const backlogFile = path.join(root, 'backlog.json');
    fs.writeFileSync(
      backlogFile,
      JSON.stringify({
        stories: [
          { work_item_id: 'wi_story_a', priority: 1 },
          { work_item_id: 'wi_story_b', priority: 2 },
        ],
      }),
      'utf-8'
    );
    runNode(stateCli, ['backlog', 'set', '--file', 'backlog.json'], root);
    runNode(stateCli, ['backlog', 'approve', '--confirm', 'human'], root);

    runNode(stateCli, ['approve-start', 'wi_story_a', '--confirm', 'human'], root);
    runNode(stateCli, ['start-story', 'wi_story_a'], root);

    const issueA = 'EPH-STORY-A';
    for (const step of STEP_ORDER) {
      let art;
      if (step === 'postmortem') {
        art = writeScopedArtifact(root, 'wi_story_a', step, issueA);
        const closureRel = `.ai/context/genesis/runs/wi_story_a/artifacts/closure_${issueA}.md`;
        fs.writeFileSync(
          path.join(root, closureRel),
          `# Closure ${issueA}\n\nStory A shipped for epic test.\n`,
          'utf-8'
        );
        art = `${art},${closureRel}`;
      } else if (step === 'qa') {
        fs.writeFileSync(
          path.join(root, 'package.json'),
          JSON.stringify({
            name: 'epic10-fixture',
            private: true,
            scripts: { test: 'node -e "process.exit(0)"' },
          }),
          'utf-8'
        );
        runNode(runCli, ['test'], root);
        art = genesis.scopedArtifactRel('wi_story_a', '.ai/context/test_results.json');
      } else {
        art = writeScopedArtifact(root, 'wi_story_a', step, issueA);
      }
      runNode(runCli, ['step-complete', step, '--artifacts', art], root);
    }

    const wiA = genesis.readWorkItem(root, 'wi_story_a');
    assert.strictEqual(wiA.status, 'completed');
    assert.strictEqual(wiA.steps_completed.length, STEP_ORDER.length);
    assert.ok(wiA.steps_completed[0].artifacts[0].includes('wi_story_a'));

    const eligible = JSON.parse(execSync(`node ${stateCli} eligible`, { cwd: root, encoding: 'utf-8' }));
    assert.strictEqual(eligible.eligible.length, 1);
    assert.strictEqual(eligible.eligible[0].work_item_id, 'wi_story_b');

    runNode(stateCli, ['approve-start', 'wi_story_b', '--confirm', 'human'], root);
    runNode(stateCli, ['start-story', 'wi_story_b'], root);
    const capAPath = genesis.scopedArtifactRel('wi_story_a', '.ai/context/last_capture.md');
    assert.throws(() => {
      runNode(runCli, ['step-complete', 'capture', '--artifacts', capAPath], root);
    });
    const capB = writeScopedArtifact(root, 'wi_story_b', 'capture', 'EPH-STORY-B');
    runNode(runCli, ['step-complete', 'capture', '--artifacts', capB], root);

    const wiB = genesis.readWorkItem(root, 'wi_story_b');
    const wiAFinal = genesis.readWorkItem(root, 'wi_story_a');
    assert.strictEqual(wiAFinal.steps_completed.length, STEP_ORDER.length);
    assert.strictEqual(wiB.steps_completed.length, 1);
    assert.notStrictEqual(wiB.steps_completed[0].artifacts[0], wiAFinal.steps_completed[0].artifacts[0]);
    assert.ok(wiB.steps_completed[0].artifacts[0].includes('wi_story_b'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});