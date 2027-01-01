'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { fork, execFileSync } = require('child_process');
const assert = require('assert');
const test = require('node:test');

const genesis = require('./genesis-test-only-api.js');
const gfs = require('./genesis-fs.js');

const stateCli = path.join(__dirname, '..', 'scripts', 'genesis-state.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-lock-'));
}

function listProjectDir(root) {
  const dir = path.join(root, '.genesis', 'project');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).sort();
}

test('two processes cannot hold the store lock at once from a clean store', async () => {
  const root = mkdtemp();
  const childPath = path.join(__dirname, 'store-lock-exclusivity-child.js');
  const counter = path.join(root, 'depth.txt');
  fs.writeFileSync(counter, '0', 'utf-8');
  try {
    genesis.initProjectStore(root, { project_id: 'proj_excl' });
    const holder = genesis.__tryAcquireGenesisStoreLockForTests(root, 5);
    const helperBusy = path.join(root, 'busy-child.js');
    fs.writeFileSync(
      helperBusy,
      `const genesis = require(${JSON.stringify(path.join(__dirname, 'genesis-state.js'))});
try { genesis.__tryAcquireGenesisStoreLockForTests(process.argv[2], 1); process.exit(9); }
catch (e) { process.exit(e && e.code === 'GENESIS_STORE_LOCK_BUSY' ? 0 : 1); }`,
      'utf-8'
    );
    const waiting = fork(helperBusy, [root]);
    const code = await new Promise((r) => waiting.on('exit', r));
    assert.strictEqual(code, 0);
    genesis.__releaseGenesisStoreLockForTests(root, holder);
    const after = fork(childPath, [root, '5', counter]);
    const code2 = await new Promise((r) => after.on('exit', r));
    assert.strictEqual(code2, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('existing stale lock is never taken over automatically', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_stale' });
    const lockRel = '.genesis/project/.store.lock';
    fs.writeFileSync(
      path.join(root, lockRel),
      `999999\n${os.hostname()}\nstale-token\n12345\n`,
      'utf-8'
    );
    let err;
    try {
      genesis.__tryAcquireGenesisStoreLockForTests(root, 2);
    } catch (e) {
      err = e;
    }
    assert.strictEqual(err?.code, 'GENESIS_STORE_LOCK_BUSY');
    assert.match(String(err.message), /store-lock-recovery/);
    assert.ok(fs.existsSync(path.join(root, lockRel)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

['empty', 'legacy', 'malformed', 'foreign'].forEach((kind) => {
  test(`existing ${kind} lock is refused with recovery guidance`, () => {
    const root = mkdtemp();
    try {
      genesis.initProjectStore(root, { project_id: `proj_${kind}` });
      const lockRel = '.genesis/project/.store.lock';
      const payloads = {
        empty: '\n',
        legacy: `999999\n${os.hostname()}\n`,
        malformed: 'notapid\n\n',
        foreign: `999999\nother-host.example\nab\n`,
      };
      fs.writeFileSync(path.join(root, lockRel), payloads[kind], 'utf-8');
      assert.throws(
        () => genesis.__tryAcquireGenesisStoreLockForTests(root, 2),
        /store lock is busy/
      );
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

test('read-only status while busy writes nothing under .genesis/project', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_ro_status' });
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_ro' });
    const handle = genesis.__tryAcquireGenesisStoreLockForTests(root, 5);
    const before = listProjectDir(root);
    genesis.buildStatusSnapshot(root);
    const after = listProjectDir(root);
    assert.deepStrictEqual(after, before);
    genesis.__releaseGenesisStoreLockForTests(root, handle);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('release removes the lock only when the token still matches', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_rel' });
    const handle = genesis.__tryAcquireGenesisStoreLockForTests(root, 5);
    const lockRel = handle.lockRel;
    fs.writeFileSync(path.join(root, lockRel), `1\n${os.hostname()}\nother\n`, 'utf-8');
    genesis.__releaseGenesisStoreLockForTests(root, handle);
    assert.ok(fs.existsSync(path.join(root, lockRel)));
    assert.throws(
      () => genesis.__tryAcquireGenesisStoreLockForTests(root, 1),
      (e) => e.code === 'GENESIS_STORE_LOCK_BUSY'
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('leftover lock temp files do not block acquisition', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_tmp_left' });
    const startField = genesis.storeLockStartFieldForPayload();
    const tmp = `.genesis/project/${genesis.storeLockTempBasename(process.pid, startField, 'leftover')}`;
    fs.writeFileSync(path.join(root, tmp), 'orphan\n', 'utf-8');
    const handle = genesis.__tryAcquireGenesisStoreLockForTests(root, 5);
    genesis.__releaseGenesisStoreLockForTests(root, handle);
    assert.ok(!fs.existsSync(path.join(root, '.genesis/project/.store.lock')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('exclusive temp create failure does not delete an existing temp at the same path', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_tmp_eexist' });
    const tmpRel = '.genesis/project/.store.lock.tmp-force-eexist';
    fs.writeFileSync(path.join(root, tmpRel), 'keep-this-payload\n', 'utf-8');
    genesis.__setStoreLockTestHooksForTests({ forceTmpRel: tmpRel });
    assert.throws(() => genesis.__tryAcquireGenesisStoreLockForTests(root, 1), () => true);
    assert.strictEqual(fs.readFileSync(path.join(root, tmpRel), 'utf-8'), 'keep-this-payload\n');
  } finally {
    genesis.__setStoreLockTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});