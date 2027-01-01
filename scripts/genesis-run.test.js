'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execSync } = require('child_process');
const assert = require('assert');
const test = require('node:test');

const {
  resolveMode,
  initRun,
  stepComplete,
  haltRun,
  runTests,
  readRunConfig,
  parseIssueIdFromCapture,
  validateStepGate,
  expectedNextStep,
  mergeGateArtifacts,
  runWorkflowComplete,
  parseArtifactsArg,
  TEST_RESULTS_FILE,
  DECISIONS_REL,
  STEP_ORDER,
  effectiveStepArtifacts,
} = require('./genesis-run.js');

const repoRoot = path.join(__dirname, '..');
const cliPath = path.join(__dirname, 'genesis-run.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-genesis-run-'));
}

function writeCapture(root, issueId = 'EPH-TEST-001') {
  fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
  fs.writeFileSync(
    path.join(root, '.ai', 'context', 'last_capture.md'),
    `# Issue ID\n${issueId}\n`,
    'utf-8'
  );
}

test('resolveMode: CLI flags override env and default', () => {
  assert.strictEqual(resolveMode(['--autonomous'], {}), 'autonomous');
  assert.strictEqual(resolveMode(['--interactive'], { GENESIS_AUTONOMOUS: 'true' }), 'interactive');
  assert.strictEqual(resolveMode(['--interactive', '--autonomous'], {}), 'interactive');
  assert.strictEqual(resolveMode([], { GENESIS_AUTONOMOUS: 'yes' }), 'autonomous');
  assert.strictEqual(resolveMode([], { GENESIS_AUTONOMOUS: '1' }), 'autonomous');
  assert.strictEqual(resolveMode([], {}), 'interactive');
});

