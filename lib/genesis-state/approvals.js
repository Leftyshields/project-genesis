'use strict';

const { assertValidId } = require('./ids.js');
const { readWorkItem, readApproval, writeApproval } = require('./store.js');
const { APPROVAL_SCHEMA_VERSION } = require('./paths.js');

/**
 * Record explicit local approval to start Story Development.
 * This is not authenticated identity (D14 OPEN).
 *
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {{ note?: string, mode?: string }} options
 */
function recordStoryStartApproval(repoRoot, workItemId, options = {}) {
  assertValidId(workItemId, 'work_item_id');
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi) throw new Error(`Unknown work_item_id: ${workItemId}`);

  const approvalId = `appr_${Date.now()}`;
  assertValidId(approvalId, 'approval_id');

  const record = {
    schema_version: APPROVAL_SCHEMA_VERSION,
    approval_id: approvalId,
    approval_type: 'story_start',
    work_item_id: workItemId,
    recorded_at: new Date().toISOString(),
    note: options.note || 'explicit story start approval (local record only)',
    execution_mode_at_approval: options.mode || wi.execution_mode || 'interactive',
    authenticated: false,
  };
  writeApproval(repoRoot, record);
  return record;
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 */
function hasStoryStartApproval(repoRoot, workItemId) {
  const fs = require('fs');
  const path = require('path');
  const { projectRoot } = require('./paths.js');
  const dir = path.join(projectRoot(repoRoot), 'approvals');
  if (!fs.existsSync(dir)) return false;
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  for (const file of files) {
    const raw = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf-8'));
    if (
      raw.approval_type === 'story_start' &&
      raw.work_item_id === workItemId &&
      raw.authenticated === false
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Bug and adhoc one-off flows skip backlog approval but still use workflow when started explicitly.
 * @param {object} workItem
 */
function skipsBacklogStartApproval(workItem) {
  return workItem.work_item_type === 'bug' || workItem.direct_workflow === true;
}

/**
 * Starting Story Development requires approval unless one-off type.
 * Eligibility alone never starts work.
 *
 * @param {string} repoRoot
 * @param {string} workItemId
 */
function assertMayStartStoryDevelopment(repoRoot, workItemId) {
  const wi = readWorkItem(repoRoot, workItemId);
  if (!wi) throw new Error(`Unknown work_item_id: ${workItemId}`);
  if (skipsBacklogStartApproval(wi)) return wi;
  if (!hasStoryStartApproval(repoRoot, workItemId)) {
    throw new Error(
      'Story start requires explicit recorded approval; eligibility does not start work'
    );
  }
  return wi;
}

module.exports = {
  recordStoryStartApproval,
  hasStoryStartApproval,
  skipsBacklogStartApproval,
  assertMayStartStoryDevelopment,
};