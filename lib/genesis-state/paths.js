'use strict';

const path = require('path');

const PROJECT_SCHEMA_VERSION = '1.0.0';
const WORK_ITEM_SCHEMA_VERSION = '1.0.0';
const BACKLOG_SCHEMA_VERSION = '1.0.0';
const APPROVAL_SCHEMA_VERSION = '1.0.0';

const GENESIS_PROJECT_DIR = '.genesis/project';
const CONTEXT_GENESIS_DIR = '.ai/context/genesis';

function projectRoot(repoRoot) {
  return path.join(repoRoot, GENESIS_PROJECT_DIR);
}

function projectFile(repoRoot) {
  return path.join(projectRoot(repoRoot), 'project.json');
}

function backlogFile(repoRoot) {
  return path.join(projectRoot(repoRoot), 'backlog.json');
}

function workItemFile(repoRoot, workItemId) {
  return path.join(projectRoot(repoRoot), 'work_items', `${workItemId}.json`);
}

function approvalFile(repoRoot, approvalId) {
  return path.join(projectRoot(repoRoot), 'approvals', `${approvalId}.json`);
}

function migrationStateFile(repoRoot) {
  return path.join(projectRoot(repoRoot), '.migration', 'state.json');
}

function localActiveFile(repoRoot) {
  return path.join(repoRoot, CONTEXT_GENESIS_DIR, 'active.json');
}

function legacyRunConfig(repoRoot) {
  return path.join(repoRoot, '.ai/context/run_config.json');
}

function scopedRunConfig(repoRoot, workItemId) {
  return path.join(repoRoot, CONTEXT_GENESIS_DIR, 'runs', workItemId, 'run_config.json');
}

module.exports = {
  PROJECT_SCHEMA_VERSION,
  WORK_ITEM_SCHEMA_VERSION,
  BACKLOG_SCHEMA_VERSION,
  APPROVAL_SCHEMA_VERSION,
  GENESIS_PROJECT_DIR,
  CONTEXT_GENESIS_DIR,
  projectRoot,
  projectFile,
  backlogFile,
  workItemFile,
  approvalFile,
  migrationStateFile,
  localActiveFile,
  legacyRunConfig,
  scopedRunConfig,
};