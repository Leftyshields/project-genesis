'use strict';

/**
 * Tests for instantiate.sh: run script into a temp dir and assert e2e works.
 * Run from repo root: npm run test:instantiate
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');
const assert = require('assert');
const test = require('node:test');

const repoRoot = path.join(__dirname, '..');
const scriptPath = path.join(repoRoot, 'instantiate.sh');
const intakeName = 'multiplayer-intake.md';
const intakeRel = path.join('docs', 'design', intakeName);
const otherDocName = 'fixture-other.md';

function mkdtemp(prefix = 'pg-instantiate-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function buildDesignExcludeFixture() {
  const dir = mkdtemp('pg-instantiate-fixture-');
  fs.mkdirSync(path.join(dir, '.genome'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.genome', 'mission.md'), '# Mission\n\nFixture.\n', 'utf-8');
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    `${JSON.stringify({ name: 'pg-instantiate-fixture', version: '0.0.0', private: true }, null, 2)}\n`,
    'utf-8'
  );
  fs.mkdirSync(path.join(dir, 'docs', 'design'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'docs', 'design', intakeName),
    'fixture-intake-source\n',
    'utf-8'
  );
  fs.writeFileSync(path.join(dir, 'docs', otherDocName), 'fixture-other-doc\n', 'utf-8');
  fs.writeFileSync(path.join(dir, 'docs', '.fixture-dot'), 'dot\n', 'utf-8');
  return dir;
}

function makeCpFallbackPathEnv(options = {}) {
  const binDir = mkdtemp('pg-instantiate-bin-');
  const proofFile = path.join(binDir, '.cp-fallback-proof');
  const tools = ['mkdir', 'rm', 'ls', 'basename', 'touch'];
  for (const tool of tools) {
    const resolved = execSync(`command -v ${tool}`, { encoding: 'utf-8', shell: '/bin/sh' }).trim();
    fs.symlinkSync(resolved, path.join(binDir, tool));
  }
  const realCp = execSync('command -v cp', { encoding: 'utf-8', shell: '/bin/sh' }).trim();
  const failBasenames = options.failBasenames || [];
  const failCaseArms = failBasenames
    .map((name) => `  ${name}) echo "cp: simulated failure for $arg" >&2; exit 1 ;;`)
    .join('\n');
  const cpWrapper = path.join(binDir, 'cp');
  fs.writeFileSync(
    cpWrapper,
    `#!/bin/sh
touch "${proofFile}"
for arg in "$@"; do
  case "$arg" in -*) continue ;; esac
  base=$(basename "$arg")
  case "$base" in
${failCaseArms}
  *) ;;
  esac
done
exec "${realCp}" "$@"
`,
    { mode: 0o755 }
  );
  assert.ok(!fs.existsSync(path.join(binDir, 'rsync')), 'temp bin must not include rsync');
  const pathEnv = binDir;
  const rsyncProbe = execSync('command -v rsync 2>/dev/null || true', {
    encoding: 'utf-8',
    shell: '/bin/sh',
    env: { ...process.env, PATH: pathEnv },
  }).trim();
  assert.strictEqual(rsyncProbe, '', 'PATH for cp fallback tests must hide rsync');
  return { binDir, pathEnv, proofFile };
}

function runInstantiate(sourceDir, targetDir, extraArgs, options = {}) {
  const env = { ...process.env, ...(options.env || {}) };
  let cpFallbackMeta;
  if (options.cpFallback) {
    const cpOpts = options.cpFallback === true ? {} : options.cpFallback;
    cpFallbackMeta = makeCpFallbackPathEnv(cpOpts);
    env.PATH = cpFallbackMeta.pathEnv;
  }
  execSync(`/bin/sh "${scriptPath}" "${sourceDir}" "${targetDir}" ${extraArgs}`, {
    cwd: repoRoot,
    stdio: 'pipe',
    encoding: 'utf-8',
    env,
  });
  return cpFallbackMeta;
}

function runInstantiateExpectFailure(sourceDir, targetDir, extraArgs, options = {}) {
  const env = { ...process.env, ...(options.env || {}) };
  let cpFallbackMeta;
  if (options.cpFallback) {
    const cpOpts = options.cpFallback === true ? {} : options.cpFallback;
    cpFallbackMeta = makeCpFallbackPathEnv(cpOpts);
    env.PATH = cpFallbackMeta.pathEnv;
  }
  let execErr;
  try {
    execSync(`/bin/sh "${scriptPath}" "${sourceDir}" "${targetDir}" ${extraArgs}`, {
      cwd: repoRoot,
      stdio: 'pipe',
      encoding: 'utf-8',
      env,
    });
  } catch (err) {
    execErr = err;
  }
  assert.ok(execErr && execErr.status, 'instantiate.sh should have exited with failure');
  const combined = `${execErr.stdout || ''}${execErr.stderr || ''}`;
  assert.ok(!combined.includes('Copy complete'), 'must not print Copy complete on copy failure');
  assert.ok(!combined.includes('Verification: ok'), 'must not run verification after copy failure');
  return { err: execErr, cpFallbackMeta };
}

function buildExcludedSourceFixture() {
  const dir = mkdtemp('pg-instantiate-exclude-source-');
  fs.mkdirSync(path.join(dir, '.genome'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.genome', 'mission.md'), '# Mission\n\nFixture.\n', 'utf-8');
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    `${JSON.stringify({ name: 'pg-instantiate-exclude-source', version: '0.0.0', private: true }, null, 2)}\n`,
    'utf-8'
  );
  fs.writeFileSync(path.join(dir, 'README.md'), 'fixture-readme\n', 'utf-8');
  fs.mkdirSync(path.join(dir, '.git', 'objects'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.git', 'HEAD'), 'ref: refs/heads/source-branch\n', 'utf-8');
  fs.mkdirSync(path.join(dir, '.logs'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.logs', 'app.log'), 'source-log\n', 'utf-8');
  fs.mkdirSync(path.join(dir, '.ai', 'secret'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.ai', 'secret', 'ctx.md'), 'source-ai-secret\n', 'utf-8');
  fs.mkdirSync(path.join(dir, 'node_modules', 'source-pkg'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'node_modules', 'source-pkg', 'index.js'), '// source-nm\n', 'utf-8');
  fs.mkdirSync(path.join(dir, '.tmp-build'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.tmp-build', 'artifact'), 'source-tmp\n', 'utf-8');
  return dir;
}

function assertNoIntakeCopied(targetDir, label) {
  assert.ok(
    fs.existsSync(path.join(targetDir, 'docs', otherDocName)),
    `${label}: other docs still copied`
  );
  assert.ok(
    fs.existsSync(path.join(targetDir, 'docs', '.fixture-dot')),
    `${label}: dotfiles under docs/ still copied`
  );
  assert.ok(
    !fs.existsSync(path.join(targetDir, intakeRel)),
    `${label}: docs/design multiplayer intake must not be copied`
  );
}

test('instantiate.sh copies repo and e2e works', () => {
  const targetDir = mkdtemp();
  try {
    runInstantiate(repoRoot, targetDir, '--no-verify');

    assert.ok(fs.existsSync(path.join(targetDir, 'package.json')), 'package.json copied');
    assert.ok(fs.existsSync(path.join(targetDir, '.genome', 'mission.md')), '.genome copied');
    assert.ok(fs.existsSync(path.join(targetDir, '.cursor', 'commands')), '.cursor/commands copied');
    assert.ok(fs.existsSync(path.join(targetDir, 'docs')), 'docs/ copied');
    assert.ok(fs.existsSync(path.join(targetDir, 'lib')), 'lib/ copied');
    assert.ok(fs.existsSync(path.join(targetDir, 'scripts', 'run-path.js')), 'scripts/run-path.js copied');
    assert.ok(fs.existsSync(path.join(targetDir, 'scripts', 'genesis-run.js')), 'scripts/genesis-run.js copied');
    assert.ok(fs.existsSync(path.join(targetDir, '.cursor', 'commands', 'genesis_run.md')), 'genesis_run.md copied');
    assert.ok(fs.existsSync(path.join(targetDir, '.cursor', 'skills', 'verify', 'SKILL.md')), 'verify skill copied');
    assert.ok(fs.existsSync(path.join(targetDir, 'scripts', 'verify-genesis.sh')), 'verify-genesis.sh copied');
    assert.ok(fs.existsSync(path.join(targetDir, '.ai', 'context')), '.ai/context created');
    assert.ok(fs.statSync(path.join(targetDir, '.ai', 'context')).isDirectory());

    const pkg = JSON.parse(fs.readFileSync(path.join(targetDir, 'package.json'), 'utf-8'));
    assert.ok(pkg.scripts.test?.includes('node --test'), 'package.json defines organism test script');
    assert.ok(
      !pkg.scripts.test?.includes('instantiate.test.js'),
      'instantiated package.json must not run instantiate tests via npm test'
    );

    const runPathOut = execSync('node scripts/run-path.js .genome/mission.md', {
      cwd: targetDir,
      encoding: 'utf-8',
    });
    assert.ok(runPathOut.trim().startsWith('ok'), 'run-path.js succeeds');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
});

test('instantiate.sh rsync path excludes docs/design', () => {
  const sourceDir = buildDesignExcludeFixture();
  const targetDir = mkdtemp();
  try {
    runInstantiate(sourceDir, targetDir, '--no-verify');
    assertNoIntakeCopied(targetDir, 'rsync path');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.rmSync(sourceDir, { recursive: true, force: true });
  }
});

test('instantiate.sh cp fallback excludes docs/design', () => {
  const sourceDir = buildDesignExcludeFixture();
  const targetDir = mkdtemp();
  let cpMeta;
  try {
    cpMeta = runInstantiate(sourceDir, targetDir, '--no-verify', { cpFallback: true });
    assert.ok(cpMeta && fs.existsSync(cpMeta.proofFile), 'cp fallback branch ran (not rsync)');
    assertNoIntakeCopied(targetDir, 'cp fallback');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.rmSync(sourceDir, { recursive: true, force: true });
    if (cpMeta?.binDir) fs.rmSync(cpMeta.binDir, { recursive: true, force: true });
  }
});

test('instantiate.sh rsync path --force keeps same named docs/design file', () => {
  const sourceDir = buildDesignExcludeFixture();
  const targetDir = mkdtemp();
  const keepPath = path.join(targetDir, intakeRel);
  const marker = 'project-owned-intake\n';
  try {
    fs.mkdirSync(path.dirname(keepPath), { recursive: true });
    fs.writeFileSync(keepPath, marker, 'utf-8');

    runInstantiate(sourceDir, targetDir, '--force --no-verify');

    assert.strictEqual(fs.readFileSync(keepPath, 'utf-8'), marker, 'rsync: same named file not overwritten');
    const src = fs.readFileSync(path.join(sourceDir, intakeRel), 'utf-8');
    assert.notStrictEqual(fs.readFileSync(keepPath, 'utf-8'), src, 'rsync: target file must not be replaced by source');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.rmSync(sourceDir, { recursive: true, force: true });
  }
});

test('instantiate.sh cp fallback --force keeps same named docs/design file', () => {
  const sourceDir = buildDesignExcludeFixture();
  const targetDir = mkdtemp();
  const keepPath = path.join(targetDir, intakeRel);
  const marker = 'project-owned-intake\n';
  let cpMeta;
  try {
    fs.mkdirSync(path.dirname(keepPath), { recursive: true });
    fs.writeFileSync(keepPath, marker, 'utf-8');

    cpMeta = runInstantiate(sourceDir, targetDir, '--force --no-verify', { cpFallback: true });
    assert.ok(cpMeta && fs.existsSync(cpMeta.proofFile), 'cp fallback branch ran (not rsync)');

    assert.strictEqual(fs.readFileSync(keepPath, 'utf-8'), marker, 'cp fallback: same named file not overwritten');
    const src = fs.readFileSync(path.join(sourceDir, intakeRel), 'utf-8');
    assert.notStrictEqual(fs.readFileSync(keepPath, 'utf-8'), src, 'cp fallback: target file must not be replaced by source');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.rmSync(sourceDir, { recursive: true, force: true });
    if (cpMeta?.binDir) fs.rmSync(cpMeta.binDir, { recursive: true, force: true });
  }
});

test('instantiate.sh cp fallback fresh install skips source excluded entries', () => {
  const sourceDir = buildExcludedSourceFixture();
  const targetDir = mkdtemp();
  let cpMeta;
  try {
    cpMeta = runInstantiate(sourceDir, targetDir, '--no-verify', { cpFallback: true });
    assert.ok(cpMeta && fs.existsSync(cpMeta.proofFile), 'cp fallback branch ran (not rsync)');
    assert.ok(fs.existsSync(path.join(targetDir, 'README.md')), 'cp fallback fresh: ordinary files copied');
    assert.ok(!fs.existsSync(path.join(targetDir, '.git', 'HEAD')), 'cp fallback fresh: source .git not copied');
    assert.ok(!fs.existsSync(path.join(targetDir, '.logs', 'app.log')), 'cp fallback fresh: source .logs not copied');
    assert.ok(!fs.existsSync(path.join(targetDir, '.ai', 'secret')), 'cp fallback fresh: source .ai tree not copied');
    assert.ok(!fs.existsSync(path.join(targetDir, 'node_modules')), 'cp fallback fresh: source node_modules not copied');
    assert.ok(!fs.existsSync(path.join(targetDir, '.tmp-build')), 'cp fallback fresh: source .tmp-* not copied');
    assert.ok(fs.existsSync(path.join(targetDir, '.ai', 'context')), 'cp fallback fresh: .ai/context created');
    assert.ok(fs.statSync(path.join(targetDir, '.ai', 'context')).isDirectory());
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.rmSync(sourceDir, { recursive: true, force: true });
    if (cpMeta?.binDir) fs.rmSync(cpMeta.binDir, { recursive: true, force: true });
  }
});

test('instantiate.sh cp fallback --force preserves target excluded entries', () => {
  const sourceDir = buildExcludedSourceFixture();
  const targetDir = mkdtemp();
  let cpMeta;
  try {
    fs.writeFileSync(path.join(targetDir, 'package.json'), '{"name":"existing","private":true}\n', 'utf-8');
    fs.mkdirSync(path.join(targetDir, '.git', 'objects'), { recursive: true });
    fs.writeFileSync(path.join(targetDir, '.git', 'HEAD'), 'target-owned-git-head\n', 'utf-8');
    fs.mkdirSync(path.join(targetDir, '.logs'), { recursive: true });
    fs.writeFileSync(path.join(targetDir, '.logs', 'app.log'), 'target-owned-log\n', 'utf-8');
    fs.mkdirSync(path.join(targetDir, '.ai', 'work'), { recursive: true });
    fs.writeFileSync(path.join(targetDir, '.ai', 'work', 'state.md'), 'target-owned-ai\n', 'utf-8');
    fs.mkdirSync(path.join(targetDir, 'node_modules', 'local-pkg'), { recursive: true });
    fs.writeFileSync(path.join(targetDir, 'node_modules', 'local-pkg', 'index.js'), 'target-owned-nm\n', 'utf-8');
    fs.mkdirSync(path.join(targetDir, '.tmp-cache'), { recursive: true });
    fs.writeFileSync(path.join(targetDir, '.tmp-cache', 'data'), 'target-owned-tmp\n', 'utf-8');

    cpMeta = runInstantiate(sourceDir, targetDir, '--force --no-verify', { cpFallback: true });
    assert.ok(cpMeta && fs.existsSync(cpMeta.proofFile), 'cp fallback branch ran (not rsync)');
    assert.strictEqual(
      fs.readFileSync(path.join(targetDir, '.git', 'HEAD'), 'utf-8'),
      'target-owned-git-head\n',
      'cp fallback --force: .git preserved'
    );
    assert.strictEqual(
      fs.readFileSync(path.join(targetDir, '.logs', 'app.log'), 'utf-8'),
      'target-owned-log\n',
      'cp fallback --force: .logs preserved'
    );
    assert.strictEqual(
      fs.readFileSync(path.join(targetDir, '.ai', 'work', 'state.md'), 'utf-8'),
      'target-owned-ai\n',
      'cp fallback --force: .ai preserved'
    );
    assert.strictEqual(
      fs.readFileSync(path.join(targetDir, 'node_modules', 'local-pkg', 'index.js'), 'utf-8'),
      'target-owned-nm\n',
      'cp fallback --force: node_modules preserved'
    );
    assert.strictEqual(
      fs.readFileSync(path.join(targetDir, '.tmp-cache', 'data'), 'utf-8'),
      'target-owned-tmp\n',
      'cp fallback --force: .tmp-* preserved'
    );
    assert.ok(fs.existsSync(path.join(targetDir, 'README.md')), 'cp fallback --force: genesis files still copied');
    assert.ok(
      !fs.existsSync(path.join(targetDir, '.ai', 'secret')),
      'cp fallback --force: source .ai/secret not copied'
    );
    assert.ok(
      !fs.existsSync(path.join(targetDir, 'node_modules', 'source-pkg')),
      'cp fallback --force: source node_modules/source-pkg not copied'
    );
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.rmSync(sourceDir, { recursive: true, force: true });
    if (cpMeta?.binDir) fs.rmSync(cpMeta.binDir, { recursive: true, force: true });
  }
});

test('instantiate.sh cp fallback --force preserves target .git when it is a gitfile', () => {
  const sourceDir = buildExcludedSourceFixture();
  const targetDir = mkdtemp();
  const gitfile = `gitdir: ${path.join(targetDir, '.git-worktree')}\n`;
  let cpMeta;
  try {
    fs.writeFileSync(path.join(targetDir, 'package.json'), '{"name":"existing","private":true}\n', 'utf-8');
    fs.writeFileSync(path.join(targetDir, '.git'), gitfile, 'utf-8');
    fs.mkdirSync(path.join(targetDir, '.git-worktree'), { recursive: true });

    cpMeta = runInstantiate(sourceDir, targetDir, '--force --no-verify', { cpFallback: true });
    assert.ok(cpMeta && fs.existsSync(cpMeta.proofFile), 'cp fallback branch ran (not rsync)');
    assert.strictEqual(fs.readFileSync(path.join(targetDir, '.git'), 'utf-8'), gitfile, 'gitfile preserved');
    assert.ok(fs.statSync(path.join(targetDir, '.git')).isFile(), '.git remains a file');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.rmSync(sourceDir, { recursive: true, force: true });
    if (cpMeta?.binDir) fs.rmSync(cpMeta.binDir, { recursive: true, force: true });
  }
});

function buildCpFallbackLoopFixture(options = {}) {
  const dir = mkdtemp('pg-instantiate-cp-loop-');
  fs.mkdirSync(path.join(dir, '.genome'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.genome', 'mission.md'), '# Mission\n\nFixture.\n', 'utf-8');
  fs.writeFileSync(
    path.join(dir, 'package.json'),
    `${JSON.stringify({ name: 'pg-instantiate-cp-loop', version: '0.0.0', private: true }, null, 2)}\n`,
    'utf-8'
  );
  if (options.topLevelFile) {
    fs.writeFileSync(path.join(dir, options.topLevelFile), 'top-level-file\n', 'utf-8');
  }
  if (options.topDot) {
    fs.writeFileSync(path.join(dir, options.topDot), 'top-dot\n', 'utf-8');
  }
  if (options.withNodeModulesLast) {
    fs.writeFileSync(path.join(dir, 'aaa-before-nm.txt'), 'before\n', 'utf-8');
    fs.mkdirSync(path.join(dir, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'node_modules', 'pkg', 'index.js'), 'nm\n', 'utf-8');
  }
  if (options.docsDesignOnly) {
    fs.mkdirSync(path.join(dir, 'docs', 'design'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs', 'design', 'only.md'), 'design-only\n', 'utf-8');
  } else if (options.withDocs !== false) {
    fs.mkdirSync(path.join(dir, 'docs', 'design'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'docs', 'design', intakeName), 'intake\n', 'utf-8');
    fs.writeFileSync(path.join(dir, 'docs', otherDocName), 'other-doc\n', 'utf-8');
    fs.writeFileSync(path.join(dir, 'docs', '.fixture-dot'), 'dot\n', 'utf-8');
  }
  if (options.tmpDotLast) {
    fs.mkdirSync(path.join(dir, '.git', 'objects'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.git', 'HEAD'), 'ref\n', 'utf-8');
    fs.mkdirSync(path.join(dir, '.tmp-loop-last'), { recursive: true });
    fs.writeFileSync(path.join(dir, '.tmp-loop-last', 'x'), 'tmp\n', 'utf-8');
  }
  return dir;
}

function cpFallbackCopyFailureCases() {
  return [
    {
      name: 'top-level file',
      failBasenames: ['README.md'],
      build: () => {
        const dir = buildCpFallbackLoopFixture({ topLevelFile: 'README.md', withDocs: false });
        return dir;
      },
    },
    {
      name: 'top-level dotfile',
      failBasenames: ['.pg-top-dot'],
      build: () => buildCpFallbackLoopFixture({ topDot: '.pg-top-dot', withDocs: false }),
    },
    {
      name: 'docs file',
      failBasenames: [otherDocName],
      build: () => buildCpFallbackLoopFixture(),
    },
    {
      name: 'docs dotfile',
      failBasenames: ['.fixture-dot'],
      build: () => buildCpFallbackLoopFixture(),
    },
  ];
}

for (const copyCase of cpFallbackCopyFailureCases()) {
  test(`instantiate.sh cp fallback fails on ${copyCase.name} copy error`, () => {
    const sourceDir = copyCase.build();
    const targetDir = mkdtemp();
    let cpMeta;
    try {
      const { err, cpFallbackMeta } = runInstantiateExpectFailure(sourceDir, targetDir, '--no-verify', {
        cpFallback: { failBasenames: copyCase.failBasenames },
      });
      cpMeta = cpFallbackMeta;
      const stderr = err.stderr || '';
      assert.match(stderr, /cp: simulated failure/, `${copyCase.name}: stderr mentions cp failure`);
    } finally {
      fs.rmSync(targetDir, { recursive: true, force: true });
      fs.rmSync(sourceDir, { recursive: true, force: true });
      if (cpMeta?.binDir) fs.rmSync(cpMeta.binDir, { recursive: true, force: true });
    }
  });
}

test('instantiate.sh cp fallback succeeds when last top-level entry is skipped node_modules', () => {
  const sourceDir = buildCpFallbackLoopFixture({ withNodeModulesLast: true, withDocs: false });
  const targetDir = mkdtemp();
  let cpMeta;
  try {
    cpMeta = runInstantiate(sourceDir, targetDir, '--no-verify', { cpFallback: true });
    assert.ok(fs.existsSync(path.join(targetDir, 'aaa-before-nm.txt')), 'file before node_modules copied');
    assert.ok(!fs.existsSync(path.join(targetDir, 'node_modules')), 'node_modules skipped');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.rmSync(sourceDir, { recursive: true, force: true });
    if (cpMeta?.binDir) fs.rmSync(cpMeta.binDir, { recursive: true, force: true });
  }
});

test('instantiate.sh cp fallback succeeds when docs only contains skipped design', () => {
  const sourceDir = buildCpFallbackLoopFixture({ docsDesignOnly: true });
  const targetDir = mkdtemp();
  let cpMeta;
  try {
    cpMeta = runInstantiate(sourceDir, targetDir, '--no-verify', { cpFallback: true });
    assert.ok(fs.existsSync(path.join(targetDir, 'docs')), 'docs directory created');
    assert.ok(!fs.existsSync(path.join(targetDir, 'docs', 'design', 'only.md')), 'design not copied');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.rmSync(sourceDir, { recursive: true, force: true });
    if (cpMeta?.binDir) fs.rmSync(cpMeta.binDir, { recursive: true, force: true });
  }
});

test('instantiate.sh cp fallback succeeds when last dotfile loop entry is skipped .tmp-*', () => {
  const sourceDir = buildCpFallbackLoopFixture({ tmpDotLast: true, withDocs: false });
  const targetDir = mkdtemp();
  let cpMeta;
  try {
    cpMeta = runInstantiate(sourceDir, targetDir, '--no-verify', { cpFallback: true });
    assert.ok(!fs.existsSync(path.join(targetDir, '.tmp-loop-last')), '.tmp-* skipped');
    assert.ok(fs.existsSync(path.join(targetDir, 'package.json')), 'ordinary files still copied');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.rmSync(sourceDir, { recursive: true, force: true });
    if (cpMeta?.binDir) fs.rmSync(cpMeta.binDir, { recursive: true, force: true });
  }
});

test('instantiate.sh cp fallback with empty docs directory', () => {
  const sourceDir = buildCpFallbackLoopFixture({ withDocs: false });
  fs.mkdirSync(path.join(sourceDir, 'docs'), { recursive: true });
  const targetDir = mkdtemp();
  let cpMeta;
  try {
    cpMeta = runInstantiate(sourceDir, targetDir, '--no-verify', { cpFallback: true });
    assert.ok(fs.existsSync(path.join(targetDir, 'docs')), 'empty docs dir copied');
    assert.strictEqual(fs.readdirSync(path.join(targetDir, 'docs')).length, 0, 'docs remains empty');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.rmSync(sourceDir, { recursive: true, force: true });
    if (cpMeta?.binDir) fs.rmSync(cpMeta.binDir, { recursive: true, force: true });
  }
});
