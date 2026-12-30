'use strict';

const { stateStorePresent, updateWorkItem, readWorkItem } = require('./store.js');
const { readActivePointer } = require('./active.js');
const STEP_ORDER = [
  'capture',
  'explore',
  'design_decisions',
  'create_plan',
  'pre_implementation_checklist',
  'execute_plan',
  'code_review',
  'qa',
  'postmortem',
];

/**
 * Persist workflow step to work item after durable local run_config write.
 * @param {string} repoRoot
 * @param {string} stepName
 * @param {string[]} artifacts
 */
function recordStepOnActiveWorkItem(repoRoot, stepName, artifacts) {
  if (!stateStorePresent(repoRoot)) return null;
  const pointer = readActivePointer(repoRoot);
  const workItemId = pointer?.active_work_item_id;
  if (!workItemId) return null;

  return updateWorkItem(repoRoot, workItemId, (doc) => {
    const steps = [...(doc.steps_completed || [])];
    steps.push({
      name: stepName,
      completed_at: new Date().toISOString(),
      artifacts,
      recoverability: 'local',
    });
    let workflowPosition;
    let status = doc.status;
    if (stepName === 'postmortem') {
      workflowPosition = 'none';
      status = 'completed';
    } else {
      const idx = STEP_ORDER.indexOf(stepName);
      workflowPosition = STEP_ORDER[idx + 1] || 'none';
      status = 'active';
    }
    return {
      ...doc,
      steps_completed: steps,
      workflow_position: workflowPosition,
      status,
      revision: doc.revision + 1,
    };
  });
}

module.exports = {
  recordStepOnActiveWorkItem,
};