'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const { execFileSync } = require('child_process');

const repoRoot = path.join(__dirname, '..');
const stateCli = path.join(repoRoot, 'scripts', 'genesis-state.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-readme-'));
}

function run(args, cwd) {
  return execFileSync('node', [stateCli, ...args], { cwd, encoding: 'utf-8' });
}

function extractFlagsFromMarkdown(filePath) {
  const text = fs.readFileSync(filePath, 'utf-8');
  const flags = new Set();
  for (const m of text.matchAll(/--[a-z][a-z0-9-]*/g)) {
    flags.add(m[0]);
  }
  return flags;
}

test('README walkthrough commands succeed in order', () => {
  const root = mkdtemp();
  const backlogPath = path.join(root, 'backlog.json');
  try {
    run(['init-project', '--project-id', 'my_app'], root);
    run(
      [
        'work-item',
        'create',
        '--id',
        'wi_login',
        '--type',
        'story',
        '--capture-issue-id',
        'EPH-LOGIN',
      ],
      root
    );
    run(
      [
        'work-item',
        'create',
        '--id',
        'wi_reports',
        '--type',
        'story',
        '--capture-issue-id',
        'EPH-REPORTS',
      ],
      root
    );
    fs.writeFileSync(
      backlogPath,
      JSON.stringify({
        stories: [
          { work_item_id: 'wi_login', priority: 1 },
          { work_item_id: 'wi_reports', priority: 2 },
        ],
      })
    );
    run(['backlog', 'set', '--file', backlogPath], root);
    run(['backlog', 'approve', '--confirm', 'human'], root);
    run(['eligible'], root);
    run(['approve-start', 'wi_login', '--mode', 'interactive', '--confirm', 'human'], root);
    run(['status'], root);
    const status = JSON.parse(run(['status'], root));
    assert.ok(status.suggested_next);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('documented genesis-state flags are accepted by CLI', () => {
  const root = mkdtemp();
  try {
    run(['init-project', '--project-id', 'flag_app'], root);
    const docs = [
      path.join(repoRoot, 'README.md'),
      path.join(repoRoot, 'docs', 'GENESIS_STATE_V1.md'),
      path.join(repoRoot, 'scripts', 'genesis-state.js'),
    ];
    const flags = new Set();
    for (const doc of docs) {
      for (const f of extractFlagsFromMarkdown(doc)) flags.add(f);
    }
    const required = [
      '--project-id',
      '--id',
      '--type',
      '--file',
      '--mode',
      '--note',
      '--evidence',
      '--work-item-id',
      '--epic-id',
      '--phase-id',
      '--capture-issue-id',
      '--depends-on',
    ];
    for (const f of required) {
      assert.ok(flags.has(f), `documented flag missing from docs: ${f}`);
    }
    assert.throws(
      () => run(['status', '--bogus-flag'], root),
      /Unknown argument/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});