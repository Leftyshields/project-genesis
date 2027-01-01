'use strict';

const injection = require('./genesis-crash-test-injection.js');

function setRequirementAddTestHooks(hooks) {
  injection.requirementAdd = hooks;
}

function setDefinitionSetTestHooks(hooks) {
  injection.definitionSet = hooks;
}

function requirementAddTestHooks() {
  return injection.requirementAdd;
}

function definitionSetTestHooks() {
  return injection.definitionSet;
}

const testApi = require('./genesis-test-only-api.js');

function updateJsonWithRevisionForTests(repoRoot, filePath, mutator, options = {}) {
  return testApi.updateJsonWithRevision(repoRoot, filePath, mutator, options);
}

module.exports = {
  setRequirementAddTestHooks,
  setDefinitionSetTestHooks,
  requirementAddTestHooks,
  definitionSetTestHooks,
  updateJsonWithRevisionForTests,
  writeWorkItem: testApi.writeWorkItem,
  updateWorkItem: testApi.updateWorkItem,
  applyStepToActiveWorkItem: testApi.applyStepToActiveWorkItem,
};