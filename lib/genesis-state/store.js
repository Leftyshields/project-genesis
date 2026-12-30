'use strict';

const fs = require('fs');
const path = require('path');
const {
  assertValidId,
  optionalValidId,
  assertValidIdList,
  assertNoSelfDependency,
} = require('./ids.js');
const { writeJsonAtomic, readJsonFile, updateJsonWithRevision, retryOnStale } = require('./io.js');
const { assertTrustedShape } = require('./trust.js');
const {
  PROJECT_SCHEMA_VERSION,
  WORK_ITEM_SCHEMA_VERSION,
  BACKLOG_SCHEMA_VERSION,
  APPROVAL_SCHEMA_VERSION,
  projectFile,
  backlogFile,
  workItemFile,
  approvalFile,
  projectRoot,
} = require('./paths.js');

const WORK_ITEM_TYPES = new Set(['story', 'bug', 'design_investigation', 'adhoc']);
const STATUSES = new Set(['draft', 'active', 'waiting', 'blocked', 'completed']);
const WORKFLOW_POSITIONS = new Set([
  'capture',
  'explore',
  'design_decisions',
  'create_plan',
  'pre_implementation_checklist',
  'execute_plan',
  'code_review',
  'qa',
  'postmortem',
  'none',
]);

/**
 * @param {object} raw
 */
function normalizeProjectRecord(raw) {
  assertTrustedShape(raw, 'project');
  if (raw.schema_version !== PROJECT_SCHEMA_VERSION) {
    throw new Error(`Unsupported project schema_version: ${raw.schema_version}`);
  }
  assertValidId(raw.project_id, 'project_id');
  return raw;
}

/**
 * @param {object} raw
 */
function normalizeWorkItemRecord(raw) {
  assertTrustedShape(raw, 'work_item');
  if (raw.schema_version !== WORK_ITEM_SCHEMA_VERSION) {
    throw new Error(`Unsupported work_item schema_version: ${raw.schema_version}`);
  }
  const workItemId = assertValidId(raw.work_item_id, 'work_item_id');
  if (!WORK_ITEM_TYPES.has(raw.work_item_type)) {
    throw new Error(`Invalid work_item_type: ${raw.work_item_type}`);
  }
  if (!STATUSES.has(raw.status)) {
    throw new Error(`Invalid status: ${raw.status}`);
  }
  if (!WORKFLOW_POSITIONS.has(raw.workflow_position)) {
    throw new Error(`Invalid workflow_position: ${raw.workflow_position}`);
  }
  optionalValidId(raw.epic_id, 'epic_id');
  optionalValidId(raw.phase_id, 'phase_id');
  const dependsOn = assertValidIdList(raw.depends_on || [], 'depends_on');
  assertNoSelfDependency(workItemId, dependsOn);
  if (typeof raw.revision !== 'number' || raw.revision < 0) {
    throw new Error('revision must be a non-negative number');
  }
  if (raw.capture_issue_id != null && typeof raw.capture_issue_id !== 'string') {
    throw new Error('capture_issue_id must be a string when present');
  }
  return raw;
}

function readProject(repoRoot) {
  const raw = readJsonFile(projectFile(repoRoot));
  return raw ? normalizeProjectRecord(raw) : null;
}

function writeProject(repoRoot, record) {
  normalizeProjectRecord(record);
  writeJsonAtomic(projectFile(repoRoot), record);
}

function readWorkItem(repoRoot, workItemId) {
  assertValidId(workItemId, 'work_item_id');
  const raw = readJsonFile(workItemFile(repoRoot, workItemId));
  return raw ? normalizeWorkItemRecord(raw) : null;
}

function listWorkItemIds(repoRoot) {
  const dir = path.join(projectRoot(repoRoot), 'work_items');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .map((name) => name.replace(/\.json$/, ''))
    .sort();
}

function readAllWorkItems(repoRoot) {
  return listWorkItemIds(repoRoot).map((id) => readWorkItem(repoRoot, id));
}

function writeWorkItem(repoRoot, record) {
  normalizeWorkItemRecord(record);
  writeJsonAtomic(workItemFile(repoRoot, record.work_item_id), record);
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {(wi: object) => object} mutator
 */
function updateWorkItem(repoRoot, workItemId, mutator) {
  assertValidId(workItemId, 'work_item_id');
  return retryOnStale(() => {
    const file = workItemFile(repoRoot, workItemId);
    const current = readWorkItem(repoRoot, workItemId);
    if (!current) throw new Error(`Unknown work_item_id: ${workItemId}`);
    const expectedRevision = current.revision;
    return updateJsonWithRevision(
      file,
      (doc) => {
        const next = mutator(doc);
        normalizeWorkItemRecord(next);
        return next;
      },
      { expectedRevision }
    ).record;
  });
}

function readBacklog(repoRoot) {
  const raw = readJsonFile(backlogFile(repoRoot));
  if (!raw) return null;
  if (raw.schema_version !== BACKLOG_SCHEMA_VERSION) {
    throw new Error(`Unsupported backlog schema_version: ${raw.schema_version}`);
  }
  assertTrustedShape(raw, 'backlog');
  return raw;
}

function writeBacklog(repoRoot, record) {
  assertTrustedShape(record, 'backlog');
  writeJsonAtomic(backlogFile(repoRoot), record);
}

function readApproval(repoRoot, approvalId) {
  assertValidId(approvalId, 'approval_id');
  const raw = readJsonFile(approvalFile(repoRoot, approvalId));
  if (!raw) return null;
  if (raw.schema_version !== APPROVAL_SCHEMA_VERSION) {
    throw new Error(`Unsupported approval schema_version: ${raw.schema_version}`);
  }
  assertTrustedShape(raw, 'approval');
  return raw;
}

function writeApproval(repoRoot, record) {
  assertTrustedShape(record, 'approval');
  writeJsonAtomic(approvalFile(repoRoot, record.approval_id), record);
}

function stateStorePresent(repoRoot) {
  return fs.existsSync(projectFile(repoRoot));
}

module.exports = {
  WORK_ITEM_TYPES,
  STATUSES,
  normalizeProjectRecord,
  normalizeWorkItemRecord,
  readProject,
  writeProject,
  readWorkItem,
  writeWorkItem,
  updateWorkItem,
  listWorkItemIds,
  readAllWorkItems,
  readBacklog,
  writeBacklog,
  readApproval,
  writeApproval,
  stateStorePresent,
};