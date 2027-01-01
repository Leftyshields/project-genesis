'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');
const { fork } = require('child_process');

const genesis = require('../lib/genesis-test-only-api.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-gstate-conc-'));
}

test('concurrent updateWorkItem via child_process fork', async () => {
  const root = mkdtemp();
  const helper = path.join(root, 'child-update.js');
  genesis.initProjectStore(root, { project_id: 'proj_conc' });
  genesis.createWorkItem(root, { work_item_id: 'wi_conc', work_item_type: 'story' });

  fs.writeFileSync(
    helper,
  `globalThis.__GENESIS_TEST_HARNESS = true;
const genesis = require(${JSON.stringify(path.join(__dirname, '..', 'lib', 'genesis-test-only-api.js'))});
const root = process.argv[2];
for (let i = 0; i < 8; i += 1) {
  genesis.updateWorkItem(root, 'wi_conc', (doc) => ({
    ...doc,
    execution_mode: doc.execution_mode === 'interactive' ? 'autonomous' : 'interactive',
    revision: doc.revision + 1,
  }));
}
`,
    'utf-8'
  );

  const children = Array.from({ length: 4 }, () => fork(helper, [root]));

  await Promise.all(
    children.map(
      (child) =>
        new Promise((resolve, reject) => {
          child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`child ${code}`))));
        })
    )
  );

  for (let i = 0; i < 12; i += 1) {
    genesis.updateWorkItem(root, 'wi_conc', (doc) => ({
      ...doc,
      revision: doc.revision + 1,
    }));
  }

  const final = genesis.readWorkItem(root, 'wi_conc');
  assert.strictEqual(final.revision, 44);
  fs.rmSync(root, { recursive: true, force: true });
});