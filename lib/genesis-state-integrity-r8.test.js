'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const { fork, spawn } = require('child_process');

const genesis = require('./genesis-state.js');
const gfs = require('./genesis-fs.js');
const run = require('../scripts/genesis-run.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-r8-'));
}

function seedLegacy(root) {
  fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
  fs.writeFileSync(
    path.join(root, '.ai', 'context', 'run_config.json'),
    JSON.stringify({
      run_id: 'run-leg',
      issue_id: 'EPH-LEG',
      mode: 'interactive',
      steps: [{ name: 'postmortem', completed_at: 't', artifacts: [] }],
    }),
    'utf-8'
  );
  fs.writeFileSync(
    path.join(root, '.ai', 'context', 'last_capture.md'),
    '# Issue ID\nEPH-LEG\n',
    'utf-8'
  );
}

function completeMigration(root, wiId) {
  seedLegacy(root);
  genesis.initProjectStore(root, { project_id: 'proj_mig' });
  genesis.migrateLegacyRunConfig(root, { work_item_id: wiId });
}

test('BLOCKER: rerun completed migration with another active WI leaves migration complete', () => {
  const root = mkdtemp();
  try {
    completeMigration(root, 'wi_q');
    genesis.createWorkItem(root, { work_item_id: 'bug1', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'bug1');
    assert.strictEqual(genesis.readProject(root).active_work_item_id, 'bug1');
    const beforeMig = JSON.stringify(genesis.readMigrationState(root));
    const result = genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_q' });
    assert.ok(result.alreadyComplete);
    assert.strictEqual(JSON.stringify(genesis.readMigrationState(root)), beforeMig);
    assert.strictEqual(genesis.readMigrationState(root).status, 'complete');
    assert.strictEqual(genesis.readProject(root).active_work_item_id, 'bug1');
    genesis.updateWorkItem(root, 'bug1', (d) => ({
      ...d,
      status: 'active',
      run_id: 'run-bug1',
      steps_completed: [],
      revision: d.revision + 1,
    }));
    assert.doesNotThrow(() =>
      genesis.completeGovernedStep(root, {
        stepName: 'capture',
        gateArtifacts: [],
        skipGateCheck: true,
      })
    );
  } finally {
    genesis.__setMigrationTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('BLOCKER: rerun completed migration with edited migrated WI does not flip migration', () => {
  const root = mkdtemp();
  try {
    completeMigration(root, 'wi_edit');
    genesis.createWorkItem(root, { work_item_id: 'bug1', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'bug1');
    genesis.updateWorkItem(root, 'wi_edit', (d) => ({ ...d, revision: d.revision + 1 }));
    const before = genesis.readMigrationState(root).status;
    const result = genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_edit' });
    assert.ok(result.alreadyComplete);
    assert.strictEqual(genesis.readMigrationState(root).status, before);
    assert.strictEqual(genesis.readProject(root).active_work_item_id, 'bug1');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('BLOCKER: rerun completed migration with missing scoped cache does not lock project', () => {
  const root = mkdtemp();
  try {
    completeMigration(root, 'wi_cache');
    genesis.createWorkItem(root, { work_item_id: 'bug1', work_item_type: 'bug' });
    genesis.setActiveWorkItem(root, 'bug1');
    const scoped = genesis.scopedRunConfig(root, 'wi_cache');
    fs.rmSync(path.join(root, scoped), { force: true });
    const result = genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_cache' });
    assert.ok(result.alreadyComplete);
    assert.strictEqual(genesis.readMigrationState(root).status, 'complete');
    assert.strictEqual(genesis.readProject(root).active_work_item_id, 'bug1');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('dangling docs symlink cannot create file outside on write', () => {
  const root = mkdtemp();
  const outside = path.join(os.tmpdir(), `pg-dangle-docs-${process.pid}.txt`);
  try {
    fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    fs.symlinkSync(outside, path.join(root, 'docs', 'dangle-out'));
    assert.throws(
      () => gfs.writeFileSync(root, 'docs/dangle-out', 'escaped', 'utf-8'),
      /dangling|symbolic link|outside repository/i
    );
    assert.ok(!fs.existsSync(outside));
  } finally {
    try {
      fs.unlinkSync(outside);
    } catch {
      /* */
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('dangling root-level symlink cannot create file outside on write', () => {
  const root = mkdtemp();
  const outside = path.join(os.tmpdir(), `pg-dangle-root-${process.pid}.txt`);
  try {
    fs.symlinkSync(outside, path.join(root, 'root-dangle'));
    assert.throws(
      () => gfs.writeFileSync(root, 'root-dangle', 'escaped', 'utf-8'),
      /dangling|symbolic link|outside repository/i
    );
    assert.ok(!fs.existsSync(outside));
  } finally {
    try {
      fs.unlinkSync(outside);
    } catch {
      /* */
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('stale lock takeover refuses unlink when lock token changes under reclaim guard', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_race' });
    const lockRel = '.genesis/project/.store.lock';
    fs.writeFileSync(
      path.join(root, lockRel),
      `999999\n${os.hostname()}\ndead-token-race\n`,
      'utf-8'
    );
    genesis.__setStoreLockTestHooksForTests({
      beforeReclaimUnlink: () => {
        fs.writeFileSync(
          path.join(root, lockRel),
          `${process.pid}\n${os.hostname()}\nlive-token\n`,
          'utf-8'
        );
      },
    });
    assert.throws(
      () => genesis.__tryAcquireGenesisStoreLockForTests(root, 5),
      (e) => e.code === 'GENESIS_STORE_LOCK_BUSY'
    );
  } finally {
    genesis.__setStoreLockTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('stale lock takeover race: only one reclaimer unlinks the lock', async () => {
  const root = mkdtemp();
  const counterFile = path.join(root, 'reclaim-count.txt');
  const helper = path.join(root, 'reclaim-child.js');
  fs.writeFileSync(counterFile, '0', 'utf-8');
  fs.writeFileSync(
    helper,
    `const fs = require('fs');
const genesis = require(${JSON.stringify(path.join(__dirname, 'genesis-state.js'))});
const root = process.argv[2];
const counterFile = process.argv[3];
genesis.__setStoreLockTestHooksForTests({
  beforeReclaimUnlink: () => {
    const n = Number(fs.readFileSync(counterFile, 'utf-8')) + 1;
    fs.writeFileSync(counterFile, String(n), 'utf-8');
    const until = Date.now() + 200;
    while (Date.now() < until) {}
  },
});
try {
  genesis.__tryAcquireGenesisStoreLockForTests(root, 120);
  setInterval(() => {}, 1e9);
} catch (err) {
  process.exit(err.code === 'GENESIS_STORE_LOCK_BUSY' ? 2 : 1);
}
`,
    'utf-8'
  );
  genesis.initProjectStore(root, { project_id: 'proj_race2' });
  const lockRel = '.genesis/project/.store.lock';
  fs.writeFileSync(
    path.join(root, lockRel),
    `999999\n${os.hostname()}\ndead-token-race\n`,
    'utf-8'
  );
  const children = [fork(helper, [root, counterFile]), fork(helper, [root, counterFile])];
  const results = await Promise.all(
    children.map(
      (child) =>
        new Promise((resolve) => {
          const timer = setTimeout(() => {
            try {
              child.kill('SIGKILL');
            } catch {
              /* */
            }
            resolve('held');
          }, 600);
          child.on('exit', (code) => {
            clearTimeout(timer);
            resolve(code);
          });
        })
    )
  );
  assert.strictEqual(fs.readFileSync(counterFile, 'utf-8'), '1');
  assert.ok(results.includes(2) || results.includes('held'));
  fs.rmSync(root, { recursive: true, force: true });
});

test('adoption crash then rollback removes pre-tracked artifact copies', () => {
  const root = mkdtemp();
  try {
    seedLegacy(root);
    genesis.__setMigrationTestHooksForTests({ failBeforeAdoptionCopy: true });
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_adopt' }),
      /fail_before_adoption_copy/
    );
    genesis.__setMigrationTestHooksForTests(null);
    const scopedCapture = '.ai/context/genesis/runs/wi_adopt/artifacts/last_capture.md';
    assert.ok(!fs.existsSync(path.join(root, scopedCapture)));
    genesis.rollbackMigration(root);
    assert.ok(!fs.existsSync(path.join(root, scopedCapture)));
    assert.ok(!fs.existsSync(path.join(root, '.genesis', 'project', 'project.json')));
  } finally {
    genesis.__setMigrationTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('genesis-run test and log-decision take store lock when governance engaged', () => {
  const root = mkdtemp();
  const sleeper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' });
  try {
    completeMigration(root, 'wi_lock');
    fs.writeFileSync(
      path.join(root, '.genesis/project/.store.lock'),
      `${sleeper.pid}\n${os.hostname()}\nforeign\n`,
      'utf-8'
    );
    assert.throws(
      () => run.runTests(root, { testCommand: 'npm test' }),
      (e) => e.code === 'GENESIS_STORE_LOCK_BUSY'
    );
    assert.throws(
      () =>
        genesis.withGenesisStoreLock(root, () => {
          const { appendDecisionRow } = require('../scripts/decision-log.js');
          appendDecisionRow(root, 'p', 'd', 'w', 'e', 'r');
        }),
      (e) => e.code === 'GENESIS_STORE_LOCK_BUSY'
    );
  } finally {
    sleeper.kill('SIGKILL');
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('genesis-run status read-only when store lock busy', () => {
  const root = mkdtemp();
  const sleeper = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' });
  try {
    completeMigration(root, 'wi_gr');
    genesis.updateWorkItem(root, 'wi_gr', (d) => ({
      ...d,
      run_id: 'run-gr',
      steps_completed: [{ name: 'capture', completed_at: 't', artifacts: [], recoverability: 'local' }],
      revision: d.revision + 1,
    }));
    const cfgPath = genesis.scopedRunConfig(root, 'wi_gr');
    const before = fs.readFileSync(cfgPath, 'utf-8');
    fs.writeFileSync(
      path.join(root, '.genesis/project/.store.lock'),
      `${sleeper.pid}\n${os.hostname()}\nforeign\n`,
      'utf-8'
    );
    const { config, lockBusy } = run.getStatus(root);
    assert.ok(lockBusy);
    assert.ok(config);
    assert.strictEqual(fs.readFileSync(cfgPath, 'utf-8'), before);
  } finally {
    sleeper.kill('SIGKILL');
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('migration single interruption before delivery write retries without step reset', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({
        run_id: 'run-dd',
        issue_id: 'EPH-DD',
        mode: 'interactive',
        steps: [{ name: 'qa', completed_at: 't', artifacts: [] }],
      }),
      'utf-8'
    );
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'test_results.json'),
      JSON.stringify({ final_passed: true }),
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_dd' });
    genesis.__setMigrationTestHooksForTests({ failBeforeDeliveryWrite: true });
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_dd' }),
      /fail_before_delivery_write/
    );
    const wiInterrupted = genesis.readWorkItem(root, 'wi_dd');
    const migInterrupted = genesis.readMigrationState(root);
    assert.strictEqual(wiInterrupted.steps_completed.length, 1);
    assert.ok(!wiInterrupted.delivery_outcome);
    assert.strictEqual(
      genesis.__migrationWorkItemEditStateForTests(migInterrupted, wiInterrupted),
      'pending_interrupted'
    );
    genesis.__setMigrationTestHooksForTests(null);
    const finish = genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_dd' });
    assert.ok(finish.complete);
    const wiDone = genesis.readWorkItem(root, 'wi_dd');
    assert.strictEqual(wiDone.steps_completed.length, 1);
    assert.ok(wiDone.delivery_outcome);
    assert.strictEqual(genesis.readMigrationState(root).status, 'complete');
  } finally {
    genesis.__setMigrationTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('migration double interruption after delivery then before activation preserves steps', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'run_config.json'),
      JSON.stringify({
        run_id: 'run-dd2',
        issue_id: 'EPH-DD2',
        mode: 'interactive',
        steps: [{ name: 'qa', completed_at: 't', artifacts: [] }],
      }),
      'utf-8'
    );
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'test_results.json'),
      JSON.stringify({ final_passed: true }),
      'utf-8'
    );
    genesis.initProjectStore(root, { project_id: 'proj_dd2' });
    genesis.__setMigrationTestHooksForTests({ failAfterDeliveryUpdate: true });
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_dd2' }),
      /fail_after_delivery_update/
    );
    const wiAfterDelivery = genesis.readWorkItem(root, 'wi_dd2');
    assert.strictEqual(wiAfterDelivery.steps_completed.length, 1);
    assert.ok(wiAfterDelivery.delivery_outcome);
    assert.strictEqual(
      genesis.__migrationWorkItemEditStateForTests(
        genesis.readMigrationState(root),
        wiAfterDelivery
      ),
      'pending_complete'
    );
    genesis.__setMigrationTestHooksForTests({ failBeforeActivation: true });
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_dd2' }),
      /fail_before_activation/
    );
    assert.strictEqual(genesis.readWorkItem(root, 'wi_dd2').steps_completed.length, 1);
    genesis.__setMigrationTestHooksForTests(null);
    const finish = genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_dd2' });
    assert.ok(finish.complete);
    assert.strictEqual(genesis.readWorkItem(root, 'wi_dd2').steps_completed.length, 1);
  } finally {
    genesis.__setMigrationTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('status on uninitialized folder does not create .genesis/project', () => {
  const root = mkdtemp();
  try {
    assert.ok(!fs.existsSync(path.join(root, '.genesis', 'project')));
    const snap = genesis.buildStatusSnapshot(root);
    assert.ok(snap.status);
    assert.ok(!fs.existsSync(path.join(root, '.genesis', 'project')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rollback restores active pointer mirror from snapshot', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_active' });
    genesis.createWorkItem(root, { work_item_id: 'wi_a', work_item_type: 'story' });
    genesis.setActiveWorkItem(root, 'wi_a');
    const beforeActive = genesis.readActivePointer(root);
    seedLegacy(root);
    genesis.__setMigrationTestHooksForTests({ failAfterWorkItemWrite: true });
    assert.throws(
      () => genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_m2' }),
      /fail_after_work_item_write/
    );
    genesis.__setMigrationTestHooksForTests(null);
    genesis.rollbackMigration(root);
    assert.deepStrictEqual(genesis.readActivePointer(root), beforeActive);
    assert.strictEqual(genesis.readProject(root).active_work_item_id, 'wi_a');
  } finally {
    genesis.__setMigrationTestHooksForTests(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('alias outside .genesis pointing into store gets governed symlink rules', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_alias' });
    const realDir = path.join(root, 'real-store');
    fs.mkdirSync(realDir, { recursive: true });
    fs.rmSync(path.join(root, '.genesis', 'project'), { recursive: true, force: true });
    fs.symlinkSync(realDir, path.join(root, '.genesis', 'project'), 'dir');
    assert.throws(
      () => gfs.writeFileSync(root, '.genesis/project/project.json', '{}', 'utf-8'),
      /symbolic link/
    );
    fs.rmSync(path.join(root, '.genesis', 'project'));
    fs.mkdirSync(path.join(root, '.genesis', 'project'), { recursive: true });
    const projPath = path.join(root, '.genesis', 'project', 'project.json');
    fs.writeFileSync(
      projPath,
      `${JSON.stringify({ schema_version: '1.0.0', project_id: 'x', revision: 0 }, null, 2)}\n`,
      'utf-8'
    );
    fs.symlinkSync(projPath, path.join(root, 'shortcut-to-project.json'));
    assert.throws(
      () => gfs.writeFileSync(root, 'shortcut-to-project.json', '{}', 'utf-8'),
      /symbolic link|alias into governed/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('unlink removes symlink link without deleting target file', () => {
  const root = mkdtemp();
  try {
    const target = path.join(root, 'keep-me.txt');
    fs.writeFileSync(target, 'stay', 'utf-8');
    fs.symlinkSync(target, path.join(root, 'link-to-keep'));
    gfs.unlinkSync(root, 'link-to-keep');
    assert.ok(!fs.existsSync(path.join(root, 'link-to-keep')));
    assert.strictEqual(fs.readFileSync(target, 'utf-8'), 'stay');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});