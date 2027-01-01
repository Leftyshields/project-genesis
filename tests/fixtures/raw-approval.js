'use strict';

const fs = require('fs');
const path = require('path');

const genesis = require('../../lib/genesis-state.js');

/**
 * Test-only: write an approval JSON file without governed helpers (simulates corruption or
 * incomplete records). Does not overwrite an existing approval file.
 */
function writeRawApprovalFile(root, record) {
  genesis.assertTrustedShape(record, 'approval');
  const rel = `.genesis/project/approvals/${record.approval_id}.json`;
  const abs = genesis.resolveConfinedPath(root, rel, { allowCreate: true });
  if (fs.existsSync(abs)) {
    throw new Error(`Approval record ${record.approval_id} already exists.`);
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, `${JSON.stringify(record, null, 2)}\n`, 'utf-8');
}

module.exports = { writeRawApprovalFile };