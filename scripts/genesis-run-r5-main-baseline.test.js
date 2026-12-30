'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const assert = require('assert');
const test = require('node:test');

const mainPath = process.env.GENESIS_RUN_MAIN_PATH;
if (!mainPath) {
  test('R5 baseline on main (skipped unless GENESIS_RUN_MAIN_PATH set)', () => {});
} else {
  // eslint-disable-next-line import/no-dynamic-require, global-require
  const gr = require(mainPath);
  const { STEP_ORDER } = gr;

  function mkdtemp() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'pg-r5-main-'));
  }

  function writeCapture(root, id) {
    fs.mkdirSync(path.join(root, '.ai', 'context'), { recursive: true });
    fs.writeFileSync(
      path.join(root, '.ai', 'context', 'last_capture.md'),
      `# Issue ID\n${id}\n`,
      'utf-8'
    );
  }

  test('main: post-complete postmortem not rejected (R5 gap)', () => {
    const r = mkdtemp();
    try {
      gr.initRun(r, { mode: 'interactive' });
      for (const s of STEP_ORDER) {
        gr.stepComplete(r, s, [], { skipGateCheck: true });
      }
      assert.doesNotThrow(() => gr.stepComplete(r, 'postmortem', [], { skipGateCheck: true }));
    } finally {
      fs.rmSync(r, { recursive: true, force: true });
    }
  });

  test('main: issue id change with steps not rejected (R5 gap)', () => {
    const r = mkdtemp();
    try {
      writeCapture(r, 'EPH-ONE');
      gr.initRun(r, { mode: 'interactive' });
      gr.stepComplete(r, 'capture', ['.ai/context/last_capture.md'], { skipGateCheck: true });
      writeCapture(r, 'EPH-TWO');
      assert.doesNotThrow(() => gr.initRun(r, { mode: 'interactive' }));
    } finally {
      fs.rmSync(r, { recursive: true, force: true });
    }
  });

  test('main: decoy artifacts replace required list (R5 gap)', () => {
    const r = mkdtemp();
    try {
      writeCapture(r, 'EPH-1');
      gr.initRun(r, { mode: 'interactive' });
      gr.stepComplete(r, 'capture', ['.ai/context/last_capture.md'], { skipGateCheck: true });
      fs.writeFileSync(path.join(r, '.ai', 'context', 'decoy.md'), 'decoy\n', 'utf-8');
      fs.writeFileSync(path.join(r, '.ai', 'context', 'last_explore.md'), 'real explore\n', 'utf-8');
      assert.doesNotThrow(() => gr.stepComplete(r, 'explore', ['.ai/context/decoy.md']));
    } finally {
      fs.rmSync(r, { recursive: true, force: true });
    }
  });
}