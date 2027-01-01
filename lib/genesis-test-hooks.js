'use strict';

const genesisState = require('./genesis-state.js');

/**
 * Test-only hook registry and raw JSON write helpers for regression tests.
 * Not copied on instantiate; hooks are disabled unless Node is running tests.
 */
const state = {
  requirementAdd: null,
  definitionSet: null,
};

function testHooksEnabled() {
  return process.env.NODE_ENV === 'test' || process.env.GENESIS_ALLOW_TEST_HOOKS === '1';
}

function setRequirementAddTestHooks(hooks) {
  if (!testHooksEnabled()) return;
  state.requirementAdd = hooks;
}

function setDefinitionSetTestHooks(hooks) {
  if (!testHooksEnabled()) return;
  state.definitionSet = hooks;
}

function requirementAddTestHooks() {
  if (!testHooksEnabled()) return null;
  return state.requirementAdd;
}

function definitionSetTestHooks() {
  if (!testHooksEnabled()) return null;
  return state.definitionSet;
}

function writeJsonAtomicForTests(repoRoot, targetPath, data) {
  if (!testHooksEnabled()) {
    throw new Error('writeJsonAtomicForTests is only available under NODE_ENV=test');
  }
  return genesisState.__writeJsonAtomicForTests(repoRoot, targetPath, data);
}

function updateJsonWithRevisionForTests(repoRoot, filePath, mutator, options = {}) {
  if (!testHooksEnabled()) {
    throw new Error('updateJsonWithRevisionForTests is only available under NODE_ENV=test');
  }
  return genesisState.__updateJsonWithRevisionForTests(repoRoot, filePath, mutator, options);
}

module.exports = {
  setRequirementAddTestHooks,
  setDefinitionSetTestHooks,
  requirementAddTestHooks,
  definitionSetTestHooks,
  writeJsonAtomicForTests,
  updateJsonWithRevisionForTests,
};