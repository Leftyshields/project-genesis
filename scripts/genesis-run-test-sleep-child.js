'use strict';

const run = require('./genesis-run.js');

const repoRoot = process.argv[2];
if (!repoRoot) {
  console.error('usage: genesis-run-test-sleep-child.js <repoRoot>');
  process.exit(2);
}

run.runTests(repoRoot);
process.exit(0);