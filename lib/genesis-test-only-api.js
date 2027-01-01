'use strict';

/** Not copied by instantiate.sh. Tests require this instead of genesis-state for setup mutations. */
globalThis.__GENESIS_TEST_HARNESS = true;

const genesisState = require('./genesis-state.js');
const mutators = require('./genesis-state-mutators.js');

module.exports = {
  ...genesisState,
  writeWorkItem: mutators.writeWorkItem,
  updateWorkItem: mutators.updateWorkItem,
  updateJsonWithRevision: mutators.updateJsonWithRevision,
  writeJsonAtomic: mutators.writeJsonAtomicUnrestricted,
  applyStepToActiveWorkItem: mutators.applyStepToActiveWorkItem,
  recordStepOnActiveWorkItem: mutators.recordStepOnActiveWorkItem,
};