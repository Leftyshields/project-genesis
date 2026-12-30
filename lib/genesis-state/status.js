'use strict';

const { readProject, readAllWorkItems, readBacklog } = require('./store.js');
const { selectNextEligibleStory } = require('./backlog.js');
const { readActivePointer } = require('./active.js');
const { activeStoreKind } = require('./migration.js');

/**
 * @param {string} repoRoot
 */
function buildProjectStatus(repoRoot) {
  const storeKind = activeStoreKind(repoRoot);
  const project = readProject(repoRoot);
  const workItems = readAllWorkItems(repoRoot);
  const backlog = readBacklog(repoRoot);
  const active = readActivePointer(repoRoot);
  const nextStory = backlog ? selectNextEligibleStory(repoRoot) : { next: null, reason: 'No backlog' };

  return {
    store: storeKind,
    project,
    active_work_item_id: active?.active_work_item_id || null,
    work_items: workItems,
    backlog,
    next_eligible_story: nextStory.next,
    next_eligible_reason: nextStory.reason,
  };
}

module.exports = {
  buildProjectStatus,
};