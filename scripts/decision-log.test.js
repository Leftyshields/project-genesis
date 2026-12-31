'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');

const {
  appendDecisionRow,
  appendRunStartRow,
  ingestUxTradeoffsFromDesign,
  decisionsPath,
  cleanCell,
} = require('./decision-log.js');

function mkdtemp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-decision-log-'));
}

test('cleanCell strips tabs and prefixes formula chars', () => {
  assert.strictEqual(cleanCell('=1+1'), "'=1+1");
  assert.strictEqual(cleanCell('ok'), 'ok');
  assert.strictEqual(cleanCell('a\rb'), 'a b');
  assert.strictEqual(cleanCell('a\u2028b'), 'a b');
});

test('appendDecisionRow creates TSV with header', () => {
  const root = mkdtemp();
  try {
    appendDecisionRow(root, 'test', 'decide', 'because', 'file:1', 'done');
    const content = fs.readFileSync(decisionsPath(root), 'utf-8');
    assert.ok(content.startsWith('ts\tphase\tdecision'));
    assert.ok(content.includes('\ttest\tdecide\t'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('appendRunStartRow uses start phase', () => {
  const root = mkdtemp();
  try {
    appendRunStartRow(root, { runId: 'run-abc' });
    const content = fs.readFileSync(decisionsPath(root), 'utf-8');
    assert.ok(content.includes('\tstart\t'));
    assert.ok(content.includes('run_id:run-abc'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('decision log dedup is per work item and run', () => {
  const { logStepComplete, decisionLogContainsStep, decisionsPath } = require('./decision-log.js');
  const root = mkdtemp();
  try {
    logStepComplete(root, 'capture', ['a.md'], { work_item_id: 'wi_1', run_id: 'run-1' });
    logStepComplete(root, 'capture', ['b.md'], { work_item_id: 'wi_2', run_id: 'run-2' });
    assert.ok(decisionLogContainsStep(root, 'capture', { work_item_id: 'wi_1', run_id: 'run-1' }));
    assert.ok(decisionLogContainsStep(root, 'capture', { work_item_id: 'wi_2', run_id: 'run-2' }));
    const rows = fs
      .readFileSync(decisionsPath(root), 'utf-8')
      .split('\n')
      .filter((l) => l.includes('completed genesis step capture'));
    assert.strictEqual(rows.length, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('decision log dedup: run-1 does not match run-10', () => {
  const { logStepComplete, decisionLogContainsStep } = require('./decision-log.js');
  const root = mkdtemp();
  try {
    logStepComplete(root, 'explore', ['a.md'], { work_item_id: 'wi_a', run_id: 'run-10' });
    assert.ok(
      decisionLogContainsStep(root, 'explore', { work_item_id: 'wi_a', run_id: 'run-10' })
    );
    assert.strictEqual(
      decisionLogContainsStep(root, 'explore', { work_item_id: 'wi_a', run_id: 'run-1' }),
      false
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('decision log backfill for two work items same step adds both without duplicates on retry', () => {
  const { logStepComplete, backfillDecisionLogFromWorkItem, decisionsPath } = require('./decision-log.js');
  const root = mkdtemp();
  try {
    logStepComplete(root, 'explore', ['wi1.md'], { work_item_id: 'wi_1', run_id: 'run-1' });
    const added = backfillDecisionLogFromWorkItem(
      root,
      [{ name: 'explore', artifacts: ['wi2.md'] }],
      { work_item_id: 'wi_2', run_id: 'run-2' }
    );
    assert.strictEqual(added, 1);
    const again = backfillDecisionLogFromWorkItem(
      root,
      [{ name: 'explore', artifacts: ['wi2.md'] }],
      { work_item_id: 'wi_2', run_id: 'run-2' }
    );
    assert.strictEqual(again, 0);
    const rows = fs
      .readFileSync(decisionsPath(root), 'utf-8')
      .split('\n')
      .filter((l) => l.includes('completed genesis step explore'));
    assert.strictEqual(rows.length, 2);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('decision log backfill for second work item fails when decisions.tsv is a symlink', () => {
  const { logStepComplete, backfillDecisionLogFromWorkItem, decisionsPath } = require('./decision-log.js');
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    logStepComplete(root, 'explore', ['a.md'], { work_item_id: 'wi_1', run_id: 'run-1' });
    const decisions = decisionsPath(root);
    fs.unlinkSync(decisions);
    const escape = path.join(os.tmpdir(), `pg-decisions-escape-${process.pid}-${Date.now()}.tsv`);
    fs.writeFileSync(escape, 'ts\tphase\tdecision\twhy\tevidence\tresult\n', 'utf-8');
    fs.symlinkSync(escape, decisions);
    assert.throws(
      () =>
        backfillDecisionLogFromWorkItem(
          root,
          [{ name: 'explore', artifacts: ['b.md'] }],
          { work_item_id: 'wi_2', run_id: 'run-2' }
        ),
      /symbolic link/
    );
    try {
      fs.unlinkSync(escape);
    } catch {
      /* */
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('ingestUxTradeoffsFromDesign appends rows for tradeoff blocks', () => {
  const root = mkdtemp();
  try {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai/context/design_decisions.md'),
      `### UX tradeoff: nav / item count
Governing law(s): Hick
Decision: grouped nav
Rejected: flat list too slow
Mode: autonomous
`,
      'utf-8'
    );
    const n = ingestUxTradeoffsFromDesign(root);
    assert.strictEqual(n, 1);
    const content = fs.readFileSync(decisionsPath(root), 'utf-8');
    assert.ok(content.includes('UX tradeoff nav / item count'));
    assert.ok(content.includes('grouped nav'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
