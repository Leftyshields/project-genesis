'use strict';

/**
 * Genesis project and backlog state (State Foundation v1).
 *
 * Usage:
 *   node scripts/genesis-state.js init-project --project-id <id>
 *   node scripts/genesis-state.js status
 *   node scripts/genesis-state.js work-item create --id <id> [--type story|bug] ...
 *   node scripts/genesis-state.js backlog set --file <json>
 *   node scripts/genesis-state.js eligible
 *   node scripts/genesis-state.js approve-start <work_item_id> [--mode interactive|autonomous] [--note text]
 *   node scripts/genesis-state.js start-story <work_item_id> [--mode interactive|autonomous]
 *   node scripts/genesis-state.js start-one-off <work_item_id> [--mode interactive|autonomous]
 *   node scripts/genesis-state.js clear-halt <work_item_id>
 *   node scripts/genesis-state.js artifact-path <step>
 *   node scripts/genesis-state.js baseline record --evidence <path> [--note text]
 *   node scripts/genesis-state.js migrate --work-item-id <id>
 *   node scripts/genesis-state.js migrate rollback [--force]
 *
 * Add --force-local-lock to any mutating command to take over a lock from another host (only after that host is done).
 *   node scripts/genesis-state.js artifact-path <step>
 */

const path = require('path');
const gfs = require('../lib/genesis-fs.js');
const genesis = require('../lib/genesis-state.js');
const { initRun } = require('./genesis-run.js');

function usage() {
  console.log(`Usage:
  node scripts/genesis-state.js init-project --project-id <id>
  node scripts/genesis-state.js status
    (may repair run_config and decisions; read only while the store lock is busy; exits 1 if state can't be repaired)
  node scripts/genesis-state.js work-item create --id <id> [--type story|bug|design_investigation|adhoc] [--epic-id <id>] [--phase-id <id>] [--capture-issue-id <id>] [--depends-on a,b] [--direct-workflow]
  node scripts/genesis-state.js backlog set --file <path>
  node scripts/genesis-state.js eligible
  node scripts/genesis-state.js approve-start <work_item_id> [--mode interactive|autonomous] [--note text]
  node scripts/genesis-state.js start-story <work_item_id> [--mode interactive|autonomous]
  node scripts/genesis-state.js start-one-off <work_item_id> [--mode interactive|autonomous]
  node scripts/genesis-state.js clear-halt <work_item_id>
  node scripts/genesis-state.js artifact-path <step>
  node scripts/genesis-state.js baseline record --evidence <path> [--note text]
  node scripts/genesis-state.js migrate --work-item-id <id>
  node scripts/genesis-state.js migrate rollback [--force]

Add --force-local-lock to any mutating command to take over a lock from another host (only after that host is done).

Run init-project before migrate. The legacy workflow keeps working until you migrate or start a story.`);
}

function parseFlag(argv, name) {
  const idx = argv.indexOf(name);
  if (idx === -1 || !argv[idx + 1]) return null;
  return argv[idx + 1];
}

const KNOWN_FLAGS = new Set([
  '--project-id',
  '--id',
  '--type',
  '--epic-id',
  '--phase-id',
  '--capture-issue-id',
  '--depends-on',
  '--direct-workflow',
  '--file',
  '--mode',
  '--note',
  '--evidence',
  '--work-item-id',
  '--help',
  '--force',
  '--force-local-lock',
]);

const VALUELESS_FLAGS = new Set(['--direct-workflow', '--help', '--force', '--force-local-lock']);

