'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const { spawnSync } = require('child_process');

const genesis = require('./genesis-test-only-api.js');
const projectMode = require('./genesis-project-mode.js');
const { saveApprovedBacklog } = require('../tests/fixtures/approved-backlog.js');

const stateCli = path.join(__dirname, '..', 'scripts', 'genesis-state.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-step-appr-'));
}

function writeLegacyRun(root, payload) {
  fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
  fs.writeFileSync(
    path.join(root, '.ai', 'context', 'run_config.json'),
    JSON.stringify(payload),
    'utf-8'
  );
}

function runCli(root, args) {
  return spawnSync(process.execPath, [stateCli, ...args], { cwd: root, encoding: 'utf-8' });
}

function clearBacklogRows(root) {
  const rel = path.join(root, '.genesis', 'project', 'backlog.json');
  const doc = JSON.parse(fs.readFileSync(rel, 'utf-8'));
  doc.stories = [];
  fs.writeFileSync(rel, `${JSON.stringify(doc, null, 2)}\n`, 'utf-8');
}

function completeStory(root, workItemId) {
  genesis.updateWorkItem(root, workItemId, (doc) => ({
    ...doc,
    status: 'completed',
    workflow_position: 'none',
    delivery_outcome: 'succeeded',
    revision: doc.revision + 1,
  }));
}

function engageGovernance(root) {
  const p = genesis.readProject(root);
  genesis.writeProject(root, {
    ...p,
    workflow_governance_engaged: true,
    revision: p.revision + 1,
  });
}

function exploreArtifact(root, wi) {
  const rel = genesis.scopedArtifactRel(wi, '.ai/context/last_explore.md');
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, '# explore\n', 'utf-8');
  return rel.replace(/\\/g, '/');
}

