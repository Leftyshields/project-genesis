'use strict';

const fs = require('fs');
const path = require('path');
const genesis = require('./genesis-state.js');

const root = process.argv[2];
const iters = Number(process.argv[3] || 40);
const counterPath = process.argv[4];
let violations = 0;

for (let i = 0; i < iters; i += 1) {
  try {
    genesis.__holdStoreLockForTests(root, () => {
      const current = Number(fs.readFileSync(counterPath, 'utf-8'));
      const next = current + 1;
      fs.writeFileSync(counterPath, String(next), 'utf-8');
      if (next > 1) violations += 1;
      const lockRel = '.genesis/project/.store.lock';
      const raw = fs.readFileSync(path.join(root, lockRel), 'utf-8');
      const owner = genesis.parseStoreLockPayload(raw);
      if (owner.empty || owner.malformed) violations += 1;
      const end = Number(fs.readFileSync(counterPath, 'utf-8'));
      fs.writeFileSync(counterPath, String(Math.max(0, end - 1)), 'utf-8');
    });
  } catch (err) {
    if (err && err.code === 'GENESIS_STORE_LOCK_BUSY') continue;
    throw err;
  }
}

process.exit(violations ? 1 : 0);