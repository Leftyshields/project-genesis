'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const genesis = require('./genesis-test-only-api.js');
const { initRun } = require('../scripts/genesis-run.js');

function makeSymlinkedRoot() {
  const real = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-real-repo-'));
  const link = path.join(os.tmpdir(), `pg-repo-link-${process.pid}-${Date.now()}`);
  fs.symlinkSync(real, link, 'dir');
  return {
    repoRoot: link,
    cleanup: () => {
      try {
        fs.unlinkSync(link);
      } catch {
        /* already gone */
      }
      fs.rmSync(real, { recursive: true, force: true });
    },
  };
}

function makeRootUnderSymlinkParent() {
  const realParent = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-parent-real-'));
  const parentLink = path.join(os.tmpdir(), `pg-parent-link-${process.pid}-${Date.now()}`);
  fs.symlinkSync(realParent, parentLink, 'dir');
  const repoRoot = path.join(parentLink, 'repo');
  fs.mkdirSync(repoRoot, { recursive: true });
  return {
    repoRoot,
    cleanup: () => {
      try {
        fs.unlinkSync(parentLink);
      } catch {
        /* already gone */
      }
      fs.rmSync(realParent, { recursive: true, force: true });
    },
  };
}

function seedLegacyCapture(repoRoot) {
  fs.mkdirSync(path.join(repoRoot, '.ai', 'context'), { recursive: true });
  fs.writeFileSync(
    path.join(repoRoot, '.ai', 'context', 'last_capture.md'),
    '# Issue ID\nEPH-LINK\n\nCapture body for symlink root tests.\n',
    'utf-8'
  );
}

test('symlinked repo root: initRun and initProjectStore', () => {
  const { repoRoot, cleanup } = makeSymlinkedRoot();
  try {
    seedLegacyCapture(repoRoot);
    const cfg = initRun(repoRoot, { mode: 'interactive' });
    assert.ok(cfg.run_id);
    genesis.initProjectStore(repoRoot, { project_id: 'proj_link' });
    assert.strictEqual(genesis.readProject(repoRoot).project_id, 'proj_link');
  } finally {
    cleanup();
  }
});

test('symlinked repo root: migrate legacy run', () => {
  const { repoRoot, cleanup } = makeSymlinkedRoot();
  try {
    seedLegacyCapture(repoRoot);
    fs.writeFileSync(
      path.join(repoRoot, '.ai', 'context', 'run_config.json'),
      JSON.stringify({
        run_id: 'run-link',
        issue_id: 'EPH-LINK',
        mode: 'interactive',
        steps: [{ name: 'capture', status: 'completed', completed_at: 't', artifacts: [] }],
      }),
      'utf-8'
    );
    genesis.initProjectStore(repoRoot, { project_id: 'proj_mig_link' });
    genesis.migrateLegacyRunConfig(repoRoot, { work_item_id: 'wi_link' });
    assert.ok(genesis.readWorkItem(repoRoot, 'wi_link'));
  } finally {
    cleanup();
  }
});

test('symlinked repo root: start-one-off', () => {
  const { repoRoot, cleanup } = makeSymlinkedRoot();
  try {
    seedLegacyCapture(repoRoot);
    genesis.initProjectStore(repoRoot, { project_id: 'proj_oneoff' });
    genesis.createWorkItem(repoRoot, {
      work_item_id: 'wi_bug',
      work_item_type: 'bug',
      capture_issue_id: 'EPH-BUG',
    });
    const result = genesis.startOneOffWork(repoRoot, 'wi_bug', {
      initRun: (r, o) =>
        initRun(r, {
          ...o,
          mode: 'interactive',
          authorizedByStateCli: true,
          workItemId: 'wi_bug',
        }),
    });
    assert.ok(result.run?.run_id);
  } finally {
    cleanup();
  }
});

test('repo root under symlinked parent: initProjectStore', () => {
  const { repoRoot, cleanup } = makeRootUnderSymlinkParent();
  try {
    genesis.initProjectStore(repoRoot, { project_id: 'proj_parent_link' });
    assert.ok(genesis.readProject(repoRoot));
  } finally {
    cleanup();
  }
});