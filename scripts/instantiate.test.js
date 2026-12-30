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

function mkdtemp() {
  const base = path.join(os.tmpdir(), 'pg-instantiate-test-');
  return fs.mkdtempSync(base);
}

test('instantiate.sh copies repo and e2e works', () => {
  const targetDir = mkdtemp();
  try {
    execSync(`sh "${scriptPath}" "${repoRoot}" "${targetDir}" --no-verify`, {
      cwd: repoRoot,
      stdio: 'pipe',
      encoding: 'utf-8',
    });

    // Critical files/dirs for e2e and workflow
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

test('instantiate.sh does not copy docs/design intake docs', () => {
  const targetDir = mkdtemp();
  try {
    execSync(`sh "${scriptPath}" "${repoRoot}" "${targetDir}" --no-verify`, {
      cwd: repoRoot,
      stdio: 'pipe',
      encoding: 'utf-8',
    });

    assert.ok(
      fs.existsSync(path.join(targetDir, 'docs', 'WORKFLOW_COURSE.md')),
      'other docs still copied'
    );
    const intakePath = path.join(targetDir, 'docs', 'design', 'multiplayer-intake.md');
    assert.ok(
      !fs.existsSync(intakePath),
      'docs/design multiplayer intake must not be copied into instantiated projects'
    );
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
});

test('instantiate.sh --force keeps pre-existing docs/design files', () => {
  const targetDir = mkdtemp();
  const keepPath = path.join(targetDir, 'docs', 'design', 'project-only.md');
  try {
    fs.mkdirSync(path.join(targetDir, 'docs', 'design'), { recursive: true });
    fs.writeFileSync(keepPath, 'stays\n', 'utf-8');

    execSync(`sh "${scriptPath}" "${repoRoot}" "${targetDir}" --force --no-verify`, {
      cwd: repoRoot,
      stdio: 'pipe',
      encoding: 'utf-8',
    });

    assert.ok(fs.existsSync(keepPath), 'pre-existing docs/design file survives forced instantiate');
    assert.strictEqual(
      fs.readFileSync(keepPath, 'utf-8'),
      'stays\n',
      'pre-existing file content unchanged'
    );
    assert.ok(
      !fs.existsSync(path.join(targetDir, 'docs', 'design', 'multiplayer-intake.md')),
      'source intake docs must not be copied on force'
    );
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
});
