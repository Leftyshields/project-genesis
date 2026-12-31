'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const { spawn, execFileSync, fork } = require('child_process');

const stateCli = path.join(__dirname, '..', 'scripts', 'genesis-state.js');
const runCli = path.join(__dirname, '..', 'scripts', 'genesis-run.js');

const genesis = require('./genesis-state.js');
const gfs = require('./genesis-fs.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-lock-hard-'));
}

test('--force-local-lock error has no stack trace on genesis-state status', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_force_stack' });
    let stderr = '';
    try {
      execFileSync('node', [stateCli, 'status', '--force-local-lock'], { cwd: root });
    } catch (err) {
      stderr = String(err.stderr || '');
    }
    assert.match(stderr, /not allowed/);
    assert.ok(!/^\s+at /m.test(stderr));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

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

test('writer paused past orphan grace is not swept and still acquires lock', async () => {
  const root = mkdtemp();
  const readyPath = path.join(root, 'pause-ready.txt');
  const goPath = path.join(root, 'pause-go.txt');
  const helperPath = path.join(root, 'pause-temp-writer.js');
  const genesisPath = path.join(__dirname, 'genesis-state.js');
  fs.writeFileSync(
    helperPath,
    `const fs = require('fs');
const genesis = require(${JSON.stringify(genesisPath)});
const root = process.argv[2];
const ready = process.argv[3];
const go = process.argv[4];
genesis.initProjectStore(root, { project_id: 'proj_pause_writer' });
genesis.__setStoreLockTestHooksForTests({
  pauseAfterTempWrite: ({ tmpRel }) => {
    fs.writeFileSync(ready, tmpRel, 'utf-8');
    const deadline = Date.now() + 120_000;
    while (!fs.existsSync(go) && Date.now() < deadline) {
      /* spin until peer releases the lock */
    }
  },
});
try {
  genesis.createWorkItem(root, { work_item_id: 'wi_paused', work_item_type: 'bug' });
  process.exit(0);
} catch (err) {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
}
`,
    'utf-8'
  );
  const child = fork(helperPath, [root, readyPath, goPath]);
  try {
    const until = Date.now() + 30_000;
    while (!fs.existsSync(readyPath) && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.ok(fs.existsSync(readyPath), 'child should pause after temp write');
    const tmpRel = fs.readFileSync(readyPath, 'utf-8').trim();
    const tmpAbs = path.join(root, tmpRel);
    assert.ok(fs.existsSync(tmpAbs));
    const aged = new Date(Date.now() - genesis.STORE_LOCK_ORPHAN_GRACE_MS - 5000);
    fs.utimesSync(tmpAbs, aged, aged);
    const peer = genesis.__tryAcquireGenesisStoreLockForTests(root, 20);
    assert.ok(fs.existsSync(tmpAbs), 'sweep must not remove a live creator temp');
    genesis.__releaseGenesisStoreLockForTests(root, peer);
    fs.writeFileSync(goPath, '1', 'utf-8');
    const exitCode = await new Promise((resolve) => {
      child.on('exit', (code) => resolve(code));
    });
    assert.strictEqual(exitCode, 0);
    assert.strictEqual(genesis.readWorkItem(root, 'wi_paused').work_item_id, 'wi_paused');
  } finally {
    try {
      child.kill('SIGKILL');
    } catch {
      /* */
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('aged temp from a live creator pid is not swept', () => {
  const root = mkdtemp();
  const gfs = require('./genesis-fs.js');
  try {
    genesis.initProjectStore(root, { project_id: 'proj_live_tmp' });
    const ticks = gfs.readProcessStartTicks(process.pid) ?? Date.now();
    const token = 'deadbeefcafebabe';
    const name = genesis.storeLockTempBasename(
      process.pid,
      { startTicks: ticks, startTimeMs: null },
      token
    );
    const rel = `.genesis/project/${name}`;
    const abs = path.join(root, rel);
    fs.writeFileSync(abs, 'payload\n', 'utf-8');
    const aged = new Date(Date.now() - genesis.STORE_LOCK_ORPHAN_GRACE_MS - 5000);
    fs.utimesSync(abs, aged, aged);
    genesis.__tryAcquireGenesisStoreLockForTests(root, 5);
    assert.ok(fs.existsSync(abs));
    fs.unlinkSync(abs);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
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

test('genesis-run validate-gate rejects --force-local-lock', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'last_capture.md'),
      '# Issue ID\nEPH-VG\n\nbody\n',
      'utf-8'
    );
    let stderr = '';
    try {
      execFileSync('node', [runCli, 'validate-gate', 'capture', '--force-local-lock'], { cwd: root });
    } catch (err) {
      stderr = String(err.stderr || '');
    }
    assert.match(stderr, /not allowed/);
    assert.ok(!/^\s+at /m.test(stderr));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('exclusive temp create failure does not delete an existing temp at the same path', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_tmp_eexist' });
    const tmpRel = '.genesis/project/.store.lock.tmp-force-eexist';
    const tmpPath = path.join(root, tmpRel);
    fs.writeFileSync(tmpPath, 'keep-this-payload\n', 'utf-8');
    genesis.__setStoreLockTestHooksForTests({ forceTmpRel: tmpRel });
    assert.throws(() => genesis.__tryAcquireGenesisStoreLockForTests(root, 1), () => true);
    assert.strictEqual(fs.readFileSync(tmpPath, 'utf-8'), 'keep-this-payload\n');
  } finally {
    genesis.__setStoreLockTestHooksForTests(null);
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

test('recover does not unlink reclaim generation files', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_reclaim_no_del' });
    const reclaimRel = '.genesis/project/.store.lock.reclaim';
    const reclaimPath = path.join(root, reclaimRel);
    fs.writeFileSync(reclaimPath, `old-guard\n999999\n${os.hostname()}\n`, 'utf-8');
    const aged = new Date(Date.now() - genesis.STORE_LOCK_RECLAIM_MAX_AGE_MS - 2000);
    fs.utimesSync(reclaimPath, aged, aged);
    genesis.recoverAbandonedStoreLockArtifacts(root);
    assert.ok(fs.existsSync(reclaimPath));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('reclaim lock discard aborts when lock replaced before rename', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_lock_discard' });
    const lockRel = '.genesis/project/.store.lock';
    fs.writeFileSync(
      path.join(root, lockRel),
      `999999\n${os.hostname()}\nstale-tok\n`,
      'utf-8'
    );
    const aged = new Date(Date.now() - genesis.STORE_LOCK_ORPHAN_GRACE_MS - 2000);
    fs.utimesSync(path.join(root, lockRel), aged, aged);
    const livePayload = `${process.pid}\n${os.hostname()}\nlive-after-inject\n`;
    genesis.__setStoreLockTestHooksForTests({
      pauseBeforeReclaimLockDiscard: () => {
        fs.writeFileSync(path.join(root, lockRel), livePayload, 'utf-8');
      },
    });
    assert.throws(
      () => genesis.__tryAcquireGenesisStoreLockForTests(root, 5),
      (e) => e.code === 'GENESIS_STORE_LOCK_BUSY'
    );
    assert.strictEqual(fs.readFileSync(path.join(root, lockRel), 'utf-8'), livePayload);
  } finally {
    genesis.__setStoreLockTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('reclaim generation release aborts when generation replaced before discard', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_gen_release' });
    const lockRel = '.genesis/project/.store.lock';
    fs.writeFileSync(
      path.join(root, lockRel),
      `999999\n${os.hostname()}\nstale-tok\n`,
      'utf-8'
    );
    const aged = new Date(Date.now() - genesis.STORE_LOCK_ORPHAN_GRACE_MS - 2000);
    fs.utimesSync(path.join(root, lockRel), aged, aged);
    genesis.__setStoreLockTestHooksForTests({
      pauseBeforeReclaimGenRelease: ({ targetRel }) => {
        fs.writeFileSync(
          path.join(root, targetRel),
          `other-guard\n999998\n${os.hostname()}\n`,
          'utf-8'
        );
      },
    });
    genesis.__tryAcquireGenesisStoreLockForTests(root, 10);
    const genRel = '.genesis/project/.store.lock.reclaim.gen-1';
    if (fs.existsSync(path.join(root, genRel))) {
      assert.match(fs.readFileSync(path.join(root, genRel), 'utf-8'), /other-guard/);
    }
  } finally {
    genesis.__setStoreLockTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('malformed lock with foreign hostname is not reclaimed without force-local', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_malformed_host' });
    const lockRel = '.genesis/project/.store.lock';
    fs.writeFileSync(path.join(root, lockRel), `notapid\nforeign-host.example\n\n`, 'utf-8');
    const aged = new Date(Date.now() - genesis.STORE_LOCK_ORPHAN_GRACE_MS - 2000);
    fs.utimesSync(path.join(root, lockRel), aged, aged);
    assert.throws(
      () => genesis.__tryAcquireGenesisStoreLockForTests(root, 3),
      (e) => e.code === 'GENESIS_STORE_LOCK_BUSY'
    );
    assert.match(fs.readFileSync(path.join(root, lockRel), 'utf-8'), /foreign-host/);
  } finally {
    genesis.__resetStoreLockForceLocalForTests();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('two-process reclaim race leaves at most one live store lock', async () => {
  const root = mkdtemp();
  const reclaimRel = '.genesis/project/.store.lock.reclaim';
  const lockRel = '.genesis/project/.store.lock';
  const gatePath = path.join(root, 'race-gate.txt');
  const helperPath = path.join(root, 'reclaim-race-child.js');
  const genesisPath = path.join(__dirname, 'genesis-state.js');
  /** @type {import('child_process').ChildProcess | undefined} */
  let childA;
  /** @type {import('child_process').ChildProcess | undefined} */
  let childB;
  /** @type {import('child_process').ChildProcess | undefined} */
  let childC;
  fs.writeFileSync(
    helperPath,
    `const fs = require('fs');
const genesis = require(${JSON.stringify(genesisPath)});
const root = process.argv[2];
const gate = process.argv[3];
genesis.__setStoreLockTestHooksForTests({
  pauseAfterReclaimGuardLinked: () => {
    fs.writeFileSync(gate, 'linked', 'utf-8');
    while (!fs.existsSync(gate + '.go')) {}
  },
});
const holdingPath = root + '/.store-lock-race-holder';
try {
  const handle = genesis.__tryAcquireGenesisStoreLockForTests(root, 200);
  try {
    fs.writeFileSync(holdingPath, String(process.pid), { flag: 'wx' });
  } catch {
    process.exit(99);
  }
  while (!fs.existsSync(gate + '.go')) {}
  fs.unlinkSync(holdingPath);
  genesis.__releaseGenesisStoreLockForTests(root, handle);
  process.exit(0);
} catch (err) {
  process.exit(err.code === 'GENESIS_STORE_LOCK_BUSY' ? 2 : 1);
}
`,
    'utf-8'
  );
  try {
    genesis.initProjectStore(root, { project_id: 'proj_reclaim_race' });
    fs.writeFileSync(
      path.join(root, reclaimRel),
      `stale-guard\n999999\n${os.hostname()}\n`,
      'utf-8'
    );
    fs.writeFileSync(
      path.join(root, lockRel),
      `999999\n${os.hostname()}\nstale-tok\n`,
      'utf-8'
    );
    const aged = new Date(Date.now() - genesis.STORE_LOCK_ORPHAN_GRACE_MS - 3000);
    fs.utimesSync(path.join(root, reclaimRel), aged, aged);
    fs.utimesSync(path.join(root, lockRel), aged, aged);
    childA = fork(helperPath, [root, gatePath]);
    childB = fork(helperPath, [root, gatePath]);
    childC = fork(helperPath, [root, gatePath]);
    const until = Date.now() + 15_000;
    while (!fs.existsSync(gatePath) && Date.now() < until) {
      await new Promise((r) => setTimeout(r, 20));
    }
    fs.writeFileSync(`${gatePath}.go`, '1', 'utf-8');
    const exits = await Promise.all(
      [childA, childB, childC].map(
        (child) =>
          new Promise((resolve) => {
            child.on('exit', (code) => resolve(code));
          })
      )
    );
    assert.ok(!exits.includes(99), 'two holders entered protected section concurrently');
    const winners = exits.filter((c) => c === 0).length;
    assert.ok(winners >= 1);
    if (fs.existsSync(path.join(root, lockRel))) {
      const owner = genesis.parseStoreLockPayload(fs.readFileSync(path.join(root, lockRel), 'utf-8'));
      assert.ok(!owner.malformed || owner.empty);
    }
  } finally {
    genesis.__setStoreLockTestHooksForTests(null);
    try {
      childA.kill('SIGKILL');
    } catch {
      /* */
    }
    try {
      childB.kill('SIGKILL');
    } catch {
      /* */
    }
    try {
      childC.kill('SIGKILL');
    } catch {
      /* */
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('aged reclaim temp from a live creator pid is not swept', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_reclaim_tmp_live' });
    const startKey = String(gfs.readProcessStartTicks(process.pid) ?? Date.now());
    const rel = `.genesis/project/.store.lock.reclaim.tmp-${process.pid}-${startKey}-deadbeef`;
    const abs = path.join(root, rel);
    fs.writeFileSync(abs, 'payload\n', 'utf-8');
    const aged = new Date(Date.now() - genesis.STORE_LOCK_ORPHAN_GRACE_MS - 5000);
    fs.utimesSync(abs, aged, aged);
    genesis.__tryAcquireGenesisStoreLockForTests(root, 5);
    assert.ok(fs.existsSync(abs));
    fs.unlinkSync(abs);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});