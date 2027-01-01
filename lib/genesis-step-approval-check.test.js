'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');

const genesis = require('./genesis-state.js');
const projectMode = require('./genesis-project-mode.js');
const { saveApprovedBacklog } = require('../tests/fixtures/approved-backlog.js');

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