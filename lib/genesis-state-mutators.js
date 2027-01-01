'use strict';

let bound = {};

function assertTestHarness() {
  if (!globalThis.__GENESIS_TEST_HARNESS) {
    throw new Error(
      'Direct work item or step writes are only for tests. In a real project, use node scripts/genesis-state.js commands instead of calling library mutators.'
    );
  }
}

function bindMutators(fns) {
  bound = { ...fns };
}

function wrap(name) {
  return (...args) => {
    assertTestHarness();
    const fn = bound[name];
    if (!fn) {
      throw new Error(
        `Test mutator ${name} is not bound. Require lib/genesis-test-only-api.js from tests after genesis-state has loaded.`
      );
    }
    return fn(...args);
  };
}

module.exports = {
  bindMutators,
  writeWorkItem: wrap('writeWorkItem'),
  updateWorkItem: wrap('updateWorkItem'),
  updateJsonWithRevision: wrap('updateJsonWithRevision'),
  writeJsonAtomicUnrestricted: wrap('writeJsonAtomic'),
  applyStepToActiveWorkItem: wrap('applyStepToActiveWorkItem'),
  recordStepOnActiveWorkItem: wrap('recordStepOnActiveWorkItem'),
};