test('STEP-APPR-1: migrated story without approve-start cannot step-complete', () => {
  const root = mkdtemp();
  try {
    writeLegacyRun(root, {
      run_id: 'r1',
      mode: 'interactive',
      steps: [{ name: 'capture', completed_at: '2026-01-01T00:00:00.000Z', artifacts: [] }],
    });
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_m' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_m', priority: 1 }] });
    genesis.setActiveWorkItem(root, 'wi_m');
    const art = exploreArtifact(root, 'wi_m');
    assert.throws(
      () =>
        genesis.completeGovernedStep(root, {
          stepName: 'explore',
          gateArtifacts: [art],
          skipGateCheck: true,
        }),
      /approve-start/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('STEP-APPR-2: requirement add blocks step-complete until backlog and start re-approved', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_r', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_r', priority: 1 }] });
    genesis.recordStoryStartApproval(root, 'wi_r', { confirm: 'human', mode: 'interactive' });
    genesis.startStoryDevelopment(root, 'wi_r', {
      mode: 'interactive',
      initRun: () => ({ run_id: 'run-r' }),
    });
    engageGovernance(root);
    const capRel = genesis.scopedArtifactRel('wi_r', '.ai/context/last_capture.md');
    const capFull = path.join(root, capRel);
    fs.mkdirSync(path.dirname(capFull), { recursive: true });
    fs.writeFileSync(capFull, '# capture\n', 'utf-8');
    genesis.completeGovernedStep(root, {
      stepName: 'capture',
      gateArtifacts: [capRel],
      skipGateCheck: true,
    });
    projectMode.addRequirementAfterLaunch(root, { text: 'New regulatory scope' });
    const exploreArt = exploreArtifact(root, 'wi_r');
    assert.throws(
      () =>
        genesis.completeGovernedStep(root, {
          stepName: 'explore',
          gateArtifacts: [exploreArt],
          skipGateCheck: true,
        }),
      /backlog approve --confirm human/
    );
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    assert.throws(
      () =>
        genesis.completeGovernedStep(root, {
          stepName: 'explore',
          gateArtifacts: [exploreArt],
          skipGateCheck: true,
        }),
      /approve-start/
    );
    genesis.recordStoryStartApproval(root, 'wi_r', { confirm: 'human', mode: 'interactive' });
    assert.doesNotThrow(() =>
      genesis.completeGovernedStep(root, {
        stepName: 'explore',
        gateArtifacts: [exploreArt],
        skipGateCheck: true,
      })
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('STEP-APPR-4: story removed from backlog cannot step-complete', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_rm', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_rm', priority: 1 }] });
    genesis.recordStoryStartApproval(root, 'wi_rm', { confirm: 'human', mode: 'interactive' });
    genesis.startStoryDevelopment(root, 'wi_rm', {
      mode: 'interactive',
      initRun: () => ({ run_id: 'run-rm' }),
    });
    engageGovernance(root);
    genesis.createWorkItem(root, { work_item_id: 'wi_other', work_item_type: 'story' });
    genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_other', priority: 1 }] });
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    const exploreArt = exploreArtifact(root, 'wi_rm');
    assert.throws(
      () =>
        genesis.completeGovernedStep(root, {
          stepName: 'explore',
          gateArtifacts: [exploreArt],
          skipGateCheck: true,
        }),
      /not on the backlog/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('STEP-APPR-5: migrated story with no backlog row cannot step-complete', () => {
  const root = mkdtemp();
  try {
    writeLegacyRun(root, {
      run_id: 'r5',
      mode: 'interactive',
      steps: [],
    });
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_nb' });
    genesis.setActiveWorkItem(root, 'wi_nb');
    const exploreArt = exploreArtifact(root, 'wi_nb');
    assert.throws(
      () =>
        genesis.completeGovernedStep(root, {
          stepName: 'explore',
          gateArtifacts: [exploreArt],
          skipGateCheck: true,
        }),
      /not on the backlog/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('STEP-APPR-6: start-story refuses resumed story that is off the backlog', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_res', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_res', priority: 1 }] });
    genesis.recordStoryStartApproval(root, 'wi_res', { confirm: 'human', mode: 'interactive' });
    genesis.startStoryDevelopment(root, 'wi_res', {
      mode: 'interactive',
      initRun: () => ({ run_id: 'run-res' }),
    });
    genesis.saveBacklog(root, { stories: [] });
    assert.throws(
      () =>
        genesis.startStoryDevelopment(root, 'wi_res', {
          mode: 'interactive',
          initRun: () => ({ run_id: 'run-res2' }),
        }),
      /not on the backlog/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('STEP-APPR-7: unrelated backlog story add does not invalidate step-complete', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.createWorkItem(root, { work_item_id: 'wi_live', work_item_type: 'story' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_live', priority: 1 }] });
    genesis.recordStoryStartApproval(root, 'wi_live', { confirm: 'human', mode: 'interactive' });
    genesis.startStoryDevelopment(root, 'wi_live', {
      mode: 'interactive',
      initRun: () => ({ run_id: 'run-live' }),
    });
    engageGovernance(root);
    genesis.createWorkItem(root, { work_item_id: 'wi_new', work_item_type: 'story' });
    saveApprovedBacklog(root, {
      stories: [
        { work_item_id: 'wi_live', priority: 1 },
        { work_item_id: 'wi_new', priority: 2 },
      ],
    });
    projectMode.recordBacklogApproval(root, { confirm: 'human' });
    const capRel = genesis.scopedArtifactRel('wi_live', '.ai/context/last_capture.md');
    const capFull = path.join(root, capRel);
    fs.mkdirSync(path.dirname(capFull), { recursive: true });
    fs.writeFileSync(capFull, '# capture\n', 'utf-8');
    genesis.completeGovernedStep(root, {
      stepName: 'capture',
      gateArtifacts: [capRel],
      skipGateCheck: true,
    });
    const exploreArt = exploreArtifact(root, 'wi_live');
    assert.doesNotThrow(() =>
      genesis.completeGovernedStep(root, {
        stepName: 'explore',
        gateArtifacts: [exploreArt],
        skipGateCheck: true,
      })
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('STEP-APPR-3: approved migrated story resumes and step-complete works', () => {
  const root = mkdtemp();
  try {
    writeLegacyRun(root, {
      run_id: 'r3',
      mode: 'interactive',
      steps: [{ name: 'capture', completed_at: '2026-01-01T00:00:00.000Z', artifacts: [] }],
    });
    genesis.initProjectStore(root, { project_id: 'p' });
    genesis.migrateLegacyRunConfig(root, { work_item_id: 'wi_ok' });
    saveApprovedBacklog(root, { stories: [{ work_item_id: 'wi_ok', priority: 1 }] });
    genesis.recordStoryStartApproval(root, 'wi_ok', { confirm: 'human', mode: 'interactive' });
    genesis.startStoryDevelopment(root, 'wi_ok', {
      mode: 'interactive',
      initRun: () => ({ run_id: 'r3' }),
    });
    const exploreArt = exploreArtifact(root, 'wi_ok');
    assert.doesNotThrow(() =>
      genesis.completeGovernedStep(root, {
        stepName: 'explore',
        gateArtifacts: [exploreArt],
        skipGateCheck: true,
      })
    );
    assert.strictEqual(
      genesis.readWorkItem(root, 'wi_ok').steps_completed.some((s) => s.name === 'explore'),
      true
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('COMPLETED-CRIT-CLI-1: planning apply completed story cannot re-enter backlog with new criteria', () => {
  const root = mkdtemp();
  try {
    assert.strictEqual(runCli(root, ['init-project', '--project-id', 'p']).status, 0);
    const planFile = path.join(root, 'plan-orig.json');
    fs.writeFileSync(
      planFile,
      JSON.stringify({
        stories: [{ work_item_id: 'wi_plan', priority: 1, acceptance_criteria: ['Ship login'] }],
      }),
      'utf-8'
    );
    assert.strictEqual(runCli(root, ['planning', 'apply', '--file', planFile]).status, 0);
    completeStory(root, 'wi_plan');
    clearBacklogRows(root);

    const planReadd = path.join(root, 'plan-new.json');
    fs.writeFileSync(
      planReadd,
      JSON.stringify({
        stories: [{ work_item_id: 'wi_plan', priority: 1, acceptance_criteria: ['Different scope'] }],
      }),
      'utf-8'
    );
    const out = runCli(root, ['planning', 'apply', '--file', planReadd]);
    assert.notStrictEqual(out.status, 0);
    assert.match(out.stderr + out.stdout, /can't be added again|can't be changed/);
    assert.strictEqual(genesis.readBacklog(root)?.stories?.length || 0, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('COMPLETED-CRIT-CLI-2: backlog set completed story cannot re-enter backlog with new criteria', () => {
  const root = mkdtemp();
  try {
    assert.strictEqual(runCli(root, ['init-project', '--project-id', 'p']).status, 0);
    assert.strictEqual(
      runCli(root, ['work-item', 'create', '--id', 'wi_cli', '--type', 'story']).status,
      0
    );
    const backlogFile = path.join(root, 'backlog-orig.json');
    fs.writeFileSync(
      backlogFile,
      JSON.stringify({
        stories: [{ work_item_id: 'wi_cli', priority: 1, acceptance_criteria: ['Original'] }],
      }),
      'utf-8'
    );
    assert.strictEqual(runCli(root, ['backlog', 'set', '--file', backlogFile]).status, 0);
    completeStory(root, 'wi_cli');
    clearBacklogRows(root);

    const backlogReadd = path.join(root, 'backlog-new.json');
    fs.writeFileSync(
      backlogReadd,
      JSON.stringify({
        stories: [{ work_item_id: 'wi_cli', priority: 1, acceptance_criteria: ['Rewritten'] }],
      }),
      'utf-8'
    );
    const out = runCli(root, ['backlog', 'set', '--file', backlogReadd]);
    assert.notStrictEqual(out.status, 0);
    assert.match(out.stderr + out.stdout, /can't be added again|can't be changed/);
    assert.strictEqual(genesis.readBacklog(root)?.stories?.length || 0, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});