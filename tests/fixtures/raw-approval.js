'use strict';

const path = require('path');
const gfs = require('../../lib/genesis-fs.js');
const genesis = require('../../lib/genesis-state.js');

/** Test-only: write an approval JSON file without governed approval helpers. */
function writeRawApprovalFile(root, record) {
  genesis.assertTrustedShape(record, 'approval');
  const file = genesis.approvalFile(root, record.approval_id);
  const rel = gfs.resolveRepoRel(root, file).replace(/\\/g, '/');
  const dirRel = path.dirname(rel);
  gfs.mkdirSync(root, dirRel, { recursive: true });
  const text = `${JSON.stringify(record, null, 2)}\n`;
  const tmpRel = path
    .join(dirRel, `.${path.basename(rel)}.${process.pid}.${Date.now()}.tmp`)
    .replace(/\\/g, '/');
  const fd = gfs.openSync(root, tmpRel, 'w');
  try {
    gfs.writeFileSync(root, tmpRel, text, 'utf-8');
    gfs.fsyncSync(fd);
  } finally {
    gfs.closeSync(fd);
  }
  gfs.renameSync(root, tmpRel, rel);
}

module.exports = { writeRawApprovalFile };