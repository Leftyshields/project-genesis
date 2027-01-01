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
const projectStateRel = path.join('.genesis', 'project', 'project.json');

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
  fs.mkdirSync(path.join(dir, '.genesis', 'project', 'work_items'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, projectStateRel),
    `${JSON.stringify({ schema_version: '1.0.0', project_id: 'proj_fixture', revision: 0 }, null, 2)}\n`,
    'utf-8'
  );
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
  const failBasename = options.failBasename || '';
  const failCaseArm = failBasename
    ? `  ${failBasename}) echo "cp: simulated failure for $arg" >&2; exit 1 ;;`
    : '';
  const cpWrapper = path.join(binDir, 'cp');
  fs.writeFileSync(
    cpWrapper,
    `#!/bin/sh
touch "${proofFile}"
for arg in "$@"; do
  case "$arg" in -*) continue ;; esac
  base=$(basename "$arg")
  case "$base" in
${failCaseArm}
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

function envForVerify() {
  const standard = '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin';
  return { ...process.env, PATH: `${standard}:${process.env.PATH || ''}` };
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

function assertNoProjectStateCopied(targetDir, label) {
  assert.ok(
    !fs.existsSync(path.join(targetDir, projectStateRel)),
    `${label}: .genesis/project/ must not be copied`
  );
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
    assert.ok(
      pkg.scripts.test?.includes('genesis-state.test.js'),
      'instantiated npm test must include genesis-state tests'
    );
    assert.ok(
      pkg.scripts.test?.includes('genesis-state-scenario10.e2e.test.js'),
      'instantiated npm test must include genesis-state scenario tests'
    );

    execSync('npm test', { cwd: targetDir, encoding: 'utf-8', stdio: 'pipe' });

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
    assertNoProjectStateCopied(targetDir, 'rsync path');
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
    assertNoProjectStateCopied(targetDir, 'cp fallback');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.rmSync(sourceDir, { recursive: true, force: true });
    if (cpMeta?.binDir) fs.rmSync(cpMeta.binDir, { recursive: true, force: true });
  }
});

test('instantiate.sh rsync path excludes .genesis/project', () => {
  const sourceDir = buildDesignExcludeFixture();
  const targetDir = mkdtemp();
  try {
    runInstantiate(sourceDir, targetDir, '--no-verify');
    assertNoProjectStateCopied(targetDir, 'rsync path');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.rmSync(sourceDir, { recursive: true, force: true });
  }
});

test('instantiate.sh cp fallback excludes .genesis/project', () => {
  const sourceDir = buildDesignExcludeFixture();
  const targetDir = mkdtemp();
  let cpMeta;
  try {
    cpMeta = runInstantiate(sourceDir, targetDir, '--no-verify', { cpFallback: true });
    assert.ok(cpMeta && fs.existsSync(cpMeta.proofFile), 'cp fallback branch ran (not rsync)');
    assertNoProjectStateCopied(targetDir, 'cp fallback');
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

const cpFallbackCopyFailureBasenames = ['README.md', '.pg-top-dot', otherDocName, '.fixture-dot'];

test('instantiate.sh cp fallback fails on cp error in each copy loop', () => {
  for (const failBasename of cpFallbackCopyFailureBasenames) {
    const sourceDir = buildDesignExcludeFixture();
    const targetDir = mkdtemp();
    let binDir;
    try {
      if (failBasename === 'README.md') {
        fs.rmSync(path.join(sourceDir, 'docs'), { recursive: true, force: true });
        fs.writeFileSync(path.join(sourceDir, 'README.md'), 'readme\n', 'utf-8');
      } else if (failBasename === '.pg-top-dot') {
        fs.rmSync(path.join(sourceDir, 'docs'), { recursive: true, force: true });
        fs.writeFileSync(path.join(sourceDir, '.pg-top-dot'), 'dot\n', 'utf-8');
      }

      const cpMeta = makeCpFallbackPathEnv({ failBasename });
      binDir = cpMeta.binDir;
      let execErr;
      try {
        execSync(`/bin/sh "${scriptPath}" "${sourceDir}" "${targetDir}" --no-verify`, {
          cwd: repoRoot,
          stdio: 'pipe',
          encoding: 'utf-8',
          env: { ...process.env, PATH: cpMeta.pathEnv },
        });
      } catch (err) {
        execErr = err;
      }
      assert.ok(execErr && execErr.status, `${failBasename}: instantiate.sh should exit with failure`);
      const combined = `${execErr.stdout || ''}${execErr.stderr || ''}`;
      assert.ok(!combined.includes('Copy complete'), `${failBasename}: must not print Copy complete`);
      assert.ok(!combined.includes('Verification: ok'), `${failBasename}: must not run verification`);
      assert.match(execErr.stderr || '', /cp: simulated failure/, `${failBasename}: stderr mentions cp failure`);
    } finally {
      fs.rmSync(targetDir, { recursive: true, force: true });
      fs.rmSync(sourceDir, { recursive: true, force: true });
      if (binDir) fs.rmSync(binDir, { recursive: true, force: true });
    }
  }
});

test('instantiate.sh cp fallback succeeds when last loop entry is skipped', () => {
  const docsDesignSource = buildDesignExcludeFixture();
  fs.rmSync(path.join(docsDesignSource, 'docs', otherDocName));
  fs.rmSync(path.join(docsDesignSource, 'docs', '.fixture-dot'));

  const tmpDotSource = buildDesignExcludeFixture();
  fs.rmSync(path.join(tmpDotSource, 'docs'), { recursive: true, force: true });
  fs.mkdirSync(path.join(tmpDotSource, '.git', 'objects'), { recursive: true });
  fs.writeFileSync(path.join(tmpDotSource, '.git', 'HEAD'), 'ref\n', 'utf-8');
  fs.mkdirSync(path.join(tmpDotSource, '.tmp-loop-last'), { recursive: true });
  fs.writeFileSync(path.join(tmpDotSource, '.tmp-loop-last', 'x'), 'tmp\n', 'utf-8');

  const cases = [
    {
      sourceDir: docsDesignSource,
      assertTarget(targetDir) {
        assert.ok(fs.existsSync(path.join(targetDir, 'docs')), 'docs directory created');
        assert.ok(
          !fs.existsSync(path.join(targetDir, 'docs', 'design', intakeName)),
          'design skipped as last docs/* entry'
        );
      },
    },
    {
      sourceDir: tmpDotSource,
      assertTarget(targetDir) {
        assert.ok(!fs.existsSync(path.join(targetDir, '.tmp-loop-last')), '.tmp-* skipped as last dotfile entry');
      },
    },
  ];

  try {
    for (const { sourceDir, assertTarget } of cases) {
      const targetDir = mkdtemp();
      let binDir;
      try {
        const cpMeta = makeCpFallbackPathEnv();
        binDir = cpMeta.binDir;
        execSync(`/bin/sh "${scriptPath}" "${sourceDir}" "${targetDir}" --no-verify`, {
          cwd: repoRoot,
          stdio: 'pipe',
          encoding: 'utf-8',
          env: { ...process.env, PATH: cpMeta.pathEnv },
        });
        assertTarget(targetDir);
      } finally {
        fs.rmSync(targetDir, { recursive: true, force: true });
        if (binDir) fs.rmSync(binDir, { recursive: true, force: true });
      }
    }
  } finally {
    fs.rmSync(docsDesignSource, { recursive: true, force: true });
    fs.rmSync(tmpDotSource, { recursive: true, force: true });
  }
});

function assertFreshInstallPlanningMutations(targetDir, label) {
  assert.ok(
    fs.existsSync(path.join(targetDir, 'lib', 'genesis-test-only-api.js')),
    `${label}: test API copied for npm test`
  );
  const scriptPath = path.join(targetDir, '.planning-mutations-check.js');
  fs.writeFileSync(
    scriptPath,
    `'use strict';
const pm = require('./lib/genesis-project-mode.js');
const g = require('./lib/genesis-state.js');
const root = process.cwd();
g.initProjectStore(root, { project_id: 'inst_plan' });
g.createWorkItem(root, { work_item_id: 'wi_inst', work_item_type: 'story' });
pm.setDefinitionArtifact(root, { artifact: 'requirements', text: '# Requirements\\n\\nInstalled base.\\n' });
pm.addRequirementAfterLaunch(root, { text: 'Installed follow-up requirement' });
console.log('planning-mutations-ok');
`,
    'utf-8'
  );
  const out = execSync(`node "${scriptPath}"`, {
    cwd: targetDir,
    encoding: 'utf-8',
    stdio: 'pipe',
  });
  assert.match(out, /planning-mutations-ok/);
}

test('instantiate.sh rsync verified install runs npm test', () => {
  const targetDir = mkdtemp('pg-instantiate-verify-rsync-');
  try {
    runInstantiate(repoRoot, targetDir, '');
    assertFreshInstallPlanningMutations(targetDir, 'rsync');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
  }
});

test('instantiate.sh cp fallback verified install runs npm test', () => {
  const targetDir = mkdtemp('pg-instantiate-verify-cp-');
  let binDir;
  try {
    const cpMeta = runInstantiate(repoRoot, targetDir, '--no-verify', { cpFallback: true });
    binDir = cpMeta.binDir;
    execSync('sh scripts/verify-genesis.sh', {
      cwd: targetDir,
      encoding: 'utf-8',
      stdio: 'pipe',
      env: envForVerify(),
    });
    assertFreshInstallPlanningMutations(targetDir, 'cp');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
    if (binDir) fs.rmSync(binDir, { recursive: true, force: true });
  }
});

test('instantiate.sh cp fallback with empty docs directory', () => {
  const sourceDir = buildDesignExcludeFixture();
  fs.rmSync(path.join(sourceDir, 'docs'), { recursive: true, force: true });
  fs.mkdirSync(path.join(sourceDir, 'docs'), { recursive: true });
  const targetDir = mkdtemp();
  let binDir;
  try {
    const cpMeta = makeCpFallbackPathEnv();
    binDir = cpMeta.binDir;
    execSync(`/bin/sh "${scriptPath}" "${sourceDir}" "${targetDir}" --no-verify`, {
      cwd: repoRoot,
      stdio: 'pipe',
      encoding: 'utf-8',
      env: { ...process.env, PATH: cpMeta.pathEnv },
    });
    assert.ok(fs.existsSync(path.join(targetDir, 'docs')), 'empty docs dir present');
    assert.strictEqual(fs.readdirSync(path.join(targetDir, 'docs')).length, 0, 'docs remains empty');
  } finally {
    fs.rmSync(targetDir, { recursive: true, force: true });
    fs.rmSync(sourceDir, { recursive: true, force: true });
    if (binDir) fs.rmSync(binDir, { recursive: true, force: true });
  }
});
