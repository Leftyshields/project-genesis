'use strict';

// Test-only fixture: save a backlog and record the creator's approval in one step.
const genesis = require('../../lib/genesis-state.js');
const projectMode = require('../../lib/genesis-project-mode.js');

function saveApprovedBacklog(root, payload) {
  const saved = genesis.saveBacklog(root, payload);
  projectMode.recordBacklogApproval(root, { confirm: 'human' });
  return saved;
}

module.exports = { saveApprovedBacklog };
