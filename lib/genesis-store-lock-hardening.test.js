'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const { spawn, execFileSync } = require('child_process');

const stateCli = path.join(__dirname, '..', 'scripts', 'genesis-state.js');

const genesis = require('./genesis-state.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-lock-hard-'));
}

test('--force-local-lock is rejected on read-only genesis-state status', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_force_ro' });
    assert.throws(
      () => execFileSync('node', [stateCli, 'status', '--force-local-lock'], { cwd: root }),
      (err) => /not allowed/.test(String(err.stderr || err.stdout || err.message))
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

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
    const aged = new Date(Date.now() - genesis.STORE_LOCK_RECLAIM_MAX_AGE_MS - 2000);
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

    const emptyPath = path.join(root, lockRel);
    fs.writeFileSync(emptyPath, '', 'utf-8');
    const agedEmpty = new Date(Date.now() - genesis.STORE_LOCK_ORPHAN_GRACE_MS - 1000);
    fs.utimesSync(emptyPath, agedEmpty, agedEmpty);
    genesis.updateWorkItem(root, 'wi_a', (d) => ({ ...d, revision: d.revision + 1 }));
    assert.strictEqual(genesis.readWorkItem(root, 'wi_a').revision, 1);

    const legacyPath = path.join(root, lockRel);
    fs.writeFileSync(legacyPath, `999999\n`, 'utf-8');
    fs.utimesSync(legacyPath, agedEmpty, agedEmpty);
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
    genesis.__resetStoreLockForceLocalForTests();
    process.env[genesis.STORE_LOCK_FORCE_LOCAL_ENV] = '1';
    try {
      genesis.consumeStoreLockForceLocalFromEnv(root);
      genesis.__tryAcquireGenesisStoreLockForTests(root, 5);
      assert.ok(fs.existsSync(path.join(root, lockRel)));
    } finally {
      delete process.env[genesis.STORE_LOCK_FORCE_LOCAL_ENV];
      genesis.__resetStoreLockForceLocalForTests();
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

test('fresh empty store lock blocks writers until grace elapses', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_fresh_empty' });
    genesis.createWorkItem(root, { work_item_id: 'wi_empty', work_item_type: 'bug' });
    const lockRel = '.genesis/project/.store.lock';
    fs.writeFileSync(path.join(root, lockRel), '', 'utf-8');
    assert.throws(
      () => genesis.__tryAcquireGenesisStoreLockForTests(root, 2),
      (e) => e.code === 'GENESIS_STORE_LOCK_BUSY'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('two real processes never exceed one concurrent store lock holder', async () => {
  const root = mkdtemp();
  const counterFile = path.join(root, 'lock_depth.txt');
  fs.writeFileSync(counterFile, '0', 'utf-8');
  const childPath = path.join(__dirname, 'store-lock-exclusivity-child.js');
  genesis.initProjectStore(root, { project_id: 'proj_excl' });
  const a = spawn(process.execPath, [childPath, root, '60', counterFile]);
  const b = spawn(process.execPath, [childPath, root, '60', counterFile]);
  const codes = await Promise.all([
    new Promise((resolve) => a.on('exit', resolve)),
    new Promise((resolve) => b.on('exit', resolve)),
  ]);
  assert.strictEqual(codes[0], 0, 'child A saw concurrent lock holders');
  assert.strictEqual(codes[1], 0, 'child B saw concurrent lock holders');
  fs.rmSync(root, { recursive: true, force: true });
});

test('rollback without local_active snapshot removes active.json when it mirrors migrated wi', () => {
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

test('rollback without local_active snapshot keeps active.json when it points elsewhere', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_rb_other_active' });
    genesis.createWorkItem(root, { work_item_id: 'wi_rb', work_item_type: 'story' });
    genesis.createWorkItem(root, { work_item_id: 'wi_other', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_other');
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
    assert.ok(fs.existsSync(path.join(root, activeRel)));
    assert.strictEqual(genesis.readActivePointer(root).active_work_item_id, 'wi_other');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('linux two-process start ticks distinguish live holder from wrong ticks', { skip: process.platform !== 'linux' }, () => {
  const gfs = require('./genesis-fs.js');
  const sleeper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' });
  try {
    const liveTicks = gfs.readProcessStartTicks(sleeper.pid);
    assert.ok(liveTicks != null);
    assert.notStrictEqual(liveTicks, 1);
    const owner = genesis.parseStoreLockPayload(
      `${sleeper.pid}\n${os.hostname()}\ntok\n1\n`
    );
    assert.ok(!genesis.isStoreLockOwnerDefinitelyLive(owner));
  } finally {
    sleeper.kill('SIGKILL');
  }
});

test('stale store lock temp files are swept after orphan grace', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_tmp_sweep' });
    const tmpRel = '.genesis/project/.store.lock.tmp-deadbeef';
    const tmpPath = path.join(root, tmpRel);
    fs.writeFileSync(tmpPath, 'orphan\n', 'utf-8');
    const aged = new Date(Date.now() - genesis.STORE_LOCK_ORPHAN_GRACE_MS - 1000);
    fs.utimesSync(tmpPath, aged, aged);
    genesis.__tryAcquireGenesisStoreLockForTests(root, 5);
    assert.ok(!fs.existsSync(tmpPath));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('dead reclaim guard owner is removed before acquire', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_reclaim_dead' });
    const reclaimRel = '.genesis/project/.store.lock.reclaim';
    fs.writeFileSync(
      path.join(root, reclaimRel),
      `token-dead\n999999\n${os.hostname()}\n`,
      'utf-8'
    );
    genesis.__tryAcquireGenesisStoreLockForTests(root, 5);
    assert.ok(!fs.existsSync(path.join(root, reclaimRel)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});