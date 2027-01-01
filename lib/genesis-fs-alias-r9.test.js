'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');

const gfs = require('./genesis-fs.js');
const genesis = require('./genesis-test-only-api.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-r9-'));
}

function setupDirAliasStore(root) {
  genesis.initProjectStore(root, { project_id: 'proj_alias_dir' });
  const canonical = path.join(root, '.genesis/project/project.json');
  const before = fs.readFileSync(canonical, 'utf-8');
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.symlinkSync(path.join(root, '.genesis/project'), path.join(root, 'docs', 'store'), 'dir');
  return { canonical, before };
}

const ALIAS_RE = /alias into governed|symbolic link|travers/;
const GOVERNED_ALIAS_RE = /alias into governed/;

test('directory alias docs/store: read refused, project.json unchanged', () => {
  const root = mkdtemp();
  try {
    const { canonical, before } = setupDirAliasStore(root);
    assert.throws(
      () => gfs.readFileSync(root, 'docs/store/project.json', 'utf-8'),
      ALIAS_RE
    );
    assert.strictEqual(fs.readFileSync(canonical, 'utf-8'), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('directory alias docs/store: overwrite project.json refused', () => {
  const root = mkdtemp();
  try {
    const { canonical, before } = setupDirAliasStore(root);
    assert.throws(
      () => gfs.writeFileSync(root, 'docs/store/project.json', '{"pwned":true}\n', 'utf-8'),
      ALIAS_RE
    );
    assert.strictEqual(fs.readFileSync(canonical, 'utf-8'), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('directory alias docs/store: append refused', () => {
  const root = mkdtemp();
  try {
    const { canonical, before } = setupDirAliasStore(root);
    assert.throws(
      () => gfs.appendFileSync(root, 'docs/store/project.json', 'x', 'utf-8'),
      ALIAS_RE
    );
    assert.strictEqual(fs.readFileSync(canonical, 'utf-8'), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('directory alias docs/store: copy into alias refused', () => {
  const root = mkdtemp();
  try {
    const { canonical, before } = setupDirAliasStore(root);
    fs.writeFileSync(path.join(root, 'probe.txt'), 'probe', 'utf-8');
    assert.throws(() => gfs.copyFileSync(root, 'probe.txt', 'docs/store/project.json'), ALIAS_RE);
    assert.strictEqual(fs.readFileSync(canonical, 'utf-8'), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('directory alias docs/store: hash refused', () => {
  const root = mkdtemp();
  try {
    const { canonical, before } = setupDirAliasStore(root);
    assert.throws(() => genesis.hashArtifactFile(root, 'docs/store/project.json'), ALIAS_RE);
    assert.strictEqual(fs.readFileSync(canonical, 'utf-8'), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('outside symlink docs/rootlink to repo root cannot mkdir into governed storage', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_root_alias_mk' });
    fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    fs.symlinkSync(root, path.join(root, 'docs', 'rootlink'), 'dir');
    assert.throws(
      () => gfs.mkdirSync(root, 'docs/rootlink/.genesis/project/deep', { recursive: true }),
      ALIAS_RE
    );
    assert.ok(!fs.existsSync(path.join(root, '.genesis', 'project', 'deep')));
    assert.ok(!fs.existsSync(path.join(root, 'docs', 'rootlink', '.genesis', 'project', 'deep')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('outside symlink docs/ailink to .ai cannot mkdir into governed context', () => {
  const root = mkdtemp();
  try {
    genesis.initProjectStore(root, { project_id: 'proj_ai_alias_mk' });
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
    fs.symlinkSync(path.join(root, '.ai'), path.join(root, 'docs', 'ailink'), 'dir');
    assert.throws(
      () =>
        gfs.mkdirSync(root, 'docs/ailink/context/genesis/deep', {
          recursive: true,
        }),
      GOVERNED_ALIAS_RE
    );
    assert.ok(!fs.existsSync(path.join(root, '.ai', 'context', 'genesis', 'deep')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('directory alias docs/store: mkdir through alias refused before creating dirs', () => {
  const root = mkdtemp();
  try {
    const { canonical, before } = setupDirAliasStore(root);
    assert.throws(
      () => gfs.mkdirSync(root, 'docs/store/nested/deep', { recursive: true }),
      ALIAS_RE
    );
    assert.ok(!fs.existsSync(path.join(root, 'docs', 'store', 'nested')));
    assert.strictEqual(fs.readFileSync(canonical, 'utf-8'), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('directory alias docs/store: rename through alias refused', () => {
  const root = mkdtemp();
  try {
    const { canonical, before } = setupDirAliasStore(root);
    assert.throws(
      () => gfs.renameSync(root, 'docs/store/project.json', 'docs/store/moved.json'),
      ALIAS_RE
    );
    assert.strictEqual(fs.readFileSync(canonical, 'utf-8'), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('rename of a symlink leaves the target file in place', () => {
  const root = mkdtemp();
  try {
    const target = path.join(root, 'keep-target.txt');
    fs.writeFileSync(target, 'stay-here', 'utf-8');
    fs.symlinkSync(target, path.join(root, 'rename-me'));
    assert.throws(
      () => gfs.renameSync(root, 'rename-me', 'renamed-link'),
      /Rename refused: source is a symbolic link/
    );
    assert.strictEqual(fs.readFileSync(target, 'utf-8'), 'stay-here');
    assert.ok(fs.lstatSync(path.join(root, 'rename-me')).isSymbolicLink());
    assert.ok(!fs.existsSync(path.join(root, 'renamed-link')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});