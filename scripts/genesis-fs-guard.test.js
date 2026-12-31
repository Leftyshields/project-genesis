'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const test = require('node:test');

const GUARDED = [
  path.join('lib', 'genesis-state.js'),
  path.join('scripts', 'genesis-state.js'),
  path.join('scripts', 'genesis-run.js'),
  path.join('scripts', 'decision-log.js'),
];

const ALLOWED_FS = new Set([path.join('lib', 'genesis-fs.js')]);

test('state and decision modules route filesystem through genesis-fs', () => {
  const repoRoot = path.join(__dirname, '..');
  for (const rel of GUARDED) {
    const text = fs.readFileSync(path.join(repoRoot, rel), 'utf-8');
    assert.ok(!/\brequire\(['"]fs['"]\)/.test(text), `${rel} must not require('fs')`);
    const withoutFsRequires = text
      .split('\n')
      .filter((line) => !/require\(['"].*genesis-fs/.test(line))
      .join('\n');
    assert.ok(!/\bfs\./.test(withoutFsRequires), `${rel} must not call fs.* directly`);
    assert.ok(
      text.includes("require('../lib/genesis-fs.js')") || text.includes("require('./genesis-fs.js')"),
      rel
    );
  }
  for (const rel of ALLOWED_FS) {
    assert.ok(fs.existsSync(path.join(repoRoot, rel)));
  }
});