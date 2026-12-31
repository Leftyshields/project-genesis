'use strict';

/**
 * Append only decision trail (TSV) for Genesis autonomous runs.
 * Columns: ts, phase, decision, why, evidence, result
 */

const path = require('path');
const gfs = require('../lib/genesis-fs.js');

const DECISIONS_REL = '.ai/context/decisions.tsv';
const HEADER = 'ts\tphase\tdecision\twhy\tevidence\tresult\n';

/** @param {string} value */
function cleanCell(value) {
  const v = String(value ?? '')
    .replace(/\t/g, ' ')
    .replace(/\r/g, ' ')
    .replace(/\u2028|\u2029/g, ' ')
    .replace(/\n/g, ' ')
    .trim();
  if (/^[=+\-@"]/.test(v)) {
    return `'${v}`;
  }
  return v;
}

/** @param {string} repoRoot */
function decisionsPath(repoRoot) {
  return path.join(repoRoot, DECISIONS_REL);
}

/** @param {string} repoRoot */
function ensureLogFile(repoRoot) {
  const rel = DECISIONS_REL;
  gfs.mkdirSync(repoRoot, path.dirname(rel), { recursive: true });
  if (!gfs.existsSync(repoRoot, rel) || gfs.statSync(repoRoot, rel).size === 0) {
    gfs.writeFileSync(repoRoot, rel, HEADER, 'utf-8');
  }
}

/**
 * @param {string} repoRoot
 * @param {string} phase
 * @param {string} decision
 * @param {string} why
 * @param {string} evidence
 * @param {string} result
 */
function appendDecisionRow(repoRoot, phase, decision, why, evidence, result) {
  ensureLogFile(repoRoot);
  const ts = new Date().toISOString();
  const row = [
    ts,
    cleanCell(phase),
    cleanCell(decision),
    cleanCell(why),
    cleanCell(evidence),
    cleanCell(result),
  ].join('\t');
  gfs.appendFileSync(repoRoot, DECISIONS_REL, `${row}\n`, 'utf-8');
}

/**
 * @param {string} repoRoot
 * @param {{ runId?: string | null }} options
 */
function appendRunStartRow(repoRoot, options = {}) {
  const runId = options.runId || 'unknown';
  appendDecisionRow(
    repoRoot,
    'start',
    'genesis run initialized',
    'decision trail marks boundary for this run',
    `run_id:${runId}`,
    'open'
  );
}

/**
 * Parse ### UX tradeoff blocks from design_decisions.md into trail rows.
 * @param {string} repoRoot
 */
function ingestUxTradeoffsFromDesign(repoRoot) {
  const designRel = '.ai/context/design_decisions.md';
  if (!gfs.existsSync(repoRoot, designRel)) return 0;
  const content = gfs.readFileSync(repoRoot, designRel, 'utf-8');
  const blocks = content.split(/^### UX tradeoff:/m).slice(1);
  let count = 0;
  for (const block of blocks) {
    const titleLine = block.split('\n')[0]?.trim() || 'ux decision';
    const body = block.trim();
    const decisionLine =
      body.match(/^Decision:\s*(.+)$/m)?.[1]?.trim() ||
      body.match(/^Governing law\(s\):\s*(.+)$/m)?.[1]?.trim() ||
      titleLine;
    const whyLine =
      body.match(/^Rejected:\s*(.+)$/m)?.[1]?.trim() ||
      body.match(/^Conflict:\s*(.+)$/m)?.[1]?.trim() ||
      'ux laws skill autonomous default';
    appendDecisionRow(
      repoRoot,
      'design_decisions',
      `UX tradeoff ${titleLine}`,
      whyLine,
      designRel,
      decisionLine
    );
    count += 1;
  }
  return count;
}

/**
 * @param {string} repoRoot
 * @param {string} stepName
 * @param {string[]} artifacts
 * @param {{ work_item_id?: string, run_id?: string }} scope
 */
function logStepComplete(repoRoot, stepName, artifacts, scope = {}) {
  const wi = scope.work_item_id || 'none';
  const run = scope.run_id || 'none';
  const evidence = artifacts.length
    ? `wi:${wi};run:${run};${artifacts.join(',')}`
    : `wi:${wi};run:${run};none`;
  appendDecisionRow(
    repoRoot,
    stepName,
    `completed genesis step ${stepName}`,
    'step gate passed and artifacts recorded',
    evidence,
    'completed'
  );
  if (stepName === 'design_decisions') {
    ingestUxTradeoffsFromDesign(repoRoot);
  }
}

/**
 * @param {string} repoRoot
 * @param {string} stepName
 * @param {{ work_item_id?: string, run_id?: string }} scope
 */
/**
 * @param {string} line
 * @returns {{ wi: string, run: string } | null}
 */
function parseEvidenceScopeFromLine(line) {
  const cells = line.split('\t');
  const evidence = cells[4] || '';
  const match = evidence.match(/^wi:([^;]+);run:([^;]+)/);
  if (!match) return null;
  return { wi: match[1], run: match[2] };
}

function decisionLogContainsStep(repoRoot, stepName, scope = {}) {
  const rel = DECISIONS_REL;
  if (!gfs.existsSync(repoRoot, rel)) return false;
  const text = gfs.readFileSync(repoRoot, rel, 'utf-8');
  const needle = `completed genesis step ${stepName}`;
  const wi = scope.work_item_id || 'none';
  const run = scope.run_id || 'none';
  return text.split('\n').some((line) => {
    if (!line.includes(needle)) return false;
    const parsed = parseEvidenceScopeFromLine(line);
    return parsed !== null && parsed.wi === wi && parsed.run === run;
  });
}

/**
 * Append decision rows for completed steps missing from the trail (idempotent).
 * @param {string} repoRoot
 * @param {object[]} stepsCompleted
 * @param {{ work_item_id?: string, run_id?: string }} scope
 */
function backfillDecisionLogFromWorkItem(repoRoot, stepsCompleted, scope = {}) {
  let added = 0;
  for (const step of stepsCompleted || []) {
    if (
      !step?.name ||
      decisionLogContainsStep(repoRoot, step.name, {
        work_item_id: scope.work_item_id,
        run_id: scope.run_id,
      })
    ) {
      continue;
    }
    logStepComplete(repoRoot, step.name, step.artifacts || [], scope);
    added += 1;
  }
  return added;
}

module.exports = {
  DECISIONS_REL,
  HEADER,
  cleanCell,
  decisionsPath,
  ensureLogFile,
  appendDecisionRow,
  appendRunStartRow,
  ingestUxTradeoffsFromDesign,
  logStepComplete,
  decisionLogContainsStep,
  backfillDecisionLogFromWorkItem,
  parseEvidenceScopeFromLine,
};