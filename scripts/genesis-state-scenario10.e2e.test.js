'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const { execSync } = require('child_process');

const repoRoot = path.join(__dirname, '..');
const genesis = require('../lib/genesis-state.js');
const stateCli = path.join(repoRoot, 'scripts', 'genesis-state.js');
const runCli = path.join(repoRoot, 'scripts', 'genesis-run.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-gstate-e2e10-'));
}

function runNode(cli, args, cwd) {
  execSync(`node ${cli} ${args.join(' ')}`, { cwd, encoding: 'utf-8', stdio: 'pipe' });
}

function writeScopedCapture(cwd, workItemId, issueId) {
  const rel = `.ai/context/genesis/runs/${workItemId}/artifacts/last_capture.md`;
  const full = path.join(cwd, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, `# Issue ID\n${issueId}\n`, 'utf-8');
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

    runNode(stateCli, ['approve-start', 'wi_story_a'], root);
    runNode(stateCli, ['start-story', 'wi_story_a'], root);

    const capA = writeScopedCapture(root, 'wi_story_a', 'EPH-STORY-A');
    runNode(runCli, ['step-complete', 'capture', '--artifacts', capA], root);

    const wiA = genesis.readWorkItem(root, 'wi_story_a');
    assert.strictEqual(wiA.steps_completed.length, 1);
    assert.ok(wiA.steps_completed[0].artifacts[0].includes('wi_story_a'));

    genesis.updateWorkItem(root, 'wi_story_a', (d) => ({
      ...d,
      status: 'completed',
      workflow_position: 'none',
      revision: d.revision + 1,
    }));

    const eligible = JSON.parse(execSync(`node ${stateCli} eligible`, { cwd: root, encoding: 'utf-8' }));
    assert.strictEqual(eligible.eligible.length, 1);
    assert.strictEqual(eligible.eligible[0].work_item_id, 'wi_story_b');

    runNode(stateCli, ['approve-start', 'wi_story_b'], root);
    runNode(stateCli, ['start-story', 'wi_story_b'], root);
    const capB = writeScopedCapture(root, 'wi_story_b', 'EPH-STORY-B');
    runNode(runCli, ['step-complete', 'capture', '--artifacts', capB], root);

    const wiB = genesis.readWorkItem(root, 'wi_story_b');
    const wiAFinal = genesis.readWorkItem(root, 'wi_story_a');
    assert.strictEqual(wiAFinal.steps_completed.length, 1);
    assert.strictEqual(wiB.steps_completed.length, 1);
    assert.notStrictEqual(wiB.steps_completed[0].artifacts[0], wiAFinal.steps_completed[0].artifacts[0]);
    assert.ok(wiB.steps_completed[0].artifacts[0].includes('wi_story_b'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});