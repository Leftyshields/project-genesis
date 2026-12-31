'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const { spawn } = require('child_process');

const genesis = require('./genesis-state.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-lock-hard-'));
}

test('abandoned reclaim file alone is removed so a writer can proceed', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_reclaim_only' });
    genesis.createWorkItem(root, { work_item_id: 'wi_after', work_item_type: 'bug' });
    const lockRel = '.genesis/project/.store.lock';
    const reclaimRel = '.genesis/project/.store.lock.reclaim';
    fs.writeFileSync(
      path.join(root, lockRel),
      `999999\n${os.hostname()}\ndead-token\n`,
      'utf-8'
    );
    const reclaimPath = path.join(root, reclaimRel);
    fs.writeFileSync(reclaimPath, 'orphan\n', 'utf-8');
    const aged = new Date(Date.now() - 2000);
    fs.utimesSync(reclaimPath, aged, aged);
    genesis.__tryAcquireGenesisStoreLockForTests(root, 5);
    assert.ok(fs.existsSync(path.join(root, lockRel)));
    assert.ok(!fs.existsSync(path.join(root, reclaimRel)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('empty and legacy-format store locks are reclaimed on this host', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_legacy_lock' });
    const lockRel = '.genesis/project/.store.lock';
    genesis.createWorkItem(root, { work_item_id: 'wi_a', work_item_type: 'bug' });

    fs.writeFileSync(path.join(root, lockRel), '', 'utf-8');
    genesis.updateWorkItem(root, 'wi_a', (d) => ({ ...d, revision: d.revision + 1 }));
    assert.strictEqual(genesis.readWorkItem(root, 'wi_a').revision, 1);

    fs.writeFileSync(path.join(root, lockRel), `999999\n`, 'utf-8');
    genesis.updateWorkItem(root, 'wi_a', (d) => ({ ...d, revision: d.revision + 1 }));
    assert.strictEqual(genesis.readWorkItem(root, 'wi_a').revision, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('reused pid with different start time is treated as stale on this host', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_pid_reuse' });
    genesis.createWorkItem(root, { work_item_id: 'wi_reuse', work_item_type: 'bug' });
    const lockRel = '.genesis/project/.store.lock';
    const wrongStart = Date.now() - 3_600_000;
    fs.writeFileSync(
      path.join(root, lockRel),
      `${process.pid}\n${os.hostname()}\nwrong-token\n${wrongStart}\n`,
      'utf-8'
    );
    genesis.updateWorkItem(root, 'wi_reuse', (d) => ({ ...d, revision: d.revision + 1 }));
    assert.strictEqual(genesis.readWorkItem(root, 'wi_reuse').revision, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('other-host lock is not reclaimed without force override', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_remote' });
    const lockRel = '.genesis/project/.store.lock';
    fs.writeFileSync(
      path.join(root, lockRel),
      `424242\nother-host.example\ntoken-remote\n`,
      'utf-8'
    );
    assert.throws(
      () => genesis.__tryAcquireGenesisStoreLockForTests(root, 3),
      (e) => e.code === 'GENESIS_STORE_LOCK_BUSY'
    );
    const prev = process.env[genesis.STORE_LOCK_FORCE_LOCAL_ENV];
    process.env[genesis.STORE_LOCK_FORCE_LOCAL_ENV] = '1';
    try {
      genesis.__tryAcquireGenesisStoreLockForTests(root, 5);
      assert.ok(fs.existsSync(path.join(root, lockRel)));
    } finally {
      if (prev === undefined) delete process.env[genesis.STORE_LOCK_FORCE_LOCAL_ENV];
      else process.env[genesis.STORE_LOCK_FORCE_LOCAL_ENV] = prev;
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('live holder keeps lock even if file mtime is old', () => {
  const root = mkdtemp();
  const sleeper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' });
  try {
    genesis.initProjectStore(root, { project_id: 'proj_live' });
    const lockPath = path.join(root, '.genesis/project/.store.lock');
    fs.writeFileSync(
      lockPath,
      `${sleeper.pid}\n${os.hostname()}\nlive-token\n`,
      'utf-8'
    );
    const stale = new Date(Date.now() - 200_000);
    fs.utimesSync(lockPath, stale, stale);
    assert.throws(
      () => genesis.__tryAcquireGenesisStoreLockForTests(root, 5),
      (e) => e.code === 'GENESIS_STORE_LOCK_BUSY'
    );
  } finally {
    sleeper.kill('SIGKILL');
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rollback without local_active snapshot removes active.json mirror', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_rb_active' });
    genesis.createWorkItem(root, { work_item_id: 'wi_rb', work_item_type: 'story' });
    genesis.setActiveWorkItem(root, 'wi_rb');
    const activeRel = '.ai/context/genesis/active.json';
    assert.ok(fs.existsSync(path.join(root, activeRel)));
    genesis.writeJsonAtomic(root, genesis.migrationStateFile(root), {
      schema_version: 1,
      status: 'failed',
      work_item_id: 'wi_rb',
      created_files: ['.genesis/project/work_items/wi_rb.json'],
      pre_rollback: { project: genesis.readProject(root), work_items: {} },
      step: 'work_item',
    });
    genesis.rollbackMigration(root);
    assert.ok(!fs.existsSync(path.join(root, activeRel)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});