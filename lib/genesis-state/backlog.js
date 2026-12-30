'use strict';

const { assertValidId } = require('./ids.js');
const { readBacklog, readWorkItem, readAllWorkItems } = require('./store.js');
const { BACKLOG_SCHEMA_VERSION } = require('./paths.js');

/**
 * @param {object[]} items
 * @param {object} backlog
 */
function buildEligibleStoryList(items, backlog) {
  const byId = new Map(items.map((wi) => [wi.work_item_id, wi]));
  const eligible = [];

  for (const entry of backlog.stories || []) {
    const wi = byId.get(entry.work_item_id);
    if (!wi || wi.work_item_type !== 'story') continue;
    if (wi.status === 'completed' || wi.status === 'blocked') continue;
    if (wi.workflow_position !== 'none' && wi.status === 'active') continue;

    const deps = wi.depends_on || [];
    let depsOk = true;
    for (const depId of deps) {
      const dep = byId.get(depId);
      if (!dep || dep.status !== 'completed') {
        depsOk = false;
        break;
      }
    }
    if (!depsOk) continue;

    eligible.push({
      work_item_id: wi.work_item_id,
      priority: entry.priority ?? 100,
      epic_id: wi.epic_id,
    });
  }

  eligible.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority - b.priority;
    return a.work_item_id.localeCompare(b.work_item_id);
  });

  return eligible;
}

/**
 * Stories ready for human approval to start (does not start anything).
 * @param {string} repoRoot
 */
function listEligibleStories(repoRoot) {
  const backlog = readBacklog(repoRoot);
  if (!backlog) return { eligible: [], message: 'No backlog defined' };
  const items = readAllWorkItems(repoRoot);
  const eligible = buildEligibleStoryList(items, backlog);
  return {
    eligible,
    message: eligible.length ? null : 'No eligible stories',
  };
}

/**
 * @param {string} repoRoot
 */
function selectNextEligibleStory(repoRoot) {
  const { eligible, message } = listEligibleStories(repoRoot);
  if (!eligible.length) {
    return { next: null, reason: message || 'No eligible stories' };
  }
  return { next: eligible[0], reason: null };
}

/**
 * Detect cyclic dependencies among work items (DFS).
 * @param {object[]} items
 */
function detectDependencyCycle(items) {
  const byId = new Map(items.map((wi) => [wi.work_item_id, wi]));
  const visiting = new Set();
  const visited = new Set();

  /** @param {string} id */
  function visit(id) {
    if (visited.has(id)) return null;
    if (visiting.has(id)) return id;
    visiting.add(id);
    const wi = byId.get(id);
    if (wi) {
      for (const dep of wi.depends_on || []) {
        if (!byId.has(dep)) {
          const err = new Error(`Missing dependency work_item_id: ${dep}`);
          err.code = 'MISSING_DEPENDENCY';
          throw err;
        }
        const cycleAt = visit(dep);
        if (cycleAt) return cycleAt;
      }
    }
    visiting.delete(id);
    visited.add(id);
    return null;
  }

  for (const wi of items) {
    const cycleAt = visit(wi.work_item_id);
    if (cycleAt) {
      const err = new Error(`Cyclic dependency involving ${cycleAt}`);
      err.code = 'CYCLIC_DEPENDENCY';
      throw err;
    }
  }
  return null;
}

/**
 * @param {string} repoRoot
 * @param {object} entry
 */
function assertBacklogEntryValid(repoRoot, entry) {
  assertValidId(entry.work_item_id, 'work_item_id');
  const wi = readWorkItem(repoRoot, entry.work_item_id);
  if (!wi) {
    throw new Error(`Backlog references unknown work_item_id: ${entry.work_item_id}`);
  }
}

/**
 * @param {string} repoRoot
 * @param {{ stories: object[] }} backlogInput
 */
function saveBacklog(repoRoot, backlogInput) {
  for (const entry of backlogInput.stories || []) {
    assertBacklogEntryValid(repoRoot, entry);
  }
  detectDependencyCycle(readAllWorkItems(repoRoot));
  const { writeBacklog } = require('./store.js');
  writeBacklog(repoRoot, {
    schema_version: BACKLOG_SCHEMA_VERSION,
    revision: 1,
    stories: backlogInput.stories || [],
  });
}

module.exports = {
  buildEligibleStoryList,
  listEligibleStories,
  selectNextEligibleStory,
  detectDependencyCycle,
  saveBacklog,
};