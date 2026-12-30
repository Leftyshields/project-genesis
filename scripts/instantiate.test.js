'use strict';

/**
 * Tests for instantiate.sh: run script into a temp dir and assert e2e works.
 * Run from repo root: node --test scripts/instantiate.test.js
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');
const assert = require('assert');
const test = require('node:test');

const repoRoot = path.join(__dirname, '..');
const scriptPath = path.join(repoRoot, 'instantiate.sh');
const intakeRel = path.join('docs', 'design', 'multiplayer-intake.md');

function mkdtemp() {
  const base = path.join(os.tmpdir(), 'pg-instantiate-test-');
  return fs.mkdtempSync(base);
}

function pathForCpFallback() {
  const parts = process.env.PATH.split(path.delimiter).filter((dir) => {
    try {
      return !fs.existsSync(path.join(dir, 'rsync'));
    } catch {
      return true;
    }
  });
  if (!parts.some((dir) => fs.existsSync(path.join(dir, 'sh')))) {
    parts.unshift('/bin');
  }
  assert.ok(parts.length > 0, 'need a PATH without rsync for cp fallback tests');
  return parts.join(path.delimiter);
}

function runInstantiate(targetDir, extraArgs, options = {}) {
  const env = { ...process.env, ...(options.env || {}) };
  if (options.cpFallback) {
    env.PATH = pathForCpFallback();
  }
  execSync(`/bin/sh "${scriptPath}" "${repoRoot}" "${targetDir}" ${extraArgs}`, {
    cwd: repoRoot,
    stdio: 'pipe',
    encoding: 'utf-8',
    env,
  });
}

function assertNoIntakeCopied(targetDir, label) {
  assert.ok(
    fs.existsSync(path.join(targetDir, 'docs', 'WORKFLOW_COURSE.md')),
    `${label}: other docs still copied`
  );
  assert.ok(
    !fs.existsSync(path.join(targetDir, intakeRel)),
    `${label}: docs/design multiplayer intake must not be copied`
  );
}

test('instantiate.sh copies repo and e2e works', () => {
  const targetDir = mkdtemp();
  try {
    runInstantiate(targetDir, '--no-verify');

    assert.ok(fs.existsSync(path.join(targetDir, 'package.json')), 'package.json copied');
    assert.ok(fs.existsSync(path.join(targetDir, '.genome', 'mission.md')), '.genome copied');
    assert.ok(fs.existsSync(path.join(targetDir, '.cursor', 'commands')), '.cursor/commands copied');
    assert.ok(fs.existsSync(path.join(targetDir, 'docs')), 'docs/ copied');
    assert.ok(fs.existsSync(path.join(targetDir, 'lib')), 'lib/ copied');
    assert.ok(fs.existsSync(path.join(targetDir, 'scripts', 'run-path.js')), 'scripts/run-path.js copied');
    assert.ok(fs.existsSync(path.join(targetDir, 'scripts', 'genesis-run.js')), 'scripts/genesis-run.js copied');
    assert.ok(fs.existsSync(path.join(targetDir, '.cursor', 'commands', 'genesis_run.md')), 'genesis_run.md copied');
    assert.ok(fs.existsSync(path.join(targetDir, '.cursor', 'skills', 'verify', 'SKILL.md')), 'verify skill copied');
    assert.ok(fs.existsSync(path.join(targetDir, 'scripts', 'verify-genesis.sh')), 'verify-genesis.sh copied');
    assert.ok(fs.existsSync(path.join(targetDir, '.ai', 'context')), '.ai/context created');
    assert.ok(fs.statSync(path.join(targetDir, '.ai', 'context')).isDirectory());

    const pkg = JSON.parse(fs.readFileSync(path.join(targetDir, 'package.json'), 'utf-8'));
    assert.ok(pkg.scripts.test?.includes('node --test'), 'package.json defines organism test script');

    const runPathOut = execSync('node scripts/run-path.js .genome/mission.md', {
      cwd: targetDir,
      encoding: 'utf-8',
    });
    assert.ok(runPathOut.trim().startsWith('ok'), 'run-path.js succeeds');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
});

test('instantiate.sh rsync path excludes docs/design', () => {
  const targetDir = mkdtemp();
  try {
    runInstantiate(targetDir, '--no-verify');
    assertNoIntakeCopied(targetDir, 'rsync path');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
});

test('instantiate.sh cp fallback excludes docs/design', () => {
  const targetDir = mkdtemp();
  try {
    runInstantiate(targetDir, '--no-verify', { cpFallback: true });
    assertNoIntakeCopied(targetDir, 'cp fallback');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
});

test('instantiate.sh rsync path --force keeps same named docs/design file', () => {
  const targetDir = mkdtemp();
  const keepPath = path.join(targetDir, intakeRel);
  const marker = 'project-owned-intake\n';
  try {
    fs.mkdirSync(path.dirname(keepPath), { recursive: true });
    fs.writeFileSync(keepPath, marker, 'utf-8');

    runInstantiate(targetDir, '--force --no-verify');

    assert.strictEqual(fs.readFileSync(keepPath, 'utf-8'), marker, 'rsync: same named file not overwritten');
    const src = fs.readFileSync(path.join(repoRoot, intakeRel), 'utf-8');
    assert.notStrictEqual(fs.readFileSync(keepPath, 'utf-8'), src, 'rsync: target file must not be replaced by source');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
});

test('instantiate.sh cp fallback --force keeps same named docs/design file', () => {
  const targetDir = mkdtemp();
  const keepPath = path.join(targetDir, intakeRel);
  const marker = 'project-owned-intake\n';
  try {
    fs.mkdirSync(path.dirname(keepPath), { recursive: true });
    fs.writeFileSync(keepPath, marker, 'utf-8');

    runInstantiate(targetDir, '--force --no-verify', { cpFallback: true });

    assert.strictEqual(fs.readFileSync(keepPath, 'utf-8'), marker, 'cp fallback: same named file not overwritten');
    const src = fs.readFileSync(path.join(repoRoot, intakeRel), 'utf-8');
    assert.notStrictEqual(fs.readFileSync(keepPath, 'utf-8'), src, 'cp fallback: target file must not be replaced by source');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
});