function assertNoUnknownFlags(argv, options = {}) {
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    if (token === '--force' && !options.allowForce) {
      throw new Error('--force is only allowed with migrate rollback');
    }
    if (KNOWN_FLAGS.has(token)) {
      if (VALUELESS_FLAGS.has(token)) continue;
      if (!argv[i + 1] || argv[i + 1].startsWith('--')) {
        throw new Error(`Missing value for ${token}`);
      }
      i += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${token}`);
  }
}

if (require.main === module) {
  const repoRoot = process.cwd();
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  const forceLocal = argv.includes('--force-local-lock');

  try {
    if (!cmd || cmd === '--help') {
      usage();
      process.exit(cmd ? 0 : 1);
    }
    if (forceLocal) {
      genesis.assertForceLocalLockAllowedForCommand(cmd, 'state', argv);
    }
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }

  try {
    if (genesis.shouldApplyStoreLockForceLocal(repoRoot, cmd, 'state', argv)) {
      genesis.consumeStoreLockForceLocalFromEnv(repoRoot);
      if (forceLocal) {
        genesis.setStoreLockForceLocalCli(repoRoot);
      }
    }
    const allowForce = cmd === 'migrate' && argv[1] === 'rollback';
    assertNoUnknownFlags(argv.slice(1), { allowForce });

    if (cmd === 'init-project') {
      const projectId = parseFlag(argv, '--project-id');
      if (!projectId) throw new Error('init-project requires --project-id');
      const record = genesis.initProjectStore(repoRoot, { project_id: projectId });
      console.log(JSON.stringify(record, null, 2));
    } else if (cmd === 'status') {
      let snap;
      let exitCode = 0;
      try {
        snap = genesis.buildStatusSnapshot(repoRoot);
      } catch (err) {
        console.error(err.message);
        process.exit(1);
      }
      console.log(JSON.stringify(snap.status, null, 2));
      if (snap.readOnly) {
        console.error(
          'status: another process holds the store lock, so nothing was repaired or written.'
        );
      }
      if (exitCode) process.exit(exitCode);
    } else if (cmd === 'work-item' && argv[1] === 'create') {
      const id = parseFlag(argv, '--id');
      if (!id) throw new Error('work-item create requires --id');
      const type = parseFlag(argv, '--type') || 'story';
      if (type === 'story' && argv.includes('--direct-workflow')) {
        throw new Error('--direct-workflow is not allowed for story work items; use start-one-off types');
      }
      const dependsRaw = parseFlag(argv, '--depends-on');
      const record = genesis.createWorkItem(repoRoot, {
        work_item_id: id,
        work_item_type: type,
        epic_id: parseFlag(argv, '--epic-id'),
        phase_id: parseFlag(argv, '--phase-id'),
        capture_issue_id: parseFlag(argv, '--capture-issue-id'),
        depends_on: dependsRaw ? dependsRaw.split(',').map((s) => s.trim()) : [],
        direct_workflow: type !== 'story' && argv.includes('--direct-workflow'),
      });
      console.log(JSON.stringify(record, null, 2));
    } else if (cmd === 'backlog' && argv[1] === 'set') {
      const file = parseFlag(argv, '--file');
      if (!file) throw new Error('backlog set requires --file');
      const rel = path.relative(repoRoot, path.resolve(repoRoot, file)).replace(/\\/g, '/');
      const data = JSON.parse(gfs.readFileSync(repoRoot, rel, 'utf-8'));
      genesis.saveBacklog(repoRoot, data);
      console.log(JSON.stringify({ saved: true }, null, 2));
    } else if (cmd === 'eligible') {
      console.log(JSON.stringify(genesis.listEligibleStories(repoRoot), null, 2));
    } else if (cmd === 'approve-start') {
      const workItemId = argv[1];
      if (!workItemId) throw new Error('approve-start requires work_item_id');
      const note = parseFlag(argv, '--note');
      const modeAppr = parseFlag(argv, '--mode');
      const record = genesis.recordStoryStartApproval(repoRoot, workItemId, {
        note: note || undefined,
        mode: modeAppr || undefined,
      });
      console.log(JSON.stringify(record, null, 2));
    } else if (cmd === 'start-story') {
      const workItemId = argv[1];
      if (!workItemId) throw new Error('start-story requires work_item_id');
      const mode = parseFlag(argv, '--mode');
      const result = genesis.startStoryDevelopment(repoRoot, workItemId, {
        mode: mode || undefined,
        initRun,
      });
      console.log(JSON.stringify(result, null, 2));
    } else if (cmd === 'start-one-off') {
      const workItemId = argv[1];
      if (!workItemId) throw new Error('start-one-off requires work_item_id');
      const mode = parseFlag(argv, '--mode');
      const result = genesis.startOneOffWork(repoRoot, workItemId, {
        mode: mode || undefined,
        initRun,
      });
      console.log(JSON.stringify(result, null, 2));
    } else if (cmd === 'baseline' && argv[1] === 'record') {
      const note = parseFlag(argv, '--note');
      const evidence = parseFlag(argv, '--evidence');
      if (!evidence) throw new Error('baseline record requires --evidence <path>');
      const project = genesis.recordOperationalBaseline(repoRoot, {
        note: note || undefined,
        evidence_path: evidence,
      });
      console.log(JSON.stringify(project, null, 2));
    } else if (cmd === 'migrate' && argv[1] === 'rollback') {
      const force = argv.includes('--force');
      const result = genesis.rollbackMigration(repoRoot, { force });
      console.log(JSON.stringify(result, null, 2));
    } else if (cmd === 'migrate') {
      const workItemId = parseFlag(argv, '--work-item-id');
      if (!workItemId) throw new Error('migrate requires --work-item-id');
      const result = genesis.migrateLegacyRunConfig(repoRoot, { work_item_id: workItemId });
      console.log(JSON.stringify(result, null, 2));
    } else if (cmd === 'clear-halt') {
      const workItemId = argv[1];
      if (!workItemId) throw new Error('clear-halt requires work_item_id');
      const wi = genesis.clearWorkItemHalt(repoRoot, workItemId);
      console.log(JSON.stringify(wi, null, 2));
    } else if (cmd === 'artifact-path') {
      const stepName = argv[1];
      if (!stepName) throw new Error('artifact-path requires step name');
      if (stepName === 'postmortem') {
        const workItemId = genesis.activeWorkItemId(repoRoot);
        if (!workItemId) throw new Error('Active work item required for postmortem paths');
        const wi = genesis.readWorkItem(repoRoot, workItemId);
        const issue = genesis.validateCaptureIssueIdForArtifactFilename(
          wi?.capture_issue_id || 'ISSUE_ID'
        );
        const post = `${genesis.scopedArtifactDirRel(workItemId)}/postmortem.md`;
        const closure = `${genesis.scopedArtifactDirRel(workItemId)}/closure_${issue}.md`;
        console.log(JSON.stringify({ postmortem: post, closure }, null, 2));
      } else {
        const rel = genesis.artifactWritePath(repoRoot, stepName);
        if (!rel) throw new Error(`No standard artifact for step: ${stepName}`);
        gfs.mkdirSync(repoRoot, path.dirname(rel), { recursive: true });
        console.log(rel);
      }
    } else {
      throw new Error(`Unknown command: ${cmd}`);
    }
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}