'use strict';

/**
 * Test-only hook registry. Production reads hooks here; setters are for tests only
 * (require this module directly, not via genesis-state exports).
 */
const state = {
  backlogApproval: null,
  requirementAdd: null,
  definitionSet: null,
};

function setBacklogApprovalTestHooks(hooks) {
  state.backlogApproval = hooks;
}

function setRequirementAddTestHooks(hooks) {
  state.requirementAdd = hooks;
}

function setDefinitionSetTestHooks(hooks) {
  state.definitionSet = hooks;
}

function backlogApprovalTestHooks() {
  return state.backlogApproval;
}

function requirementAddTestHooks() {
  return state.requirementAdd;
}

function definitionSetTestHooks() {
  return state.definitionSet;
}

module.exports = {
  setBacklogApprovalTestHooks,
  setRequirementAddTestHooks,
  setDefinitionSetTestHooks,
  backlogApprovalTestHooks,
  requirementAddTestHooks,
  definitionSetTestHooks,
};