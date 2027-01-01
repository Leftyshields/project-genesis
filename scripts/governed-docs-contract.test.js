'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const { execFileSync } = require('child_process');

const repoRoot = path.join(__dirname, '..');
const stateCli = path.join(repoRoot, 'scripts', 'genesis-state.js');
const commandsDir = path.join(repoRoot, '.cursor', 'commands');

const ARTIFACT_PATH_STEPS = new Set([
  'capture',
  'explore',
  'design_decisions',
  'create_plan',
  'pre_implementation_checklist',
  'code_review',
  'qa',
  'postmortem',
]);

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-docs-'));
}

function run(args, cwd) {
  return execFileSync('node', [stateCli, ...args], { cwd, encoding: 'utf-8' }).trim();
}

function collectArtifactPathStepsFromDocs() {
  const roots = [
    ...fs.readdirSync(commandsDir).map((f) => path.join(commandsDir, f)),
    path.join(repoRoot, 'README.md'),
    path.join(repoRoot, 'docs', 'GENESIS_STATE_V1.md'),
    path.join(repoRoot, '.cursor', 'commands', 'genesis_run.md'),
  ];
  const found = new Set();
  const re = /artifact-path\s+([a-z_]+)/g;
  for (const file of roots) {
    if (!fs.existsSync(file) || !file.endsWith('.md')) continue;
    const text = fs.readFileSync(file, 'utf-8');
    for (const m of text.matchAll(re)) {
      found.add(m[1]);
    }
  }
  return found;
}

test('genesis_run.md does not document stale CLI flags', () => {
  const text = fs.readFileSync(path.join(commandsDir, 'genesis_run.md'), 'utf-8');
  for (const line of text.split('\n')) {
    if (line.includes('start-story') || line.includes('approve-start') || line.includes('start-one-off')) {
      assert.ok(
        !/\[--autonomous\|--interactive\]/.test(line),
        `stale flag form on governed start line: ${line}`
      );
    }
  }
  assert.ok(!/migrate --work-item\s*</.test(text), 'migrate must use --work-item-id');
});

test('every artifact-path step named in docs succeeds under governance', () => {
  const mentioned = collectArtifactPathStepsFromDocs();
  for (const step of mentioned) {
    assert.ok(
      ARTIFACT_PATH_STEPS.has(step),
      `docs mention artifact-path ${step} but contract only allows standard steps (not execute_plan)`
    );
  }

  const root = mkdtemp();
  const genesis = require('../lib/genesis-test-only-api.js');
  try {
    run(['init-project', '--project-id', 'doc_app'], root);
    run(
      [
        'work-item',
        'create',
        '--id',
        'wi_doc',
        '--type',
        'story',
        '--capture-issue-id',
        'EPH-DOC',
      ],
      root
    );
    genesis.setActiveWorkItem(root, 'wi_doc');
    genesis.updateWorkItem(root, 'wi_doc', (d) => ({
      ...d,
      status: 'active',
      revision: d.revision + 1,
    }));
    for (const step of mentioned) {
      const out = run(['artifact-path', step], root);
      if (step === 'postmortem') {
        const parsed = JSON.parse(out);
        assert.ok(parsed.postmortem && parsed.closure);
      } else {
        assert.ok(out.length > 0 && !out.includes('No standard artifact'));
        const full = path.join(root, out);
        assert.ok(fs.existsSync(path.dirname(full)));
      }
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});