test('initRun writes run_config.json and reads issue id from capture', () => {
  const root = mkdtemp();
  try {
    writeCapture(root);

    const config = initRun(root, { mode: 'autonomous', reflect: true });
    assert.strictEqual(config.mode, 'autonomous');
    assert.strictEqual(config.issue_id, 'EPH-TEST-001');
    assert.strictEqual(config.reflect, true);
    assert.strictEqual(config.halted, false);

    const onDisk = readRunConfig(root);
    assert.ok(onDisk);
    assert.strictEqual(onDisk.mode, 'autonomous');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('initRun upgrades interactive to autonomous mid-run (preserves steps)', () => {
  const root = mkdtemp();
  try {
    writeCapture(root);
    initRun(root, { mode: 'interactive' });
    stepComplete(root, 'capture', ['.ai/context/last_capture.md'], { skipGateCheck: true });
    stepComplete(root, 'explore', ['.ai/context/last_explore.md'], { skipGateCheck: true });

    const upgraded = initRun(root, { mode: 'autonomous' });
    assert.strictEqual(upgraded.mode, 'autonomous');
    assert.ok(upgraded.mode_engaged_at);
    assert.strictEqual(upgraded.steps.length, 2);
    assert.strictEqual(expectedNextStep(upgraded), 'design_decisions');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('initRun rejects autonomous to interactive downgrade', () => {
  const root = mkdtemp();
  try {
    initRun(root, { mode: 'autonomous' });
    assert.throws(
      () => initRun(root, { mode: 'interactive' }),
      /cannot change/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('initRun re-init same mode updates reflect and issue_id', () => {
  const root = mkdtemp();
  try {
    writeCapture(root, 'EPH-OLD');
    initRun(root, { mode: 'interactive', reflect: false });

    writeCapture(root, 'EPH-NEW');
    const updated = initRun(root, { mode: 'interactive', reflect: true });

    assert.strictEqual(updated.issue_id, 'EPH-NEW');
    assert.strictEqual(updated.reflect, true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('readRunConfig throws on corrupt JSON', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(path.join(root, '.ai', 'context', 'run_config.json'), '{bad', 'utf-8');
    assert.throws(() => readRunConfig(root), /Invalid run_config.json/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('stepComplete appends steps without overwriting mode', () => {
  const root = mkdtemp();
  try {
    writeCapture(root);
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'last_capture.md'),
      '# Issue ID\nEPH-TEST-001\n',
      'utf-8'
    );
    initRun(root, { mode: 'autonomous' });
    stepComplete(root, 'capture', ['.ai/context/last_capture.md'], { skipGateCheck: true });
    const config = readRunConfig(root);
    assert.strictEqual(config.mode, 'autonomous');
    assert.strictEqual(config.steps.length, 1);
    assert.strictEqual(config.steps[0].name, 'capture');
    const trailPath = path.join(root, DECISIONS_REL);
    assert.ok(fs.existsSync(trailPath));
    const trail = fs.readFileSync(trailPath, 'utf-8');
    assert.ok(trail.includes('\tcapture\t'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('stepComplete throws when run is halted', () => {
  const root = mkdtemp();
  try {
    initRun(root, { mode: 'interactive' });
    haltRun(root, 'execute_plan', 'missing dependency');
    assert.throws(
      () => stepComplete(root, 'qa', [], { skipGateCheck: true }),
      /Run halted/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('stepComplete enforces artifact gates', () => {
  const root = mkdtemp();
  try {
    initRun(root, { mode: 'interactive' });
    assert.throws(
      () => stepComplete(root, 'capture'),
      /Step gate failed/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('stepComplete enforces step order', () => {
  const root = mkdtemp();
  try {
    writeCapture(root);
    initRun(root, { mode: 'interactive' });
    stepComplete(root, 'capture', ['.ai/context/last_capture.md'], { skipGateCheck: true });
    assert.throws(
      () => stepComplete(root, 'execute_plan', [], { skipGateCheck: true }),
      /Step order violation/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('validateStepGate detects missing capture issue id', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'last_capture.md'),
      '# Title\nno issue id\n',
      'utf-8'
    );
    const gate = validateStepGate(root, 'capture');
    assert.strictEqual(gate.valid, false);
    assert.ok(gate.missing.some((m) => m.includes('Issue ID')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('expectedNextStep returns first step for empty config', () => {
  assert.strictEqual(expectedNextStep(null), 'capture');
  assert.strictEqual(expectedNextStep({ steps: [] }), 'capture');
});

test('parseArtifactsArg splits comma-separated paths', () => {
  const argv = ['step-complete', 'qa', '--artifacts', 'a.json,b.json', 'extra'];
  assert.deepStrictEqual(parseArtifactsArg(argv), ['a.json', 'b.json']);
});

test('haltRun sets halted fields', () => {
  const root = mkdtemp();
  try {
    initRun(root, { mode: 'interactive' });
    haltRun(root, 'execute_plan', 'missing dependency');
    const config = readRunConfig(root);
    assert.strictEqual(config.halted, true);
    assert.strictEqual(config.halt_step, 'execute_plan');
    assert.strictEqual(config.halt_reason, 'missing dependency');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('runTests writes test_results.json', () => {
  const root = mkdtemp();
  try {
    fs.writeFileSync(
      path.join(root, 'package.json'),
      JSON.stringify({
        name: 'test-pkg',
        scripts: { test: 'node -e "process.exit(0)"' },
      }),
      'utf-8'
    );

    const result = runTests(root, { attempt: 1 });
    assert.strictEqual(result.passed, true);

    const resultsPath = path.join(root, '.ai', 'context', TEST_RESULTS_FILE);
    assert.ok(fs.existsSync(resultsPath));
    const data = JSON.parse(fs.readFileSync(resultsPath, 'utf-8'));
    assert.strictEqual(data.final_passed, true);
    assert.strictEqual(data.attempts.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('runTests rejects non-npm test commands', () => {
  const root = mkdtemp();
  try {
    assert.throws(() => runTests(root, { testCommand: 'rm -rf /' }), /Only "npm test"/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('parseIssueIdFromCapture returns null when missing', () => {
  const root = mkdtemp();
  try {
    assert.strictEqual(parseIssueIdFromCapture(root), null);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('CLI init --autonomous upgrades interactive mid-run', () => {
  const root = mkdtemp();
  try {
    writeCapture(root);
    initRun(root, { mode: 'interactive' });
    stepComplete(root, 'capture', ['.ai/context/last_capture.md'], { skipGateCheck: true });

    const out = execSync(`node "${cliPath}" init --autonomous`, {
      cwd: root,
      encoding: 'utf-8',
    });
    const config = JSON.parse(out);
    assert.strictEqual(config.mode, 'autonomous');
    assert.strictEqual(config.steps.length, 1);
    assert.strictEqual(expectedNextStep(config), 'explore');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('CLI init --autonomous writes autonomous mode', () => {
  const root = mkdtemp();
  try {
    writeCapture(root);
    const out = execSync(`node "${cliPath}" init --autonomous`, {
      cwd: root,
      encoding: 'utf-8',
    });
    const config = JSON.parse(out);
    assert.strictEqual(config.mode, 'autonomous');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R5: step-complete after postmortem is rejected', () => {
  const root = mkdtemp();
  try {
    initRun(root, { mode: 'interactive' });
    for (const step of STEP_ORDER) {
      stepComplete(root, step, [], { skipGateCheck: true });
    }
    assert.throws(
      () => stepComplete(root, 'postmortem', [], { skipGateCheck: true }),
      /already completed postmortem/
    );
    const config = readRunConfig(root);
    assert.ok(runWorkflowComplete(config));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R5: issue id change with steps requires reset', () => {
  const root = mkdtemp();
  try {
    writeCapture(root, 'EPH-ONE');
    initRun(root, { mode: 'interactive' });
    stepComplete(root, 'capture', ['.ai/context/last_capture.md'], { skipGateCheck: true });
    writeCapture(root, 'EPH-TWO');
    assert.throws(() => initRun(root, { mode: 'interactive' }), /Issue ID changed/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R5: custom artifacts cannot skip required gate files', () => {
  const root = mkdtemp();
  try {
    initRun(root, { mode: 'interactive' });
    const merged = mergeGateArtifacts('capture', ['.ai/context/decoy.md']);
    assert.ok(merged.includes('.ai/context/last_capture.md'));
    assert.throws(() => stepComplete(root, 'capture', ['.ai/context/decoy.md']), /Step gate failed/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function writeGovernedGateStubs(root, stepName) {
  const genesis = require('../lib/genesis-test-only-api.js');
  const arts = effectiveStepArtifacts(root, stepName);
  for (const rel of arts) {
    const full = path.join(root, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    if (rel.endsWith('test_results.json')) {
      const wiId = genesis.activeWorkItemId(root);
      const wi = genesis.readWorkItem(root, wiId);
      fs.writeFileSync(
        full,
        JSON.stringify({
          final_passed: true,
          approval_binding_hash_at_qa: genesis.hashStoryStartApprovalBinding(root, wi),
          requirements_scope_hash_at_qa: null,
        }),
        'utf-8'
      );
    } else if (rel.includes('last_capture')) {
      fs.writeFileSync(full, `# Issue ID\nEPH-TEST-001\n\nSubstantive capture body for gate.\n`, 'utf-8');
    } else {
      fs.writeFileSync(full, '# Section\n\nSubstantive artifact body for governed gate check.\n', 'utf-8');
    }
  }
}

function setupGovernedLegacyRun(root) {
  const genesis = require('../lib/genesis-test-only-api.js');
  genesis.initProjectStore(root, { project_id: 'proj_r5g' });
  genesis.createWorkItem(root, { work_item_id: 'wi_r5g', work_item_type: 'bug' });
  genesis.setActiveWorkItem(root, 'wi_r5g');
  genesis.updateWorkItem(root, 'wi_r5g', (d) => ({
    ...d,
    status: 'active',
    run_id: 'run-r5g',
    revision: d.revision + 1,
  }));
  genesis.writeRunConfigDerivedCache(root, genesis.readWorkItem(root, 'wi_r5g'), null);
}

test('R5 governed: step-complete after postmortem is rejected', () => {
  const root = mkdtemp();
  const genesis = require('../lib/genesis-test-only-api.js');
  try {
    setupGovernedLegacyRun(root);
    initRun(root, {
      mode: 'interactive',
      authorizedByStateCli: true,
      workItemId: 'wi_r5g',
    });
    for (const step of STEP_ORDER) {
      writeGovernedGateStubs(root, step);
      stepComplete(root, step, [], { skipGateCheck: true });
    }
    assert.throws(
      () => {
        writeGovernedGateStubs(root, 'explore');
        stepComplete(root, 'explore', [], { skipGateCheck: true });
      },
      /closed/
    );
    writeGovernedGateStubs(root, 'postmortem');
    const again = stepComplete(root, 'postmortem', [], { skipGateCheck: true });
    assert.ok(again);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function writeGovernedCapture(root, issueId) {
  const genesis = require('../lib/genesis-test-only-api.js');
  const rel = genesis.scopedArtifactRel('wi_r5g', '.ai/context/last_capture.md');
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, `# Issue ID\n${issueId}\n\nSubstantive capture body for gate.\n`, 'utf-8');
}

test('R5 governed: issue id change with steps requires reset', () => {
  const root = mkdtemp();
  try {
    setupGovernedLegacyRun(root);
    writeGovernedCapture(root, 'EPH-ONE');
    initRun(root, { mode: 'interactive', authorizedByStateCli: true, workItemId: 'wi_r5g' });
    writeGovernedGateStubs(root, 'capture');
    stepComplete(root, 'capture', [], { skipGateCheck: true });
    writeGovernedCapture(root, 'EPH-TWO');
    assert.throws(
      () => initRun(root, { mode: 'interactive', authorizedByStateCli: true, workItemId: 'wi_r5g' }),
      /Issue ID changed/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('R5 governed: custom artifacts cannot skip required gate files', () => {
  const root = mkdtemp();
  try {
    setupGovernedLegacyRun(root);
    initRun(root, { mode: 'interactive', authorizedByStateCli: true, workItemId: 'wi_r5g' });
    assert.throws(
      () => stepComplete(root, 'capture', ['.ai/context/decoy.md']),
      /Step gate failed/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('CLI validate-gate fails without capture artifact', () => {
  const root = mkdtemp();
  try {
    initRun(root, { mode: 'interactive' });
    assert.throws(
      () => execSync(`node "${cliPath}" validate-gate capture`, { cwd: root, encoding: 'utf-8' }),
      /Command failed/
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
