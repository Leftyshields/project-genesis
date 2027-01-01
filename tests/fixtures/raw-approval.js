'use strict';

const genesis = require('../../lib/genesis-state.js');

/** Test-only: write an approval JSON file without going through record* approval helpers. */
function writeRawApprovalFile(root, record) {
  genesis.assertTrustedShape(record, 'approval');
  genesis.writeJsonAtomic(root, genesis.approvalFile(root, record.approval_id), record);
}

module.exports = { writeRawApprovalFile };