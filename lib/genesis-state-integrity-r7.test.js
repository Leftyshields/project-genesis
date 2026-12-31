'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const { fork, spawn } = require('child_process');

const genesis = require('./genesis-state.js');
const stateCli = path.join(__dirname, '..', 'scripts', 'genesis-state.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-r7-'));
}

test('store lock: live holder prevents takeover even when lock file is aged', () => {
  const root = mkdtemp();
  const sleeper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' });
  try {
    genesis.initProjectStore(root, { project_id: 'proj_lock' });
    const lockRel = '.genesis/project/.store.lock';
    fs.writeFileSync(
      path.join(root, lockRel),
      `${sleeper.pid}\n${os.hostname()}\nother-process-token\n`,
      'utf-8'
    );
    const lockPath = path.join(root, lockRel);
    const stale = new Date(Date.now() - 200_000);
    fs.utimesSync(lockPath, stale, stale);
    assert.throws(
      () => genesis.__tryAcquireGenesisStoreLockForTests(root, 5),
      (err) => err.code === 'GENESIS_STORE_LOCK_BUSY'
    );
  } finally {
    sleeper.kill('SIGKILL');
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('store lock: dead owner pid on this host is reclaimed', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_reclaim' });
    const lockRel = '.genesis/project/.store.lock';
    assert.ok(
      genesis.isStoreLockOwnerDeadOnThisHost(
        { pid: 999999, hostname: os.hostname(), token: 'dead' },
        root,
        lockRel
      )
    );
    fs.writeFileSync(path.join(root, lockRel), `999999\n${os.hostname()}\nstale-token\n`, 'utf-8');
    genesis.__tryAcquireGenesisStoreLockForTests(root, 5);
    assert.ok(fs.existsSync(path.join(root, lockRel)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('status is read-only while another process holds the store lock', () => {
  const root = mkdtemp();
  const sleeper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' });
  try {
    genesis.initProjectStore(root, { project_id: 'proj_status' });
    genesis.createWorkItem(root, { work_item_id: 'wi_stat', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'wi_stat');
    genesis.updateWorkItem(root, 'wi_stat', (d) => ({
      ...d,
      status: 'active',
      run_id: 'run-stat',
      steps_completed: [{ name: 'capture', completed_at: 't', artifacts: [], recoverability: 'local' }],
      revision: d.revision + 1,
    }));
    genesis.writeJsonAtomic(root, genesis.scopedRunConfig(root, 'wi_stat'), {
      run_id: 'run-stat',
      work_item_id: 'wi_stat',
      halted: false,
      steps: [{ name: 'capture', completed_at: 't', artifacts: [] }],
    });
    fs.writeFileSync(
      path.join(root, '.genesis/project/.store.lock'),
      `${sleeper.pid}\n${os.hostname()}\nforeign-lock\n`,
      'utf-8'
    );
    const cfgRel = `.ai/context/genesis/runs/wi_stat/run_config.json`;
    const before = fs.readFileSync(path.join(root, cfgRel), 'utf-8');
    const snap = genesis.buildStatusSnapshot(root);
    assert.strictEqual(snap.readOnly, true);
    const after = fs.readFileSync(path.join(root, cfgRel), 'utf-8');
    assert.strictEqual(after, before);
  } finally {
    sleeper.kill('SIGKILL');
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('concurrent createWorkItem: exactly one succeeds', async () => {
  const root = mkdtemp();
  const helper = path.join(root, 'create-child.js');
  genesis.initProjectStore(root, { project_id: 'proj_cc' });
  fs.writeFileSync(
    helper,
    `const genesis = require(${JSON.stringify(path.join(__dirname, 'genesis-state.js'))});
const root = process.argv[2];
try {
  genesis.createWorkItem(root, { work_item_id: 'wi_same', work_item_type: 'bug' });
  process.exit(0);
} catch (err) {
  process.exit(err.message.includes('already exists') ? 2 : 1);
}
`,
    'utf-8'
  );
  const results = await Promise.all(
    [fork(helper, [root]), fork(helper, [root])].map(
      (child) =>
        new Promise((resolve) => {
          child.on('exit', (code) => resolve(code));
        })
    )
  );
  const winners = results.filter((c) => c === 0).length;
  const refused = results.filter((c) => c === 2).length;
  assert.strictEqual(winners, 1);
  assert.strictEqual(refused, 1);
  assert.ok(genesis.readWorkItem(root, 'wi_same'));
  fs.rmSync(root, { recursive: true, force: true });
});

test('migration retry activates after fail before activation', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({ run_id: 'run-act', issue_id: 'EPH-ACT', mode: 'interactive', steps: [] }),
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_act' });
    genesis.__setMigrationTestHooksForTests({ failBeforeActivation: true });
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_act' }),
      /fail_before_activation/
    );
    genesis.__setMigrationTestHooksForTests(null);
    assert.strictEqual(genesis.readProject(root).workflow_governance_engaged, false);
    const retry = genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_act' });
    assert.ok(retry.complete || retry.alreadyComplete);
    assert.strictEqual(genesis.readProject(root).workflow_governance_engaged, true);
    assert.strictEqual(genesis.readProject(root).active_work_item_id, 'wi_act');
  } finally {
    genesis.__setMigrationTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rollback after project write crash allows init-project', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({ run_id: 'run-rb', issue_id: 'EPH-RB', mode: 'interactive', steps: [] }),
      'utf-8'
    );
    genesis.__setMigrationTestHooksForTests({ failAfterProjectWrite: true });
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_rb' }),
      /fail_after_project_write/
    );
    genesis.__setMigrationTestHooksForTests(null);
    genesis.rollbackMigration(root);
    assert.ok(!genesis.stateStorePresent(root));
    genesis.initProjectStore(root, { project_id: 'proj_after_rollback' });
    assert.ok(genesis.readProject(root));
  } finally {
    genesis.__setMigrationTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rollback after work item write crash allows init-project', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({ run_id: 'run-rb2', issue_id: 'EPH-RB2', mode: 'interactive', steps: [] }),
      'utf-8'
    );
    genesis.__setMigrationTestHooksForTests({ failAfterWorkItemWrite: true });
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_rb2' }),
      /fail_after_work_item_write/
    );
    genesis.__setMigrationTestHooksForTests(null);
    genesis.rollbackMigration(root);
    assert.ok(!genesis.stateStorePresent(root));
    genesis.initProjectStore(root, { project_id: 'proj_rb2' });
  } finally {
    genesis.__setMigrationTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rollback after scoped run_config write crash allows init-project', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({ run_id: 'run-rb3', issue_id: 'EPH-RB3', mode: 'interactive', steps: [] }),
      'utf-8'
    );
    genesis.__setMigrationTestHooksForTests({ failAfterScopedRunConfigWrite: true });
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_rb3' }),
      /fail_after_scoped_run_config_write/
    );
    genesis.__setMigrationTestHooksForTests(null);
    genesis.rollbackMigration(root);
    assert.ok(!genesis.stateStorePresent(root));
    genesis.initProjectStore(root, { project_id: 'proj_rb3' });
  } finally {
    genesis.__setMigrationTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rollback after activation crash allows init-project', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({ run_id: 'run-rb4', issue_id: 'EPH-RB4', mode: 'interactive', steps: [] }),
      'utf-8'
    );
    genesis.__setMigrationTestHooksForTests({ failBeforeActivation: true });
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_rb4' }),
      /fail_before_activation/
    );
    genesis.__setMigrationTestHooksForTests(null);
    genesis.rollbackMigration(root);
    assert.ok(!genesis.stateStorePresent(root));
    genesis.initProjectStore(root, { project_id: 'proj_rb4' });
  } finally {
    genesis.__setMigrationTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});