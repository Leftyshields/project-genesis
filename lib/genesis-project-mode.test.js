'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');

const genesis = require('./genesis-state.js');
const projectMode = require('./genesis-project-mode.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-pmode-'));
}

function seedStoryBacklog(root) {
  genesis.initProjectStore(root, { project_id: 'proj_pmode' });
  genesis.createWorkItem(root, { work_item_id: 'wi_one', work_item_type: 'story' });
  genesis.saveBacklog(root, { stories: [{ work_item_id: 'wi_one', priority: 1 }] });
}

test('enter discovers new project and resume paths', () => {
  const root = mkdtemp();
  try {
    const fresh = projectMode.discoverGenesisEntry(root);
    assert.strictEqual(fresh.situation, 'new_project');

    seedStoryBacklog(root);
    const needs = projectMode.discoverGenesisEntry(root);
    assert.strictEqual(needs.situation, 'backlog_needs_approval');

    projectMode.approveBacklogForTests(root);
    const ready = projectMode.discoverGenesisEntry(root);
    assert.strictEqual(ready.situation, 'backlog_ready');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('backlog change invalidates approval', () => {
  const root = mkdtemp();
  try {
    seedStoryBacklog(root);
    projectMode.approveBacklogForTests(root);
    assert.ok(projectMode.getBacklogApprovalStatus(root).approved);
    genesis.createWorkItem(root, { work_item_id: 'wi_two', work_item_type: 'story' });
    genesis.saveBacklog(root, {
      stories: [
        { work_item_id: 'wi_one', priority: 1 },
        { work_item_id: 'wi_two', priority: 2 },
      ],
    });
    const stale = projectMode.getBacklogApprovalStatus(root);
    assert.strictEqual(stale.approved, false);
    assert.strictEqual(stale.reason, 'stale_approval');
    assert.strictEqual(genesis.listEligibleStories(root).eligible.length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('agent self-approval rejected for backlog and story start', () => {
  const root = mkdtemp();
  try {
    seedStoryBacklog(root);
    assert.throws(
      () => projectMode.recordBacklogApproval(root, { confirm: 'agent' }),
      /cannot be recorded by an agent/
    );
    projectMode.approveBacklogForTests(root);
    assert.throws(
      () => genesis.recordStoryStartApproval(root, 'wi_one', { confirm: 'agent' }),
      /cannot be recorded by an agent/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('mode switch refused during execute_plan', () => {
  const root = mkdtemp();
  try {
    seedStoryBacklog(root);
    projectMode.approveBacklogForTests(root);
    genesis.updateWorkItem(root, 'wi_one', (doc) => ({
      ...doc,
      workflow_position: 'execute_plan',
      status: 'active',
      revision: doc.revision + 1,
    }));
    const checkpoint = projectMode.assessExecutionModeCheckpoint(root, 'wi_one');
    assert.strictEqual(checkpoint.safe, false);
    assert.throws(
      () => projectMode.switchWorkItemExecutionMode(root, 'wi_one', { mode: 'autonomous' }),
      /execute_plan/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('add requirement creates backlog revision without touching completed story', () => {
  const root = mkdtemp();
  try {
    seedStoryBacklog(root);
    projectMode.approveBacklogForTests(root);
    genesis.updateWorkItem(root, 'wi_one', (doc) => ({
      ...doc,
      status: 'completed',
      workflow_position: 'none',
      delivery_outcome: 'succeeded',
      revision: doc.revision + 1,
    }));
    const beforeRev = genesis.readWorkItem(root, 'wi_one').revision;
    const result = projectMode.addRequirementAfterLaunch(root, {
      text: 'Users need export.',
      stories: [{ work_item_id: 'wi_export', priority: 2 }],
    });
    assert.strictEqual(genesis.readWorkItem(root, 'wi_one').revision, beforeRev);
    assert.ok(result.backlog.revision >= 2);
    assert.strictEqual(projectMode.getBacklogApprovalStatus(root).approved, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('planning apply rejects dangling depends_on', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_dep' });
    assert.throws(
      () =>
        projectMode.applyPlanningSpec(root, {
          stories: [{ work_item_id: 'wi_a', depends_on: ['wi_missing'] }],
          backlog_stories: [{ work_item_id: 'wi_a', priority: 1 }],
        }),
      /Missing dependency/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('definition artifacts stay under .genesis/project', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_def' });
    projectMode.setDefinitionArtifact(root, { artifact: 'vision', text: 'Our vision' });
    const rel = '.genesis/project/definition/vision.md';
    assert.ok(fs.existsSync(path.join(root, rel)));
    assert.throws(
      () => genesis.resolveConfinedPath(root, '../etc/passwd'),
      /escape/
    );
    assert.throws(
      () => projectMode.setDefinitionArtifact(root, { artifact: 'vision', file: '../../../etc/passwd' }),
      /escape|does not exist/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});