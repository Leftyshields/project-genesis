'use strict';

const fs = require('fs');
const path = require('path');
const { writeJsonAtomic, readJsonFile } = require('./io.js');
const {
  migrationStateFile,
  legacyRunConfig,
  scopedRunConfig,
  PROJECT_SCHEMA_VERSION,
  WORK_ITEM_SCHEMA_VERSION,
} = require('./paths.js');
const { writeProject, writeWorkItem, stateStorePresent } = require('./store.js');
const { assertValidId } = require('./ids.js');

const MIGRATION_VERSION = 1;

/**
 * While legacy and project store coexist, the project store wins when initialized.
 * @param {string} repoRoot
 */
function activeStoreKind(repoRoot) {
  if (stateStorePresent(repoRoot)) return 'project';
  if (fs.existsSync(legacyRunConfig(repoRoot))) return 'legacy';
  return 'none';
}

/**
 * @param {string} repoRoot
 */
function readMigrationState(repoRoot) {
  return readJsonFile(migrationStateFile(repoRoot));
}

function writeMigrationState(repoRoot, state) {
  writeJsonAtomic(migrationStateFile(repoRoot), state);
}

/**
 * Roll back a failed migration by removing partial artifacts listed in state.
 * @param {string} repoRoot
 */
function rollbackMigration(repoRoot) {
  const state = readMigrationState(repoRoot);
  if (!state) return { rolledBack: false };
  for (const rel of state.created_files || []) {
    const full = path.join(repoRoot, rel);
    if (fs.existsSync(full)) fs.unlinkSync(full);
  }
  const migDir = path.dirname(migrationStateFile(repoRoot));
  const statePath = migrationStateFile(repoRoot);
  if (fs.existsSync(statePath)) fs.unlinkSync(statePath);
  return { rolledBack: true, previous: state };
}

/**
 * Import legacy run_config.json into a work item and scoped run config.
 * Safe to retry: completed steps recorded in migration state.
 *
 * @param {string} repoRoot
 * @param {{ work_item_id: string, project_id?: string }} options
 */
function migrateLegacyRunConfig(repoRoot, options) {
  const workItemId = assertValidId(options.work_item_id, 'work_item_id');
  const projectId = options.project_id || 'proj_default';

  let mig = readMigrationState(repoRoot);
  if (mig && mig.status === 'complete' && mig.work_item_id === workItemId) {
    return { alreadyComplete: true, work_item_id: workItemId };
  }

  const created = [];
  mig = {
    schema_version: MIGRATION_VERSION,
    status: 'in_progress',
    work_item_id: workItemId,
    created_files: created,
    step: 'begin',
  };
  writeMigrationState(repoRoot, mig);

  try {
    if (!stateStorePresent(repoRoot)) {
      const projectRecord = {
        schema_version: PROJECT_SCHEMA_VERSION,
        project_id: projectId,
        lifecycle: 'initial_development',
        planning_position: 'backlog_established',
        health: 'unknown',
        revision: 0,
        shared_revision: 0,
      };
      writeProject(repoRoot, projectRecord);
      created.push('.genesis/project/project.json');
    }

    mig.step = 'project';
    writeMigrationState(repoRoot, mig);

    const legacyPath = legacyRunConfig(repoRoot);
    const legacy = fs.existsSync(legacyPath) ? readJsonFile(legacyPath) : null;

    const stepsCompleted = (legacy?.steps || []).map((s) => ({
      name: s.name,
      completed_at: s.completed_at,
      artifacts: s.artifacts || [],
      recoverability: 'local',
    }));

    const workItem = {
      schema_version: WORK_ITEM_SCHEMA_VERSION,
      work_item_id: workItemId,
      work_item_type: 'story',
      capture_issue_id: legacy?.issue_id || null,
      status: legacy?.halted ? 'blocked' : stepsCompleted.length ? 'active' : 'draft',
      workflow_position: legacy?.halted
        ? legacy.halt_step || 'capture'
        : stepsCompleted.length
          ? stepsCompleted[stepsCompleted.length - 1].name
          : 'none',
      execution_mode: legacy?.mode || 'interactive',
      depends_on: [],
      steps_completed: stepsCompleted,
      revision: 0,
      halted: !!legacy?.halted,
      halt_step: legacy?.halt_step || null,
      halt_reason: legacy?.halt_reason || null,
    };
    writeWorkItem(repoRoot, workItem);
    created.push(`.genesis/project/work_items/${workItemId}.json`);
    mig.step = 'work_item';
    writeMigrationState(repoRoot, mig);

    if (legacy) {
      const scoped = scopedRunConfig(repoRoot, workItemId);
      fs.mkdirSync(path.dirname(scoped), { recursive: true });
      writeJsonAtomic(scoped, { ...legacy, work_item_id: workItemId });
      created.push(path.relative(repoRoot, scoped));
      mig.legacy_imported = true;
    }

    mig.status = 'complete';
    mig.step = 'done';
    mig.created_files = created;
    writeMigrationState(repoRoot, mig);
    return { complete: true, work_item_id: workItemId, created };
  } catch (err) {
    mig.status = 'failed';
    mig.error = err.message;
    mig.created_files = created;
    writeMigrationState(repoRoot, mig);
    throw err;
  }
}

module.exports = {
  activeStoreKind,
  migrateLegacyRunConfig,
  rollbackMigration,
  readMigrationState,
};