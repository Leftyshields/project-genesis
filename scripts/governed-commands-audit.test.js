'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const test = require('node:test');

const repoRoot = path.join(__dirname, '..');
const commandsDir = path.join(repoRoot, '.cursor', 'commands');

const NINE_STEP_COMMANDS = [
  'capture_issue.md',
  'explore.md',
  'design_decisions.md',
  'create_plan.md',
  'pre_implementation_checklist.md',
  'execute_plan.md',
  'code_review.md',
  'qa_checklist.md',
  'postmortem.md',
];

const GOVERNED_MID_RUN_MARKER = 'When project governance is **not** engaged';
const FORBIDDEN_BARE_INIT =
  /run `npm run genesis:run -- init --autonomous`, then continue remaining steps per/;

test('nine step commands document governed vs legacy mid-run autonomous', () => {
  for (const file of NINE_STEP_COMMANDS) {
    const content = fs.readFileSync(path.join(commandsDir, file), 'utf-8');
    assert.ok(
      content.includes(GOVERNED_MID_RUN_MARKER),
      `${file} must explain governance_engaged before suggesting genesis-run init`
    );
    assert.ok(
      content.includes('start-story') && content.includes('--mode autonomous'),
      `${file} must name governed autonomous entry via start-story --mode autonomous`
    );
    assert.ok(
      content.includes('start-one-off'),
      `${file} must name start-one-off for bug, design_investigation, and adhoc`
    );
    assert.ok(
      !FORBIDDEN_BARE_INIT.test(content),
      `${file} still instructs bare genesis-run init without governance guard`
    );
  }
});

test('postmortem command does not require docs/CLOSURE only under governance', () => {
  const content = fs.readFileSync(path.join(commandsDir, 'postmortem.md'), 'utf-8');
  assert.ok(content.includes('closure_<ISSUE_ID>.md'));
  assert.ok(content.includes('artifacts/closure'));
  const legacyOk = content.includes('else `docs/CLOSURE_');
  assert.ok(legacyOk, 'postmortem must keep legacy docs/CLOSURE path when not governed');
});

test('genesis_run.md documents governed initialization entry', () => {
  const content = fs.readFileSync(path.join(commandsDir, 'genesis_run.md'), 'utf-8');
  assert.ok(content.includes('start-story'));
  assert.ok(content.includes('clear-halt'));
  assert.ok(content.includes('governance_engaged'));
});