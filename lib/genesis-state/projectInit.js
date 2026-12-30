'use strict';

const {
  PROJECT_SCHEMA_VERSION,
  WORK_ITEM_SCHEMA_VERSION,
} = require('./paths.js');
const { writeProject, writeWorkItem } = require('./store.js');
const { assertValidId, assertValidIdList, assertNoSelfDependency } = require('./ids.js');

/**
 * @param {string} repoRoot
 * @param {{ project_id: string, planning_position?: string }} options
 */
function initProjectStore(repoRoot, options) {
  const projectId = assertValidId(options.project_id, 'project_id');
  const record = {
    schema_version: PROJECT_SCHEMA_VERSION,
    project_id: projectId,
    lifecycle: options.lifecycle || 'greenfield',
    planning_position: options.planning_position || 'greenfield',
    health: 'unknown',
    revision: 0,
    shared_revision: 0,
  };
  writeProject(repoRoot, record);
  return record;
}

/**
 * @param {string} repoRoot
 * @param {object} spec
 */
function createWorkItem(repoRoot, spec) {
  const workItemId = assertValidId(spec.work_item_id, 'work_item_id');
  const dependsOn = assertValidIdList(spec.depends_on || [], 'depends_on');
  assertNoSelfDependency(workItemId, dependsOn);
  const record = {
    schema_version: WORK_ITEM_SCHEMA_VERSION,
    work_item_id: workItemId,
    work_item_type: spec.work_item_type || 'story',
    capture_issue_id: spec.capture_issue_id ?? null,
    epic_id: spec.epic_id ?? null,
    phase_id: spec.phase_id ?? null,
    status: spec.status || 'draft',
    workflow_position: spec.workflow_position || 'none',
    execution_mode: spec.execution_mode || 'interactive',
    depends_on: dependsOn,
    steps_completed: spec.steps_completed || [],
    revision: 0,
    direct_workflow: spec.direct_workflow === true,
  };
  writeWorkItem(repoRoot, record);
  return record;
}

module.exports = {
  initProjectStore,
  createWorkItem,
};