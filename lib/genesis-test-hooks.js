'use strict';

/**
 * Test-only hook registry. Production reads hooks here; setters are for tests only
 * (require this module directly, not via genesis-state exports).
 */
const state = {
  requirementAdd: null,
  definitionSet: null,
};

function setRequirementAddTestHooks(hooks) {
  state.requirementAdd = hooks;
}

function setDefinitionSetTestHooks(hooks) {
  state.definitionSet = hooks;
}

function requirementAddTestHooks() {
  return state.requirementAdd;
}

function definitionSetTestHooks() {
  return state.definitionSet;
}

module.exports = {
  setRequirementAddTestHooks,
  setDefinitionSetTestHooks,
  requirementAddTestHooks,
  definitionSetTestHooks,
};