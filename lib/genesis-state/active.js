'use strict';

const { writeJsonAtomic, readJsonFile } = require('./io.js');
const { localActiveFile, scopedRunConfig, legacyRunConfig } = require('./paths.js');
const { assertValidId } = require('./ids.js');
const { activeStoreKind } = require('./migration.js');
const { readWorkItem, updateWorkItem } = require('./store.js');

/**
 * @param {string} repoRoot
 */
function readActivePointer(repoRoot) {
  return readJsonFile(localActiveFile(repoRoot));
}

/**
 * Resolve run_config path: scoped when project store active, else legacy.
 * @param {string} repoRoot
 */
function resolveRunConfigPath(repoRoot) {
  const pointer = readActivePointer(repoRoot);
  const kind = activeStoreKind(repoRoot);
  if (kind === 'project' && pointer?.active_work_item_id) {
    return scopedRunConfig(repoRoot, pointer.active_work_item_id);
  }
  return legacyRunConfig(repoRoot);
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 */
function setActiveWorkItem(repoRoot, workItemId) {
  assertValidId(workItemId, 'work_item_id');
  writeJsonAtomic(localActiveFile(repoRoot), {
    active_work_item_id: workItemId,
    updated_at: new Date().toISOString(),
  });
}

/**
 * Mark story development started after explicit approval checks elsewhere.
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {{ mode?: string }} options
 */
function activateWorkItemForRun(repoRoot, workItemId, options = {}) {
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi) throw new Error(`Unknown work_item_id: ${workItemId}`);
  const mode = options.mode || wi.execution_mode || 'interactive';

  updateWorkItem(repoRoot, workItemId, (doc) => ({
    ...doc,
    status: 'active',
    workflow_position: doc.workflow_position === 'none' ? 'capture' : doc.workflow_position,
    execution_mode: mode,
    revision: doc.revision + 1,
  }));

  setActiveWorkItem(repoRoot, workItemId);
  return readWorkItem(repoRoot, workItemId);
}

module.exports = {
  readActivePointer,
  resolveRunConfigPath,
  setActiveWorkItem,
  activateWorkItemForRun,
};