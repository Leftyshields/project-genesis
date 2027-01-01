'use strict';

const crypto = require('crypto');
const path = require('path');
const gfs = require('./genesis-fs.js');
const genesis = require('./genesis-state.js');

const DEFINITION_DIR = '.genesis/project/definition';
const PLANNING_DIR = '.genesis/project/planning';
const EPICS_REL = `${PLANNING_DIR}/epics.json`;
const PHASES_REL = `${PLANNING_DIR}/phases.json`;
const REQUIREMENT_OPS_REL = '.genesis/project/requirement_ops.json';

const PLANNING_SCHEMA_VERSION = '1.0.0';
const DEFINITION_ARTIFACTS = ['vision', 'requirements', 'architecture', 'roadmap'];

function definitionRel(artifact) {
  if (!DEFINITION_ARTIFACTS.includes(artifact)) {
    throw new Error(`Unknown definition artifact: ${artifact}. Use vision, requirements, architecture or roadmap.`);
  }
  return `${DEFINITION_DIR}/${artifact}.md`;
}

function assertProjectConfinedRel(repoRoot, rel) {
  const normalized = rel.replace(/\\/g, '/');
  if (!normalized.startsWith(`${genesis.GENESIS_PROJECT_DIR}/`)) {
    throw new Error('Path must stay under .genesis/project/');
  }
  if (normalized.includes('..')) throw new Error('Invalid path segment');
  genesis.resolveConfinedPath(repoRoot, normalized);
}

function readTextConfined(repoRoot, rel) {
  if (!gfs.existsSync(repoRoot, rel)) return null;
  genesis.resolveConfinedPath(repoRoot, rel.replace(/\\/g, '/'));
  return gfs.readFileSync(repoRoot, rel, 'utf-8');
}

function writeTextConfined(repoRoot, rel, text) {
  genesis.resolveConfinedPath(repoRoot, rel.replace(/\\/g, '/'), { allowCreate: true });
  gfs.mkdirSync(repoRoot, path.dirname(rel), { recursive: true });
  genesis.assertNoSecretsInText(text);
  const tmp = `${rel}.tmp-${crypto.randomBytes(8).toString('hex')}`;
  gfs.writeFileSync(repoRoot, tmp, text, { encoding: 'utf-8', flag: 'wx' });
  gfs.renameSync(repoRoot, tmp, rel);
}

function assertProjectMutationGuards(repoRoot) {
  if (!genesis.readProject(repoRoot)) {
    throw new Error('No Genesis project yet. Run init-project first.');
  }
  const mig = genesis.readMigrationState(repoRoot);
  if (mig && (mig.status === 'in_progress' || mig.status === 'failed')) {
    throw new Error(
      'Governed writes blocked while migration is unfinished; run migrate again or migrate rollback'
    );
  }
  genesis.assertNoBlockingUnmigratedLegacyRun(repoRoot);
}

const BACKLOG_STORY_FIELDS = new Set(['work_item_id', 'priority', 'acceptance_criteria']);

function normalizeBacklogStoryRow(row) {
  for (const key of Object.keys(row)) {
    if (!BACKLOG_STORY_FIELDS.has(key)) {
      throw new Error(
        `Unknown backlog story field: ${key}. Use work_item_id, priority, and acceptance_criteria only.`
      );
    }
  }
  genesis.assertValidId(row.work_item_id, 'work_item_id');
  const priority = row.priority ?? 100;
  if (typeof priority !== 'number' || !Number.isFinite(priority)) {
    throw new Error('Backlog story priority must be a number.');
  }
  const acceptance_criteria = row.acceptance_criteria ?? [];
  if (!Array.isArray(acceptance_criteria)) {
    throw new Error('acceptance_criteria must be an array of strings.');
  }
  for (const item of acceptance_criteria) {
    if (typeof item !== 'string') {
      throw new Error('acceptance_criteria must be an array of strings.');
    }
  }
  return {
    work_item_id: row.work_item_id,
    priority,
    acceptance_criteria: [...acceptance_criteria],
  };
}

function assertNoDuplicateIncomingBacklogRows(stories) {
  const seen = new Set();
  for (const row of stories || []) {
    if (seen.has(row.work_item_id)) {
      throw new Error(
        `Duplicate story ${row.work_item_id} in the same backlog update. List each story once.`
      );
    }
    seen.add(row.work_item_id);
  }
}

function assertStoryIncomingFieldsSafe(story, label) {
  if (story.capture_issue_id != null) {
    genesis.assertNoSecretsInText(String(story.capture_issue_id), `${label} capture_issue_id`);
  }
  const criteria = story.acceptance_criteria;
  if (criteria) {
    if (!Array.isArray(criteria)) {
      throw new Error(`${label} acceptance_criteria must be an array. Fix the spec and try again.`);
    }
    for (const entry of criteria) {
      genesis.assertNoSecretsInText(String(entry), `${label} acceptance_criteria`);
    }
  }
}

function assertPlanningIncomingStoriesSafe(stories, backlogStories) {
  for (const story of stories || []) {
    assertStoryIncomingFieldsSafe(story, `Story ${story.work_item_id}`);
  }
  for (const row of backlogStories || []) {
    assertStoryIncomingFieldsSafe(row, `Backlog story ${row.work_item_id}`);
  }
}

function completedBacklogTruth(wi, priorStories) {
  if (wi.completed_backlog_snapshot) {
    return normalizeBacklogStoryRow(wi.completed_backlog_snapshot);
  }
  const priorRow = (priorStories || []).find((s) => s.work_item_id === wi.work_item_id);
  if (priorRow) return normalizeBacklogStoryRow(priorRow);
  return null;
}

function assertNoDuplicateStoryIdsAcrossPlanningSpec(stories, backlogStories) {
  const seen = new Set();
  for (const row of [...(stories || []), ...(backlogStories || [])]) {
    const id = row.work_item_id;
    if (!id) continue;
    if (seen.has(id)) {
      throw new Error(
        `Duplicate story ${id} in the same planning apply. List each story once across stories and backlog_stories.`
      );
    }
    seen.add(id);
  }
}

function assertBacklogHonorsCompletedStories(repoRoot, priorStories, newStories) {
  assertNoDuplicateIncomingBacklogRows(newStories);
  const byIdNew = new Map((newStories || []).map((s) => [s.work_item_id, s]));
  const priorIds = new Set((priorStories || []).map((s) => s.work_item_id));
  for (const entry of priorStories || []) {
    const wi = genesis.readWorkItem(repoRoot, entry.work_item_id);
    if (wi?.status !== 'completed') continue;
    const next = byIdNew.get(entry.work_item_id);
    if (!next) {
      throw new Error(
        `Story ${entry.work_item_id} is complete and can't be removed from the backlog. Keep its row and add new stories instead.`
      );
    }
    const normPrior = normalizeBacklogStoryRow(entry);
    const normNext = normalizeBacklogStoryRow(next);
    if (JSON.stringify(normPrior) !== JSON.stringify(normNext)) {
      throw new Error(`Story ${entry.work_item_id} is complete and can't be changed. Add a new story instead.`);
    }
  }
  for (const row of newStories || []) {
    const wi = genesis.readWorkItem(repoRoot, row.work_item_id);
    if (wi?.status !== 'completed') continue;
    if (priorIds.has(row.work_item_id)) continue;
    const truth = completedBacklogTruth(wi, priorStories);
    if (!truth) {
      throw new Error(
        `Story ${row.work_item_id} is complete and is not on the backlog, so it can't be added again. Add a new story instead.`
      );
    }
    const normNext = normalizeBacklogStoryRow(row);
    if (JSON.stringify(normNext) !== JSON.stringify(truth)) {
      throw new Error(
        `Story ${row.work_item_id} is complete and can't be added back with different criteria. Add a new story instead.`
      );
    }
  }
}

function hashBacklogStories(stories) {
  const normalized = (stories || []).map((s) => normalizeBacklogStoryRow(s));
  normalized.sort((a, b) => a.work_item_id.localeCompare(b.work_item_id));
  return crypto.createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
}

function storyBacklogLocked(repoRoot, workItemId) {
  if (genesis.readWorkItem(repoRoot, workItemId)?.status === 'completed') return true;
  return genesis.storyDevelopmentHasStarted(repoRoot, workItemId);
}

function discoverGenesisEntry(repoRoot) {
  if (!genesis.stateStorePresent(repoRoot)) {
    return {
      entry: 'enter_genesis_mode',
      situation: 'new_project',
      message: 'No Genesis project yet. Run init-project, then add the vision, requirements, architecture and roadmap with definition set.',
      suggested_commands: ['node scripts/genesis-state.js init-project --project-id <id>'],
    };
  }

  const status = genesis.buildProjectStatus(repoRoot);
  const active = status.active_work_item;
  const backlogApproval = getBacklogApprovalStatus(repoRoot);
  const definition = summarizeDefinition(repoRoot);

  if (active && (active.status === 'active' || active.status === 'blocked')) {
    return {
      entry: 'enter_genesis_mode',
      situation: 'resume_story',
      message: `Resume story ${active.work_item_id} at ${active.workflow_position}.`,
      status,
      definition,
      backlog_approval: backlogApproval,
      suggested_commands: [
        'node scripts/genesis-state.js status',
        `node scripts/genesis-state.js start-story ${active.work_item_id}`,
        `node scripts/genesis-state.js artifact-path ${active.workflow_next_step || active.workflow_position}`,
      ],
    };
  }

  if (status.backlog && backlogApproval.approved && backlogStoriesAllCompleted(repoRoot, status.backlog)) {
    return {
      entry: 'enter_genesis_mode',
      situation: 'backlog_complete',
      message:
        'Every backlog story is complete. Run requirement add to plan what comes next.',
      status,
      definition,
      backlog_approval: backlogApproval,
      suggested_commands: [
        'node scripts/genesis-state.js requirement add --text "<what to build next>"',
      ],
    };
  }

  if (status.backlog && backlogApproval.approved) {
    return {
      entry: 'enter_genesis_mode',
      situation: 'backlog_ready',
      message: 'Backlog is approved. Run eligible to pick the next story.',
      status,
      definition,
      backlog_approval: backlogApproval,
      suggested_commands: [
        'node scripts/genesis-state.js eligible',
        'node scripts/genesis-state.js approve-start <work_item_id> --confirm human',
        'node scripts/genesis-state.js start-story <work_item_id>',
      ],
    };
  }

  if (status.backlog) {
    return {
      entry: 'enter_genesis_mode',
      situation: 'backlog_needs_approval',
      message: 'The backlog is not approved at its current revision. Run backlog approve --confirm human.',
      status,
      definition,
      backlog_approval: backlogApproval,
      suggested_commands: ['node scripts/genesis-state.js backlog approve --confirm human'],
    };
  }

  return {
    entry: 'enter_genesis_mode',
    situation: 'project_definition',
    message: 'Continue Project Definition: vision, requirements, architecture, roadmap, then backlog.',
    status,
    definition,
    backlog_approval: backlogApproval,
    suggested_commands: [
      'node scripts/genesis-state.js definition set --artifact vision --file <path>',
      'node scripts/genesis-state.js planning apply --file <spec.json>',
      'node scripts/genesis-state.js backlog approve --confirm human',
    ],
  };
}

function backlogStoriesAllCompleted(repoRoot, backlog) {
  if (!backlog || !(backlog.stories || []).length) return false;
  const byId = new Map(genesis.readAllWorkItems(repoRoot).map((wi) => [wi.work_item_id, wi]));
  for (const entry of backlog.stories) {
    const wi = byId.get(entry.work_item_id);
    if (!wi || wi.status !== 'completed' || wi.delivery_outcome !== 'succeeded') return false;
  }
  return true;
}

function summarizeDefinition(repoRoot) {
  const out = {};
  for (const name of DEFINITION_ARTIFACTS) {
    const rel = definitionRel(name);
    const text = readTextConfined(repoRoot, rel);
    out[name] = {
      present: !!(text && text.trim().length),
      path: rel,
    };
  }
  return out;
}

function assertHumanApprover(options, label) {
  const kind = options.approver_kind || options.confirm;
  if (kind !== 'human') {
    throw new Error(`Run it with --confirm human to record ${label}.`);
  }
}

function listBacklogApprovals(repoRoot) {
  const dir = path.join(genesis.projectRoot(repoRoot), 'approvals');
  if (!gfs.existsSync(repoRoot, gfs.resolveRepoRel(repoRoot, dir))) return [];
  const out = [];
  for (const file of gfs
    .readdirSync(repoRoot, gfs.resolveRepoRel(repoRoot, dir))
    .filter((f) => f.endsWith('.json'))) {
    const approvalId = file.replace(/\.json$/, '');
    let raw;
    try {
      raw = genesis.readApproval(repoRoot, approvalId);
    } catch {
      continue;
    }
    if (!raw || raw.approval_type !== 'backlog') continue;
    out.push(raw);
  }
  return out;
}

function getLatestBacklogApproval(repoRoot) {
  let latest = null;
  for (const raw of listBacklogApprovals(repoRoot)) {
    if (!latest || String(raw.recorded_at) > String(latest.recorded_at)) latest = raw;
  }
  return latest;
}

/** Backlogs saved before lineage existed count as lineage 0. */
function backlogLineageOf(backlog) {
  return backlog.backlog_lineage ?? 0;
}

function getBacklogApprovalStatus(repoRoot) {
  const backlog = genesis.readBacklog(repoRoot);
  if (!backlog) {
    return { approved: false, reason: 'no_backlog' };
  }
  const appr = getLatestBacklogApproval(repoRoot);
  if (!appr) {
    return { approved: false, reason: 'missing_approval', backlog_revision: backlog.revision };
  }
  if (appr.approver_kind !== 'human') {
    return { approved: false, reason: 'invalid_approver', backlog_revision: backlog.revision };
  }
  if (appr.backlog_revision_at_approval !== backlog.revision) {
    return {
      approved: false,
      reason: 'stale_approval',
      backlog_revision: backlog.revision,
      approved_revision: appr.backlog_revision_at_approval,
    };
  }
  if (!appr.backlog_content_hash || appr.backlog_lineage_at_approval == null) {
    return {
      approved: false,
      reason: 'legacy_approval',
      backlog_revision: backlog.revision,
    };
  }
  if (appr.backlog_lineage_at_approval !== backlogLineageOf(backlog)) {
    return {
      approved: false,
      reason: 'stale_approval',
      backlog_revision: backlog.revision,
    };
  }
  const contentHash = hashBacklogStories(backlog.stories);
  if (appr.backlog_content_hash !== contentHash) {
    return {
      approved: false,
      reason: 'content_mismatch',
      backlog_revision: backlog.revision,
    };
  }
  return {
    approved: true,
    backlog_revision: backlog.revision,
    approval_id: appr.approval_id,
  };
}

function assertBacklogApprovedForEligibility(repoRoot) {
  const status = getBacklogApprovalStatus(repoRoot);
  if (!status.approved) {
    if (status.reason === 'stale_approval' || status.reason === 'content_mismatch') {
      throw new Error(
        'The backlog changed since it was approved. Run backlog approve --confirm human before stories become eligible.'
      );
    }
    if (status.reason === 'legacy_approval') {
      throw new Error(
        'This backlog approval record is too old to trust. Run backlog approve --confirm human.'
      );
    }
    throw new Error("The backlog needs the creator's approval. Run backlog approve --confirm human.");
  }
}

function recordBacklogApproval(repoRoot, options = {}) {
  return genesis.recordBacklogApproval(repoRoot, options);
}

function setDefinitionArtifact(repoRoot, spec) {
  return genesis.withGenesisStoreLock(repoRoot, () => {
    assertProjectMutationGuards(repoRoot);
    const rel = definitionRel(spec.artifact);
    let body;
    if (spec.file) {
      const fileRel = spec.file.replace(/\\/g, '/');
      genesis.resolveConfinedPath(repoRoot, fileRel);
      body = gfs.readFileSync(repoRoot, fileRel, 'utf-8');
    } else if (spec.text != null) {
      body = String(spec.text);
    } else {
      throw new Error('definition set needs --file <path> or --text "<content>".');
    }
    if (!body.trim()) {
      throw new Error('Definition artifact cannot be empty. Add content and run definition set again.');
    }
    if (spec.artifact === 'requirements' && /<!--\s*genesis-requirement-op:/i.test(body)) {
      throw new Error(
        "Requirements text can't contain the reserved genesis-requirement-op marker. Rephrase the requirement and run definition set again."
      );
    }
    genesis.assertNoSecretsInText(body, `definition ${spec.artifact}`);
    const definitionHooks = require('./genesis-crash-test-injection.js').definitionSet;
    if (spec.artifact === 'requirements') {
      genesis.bumpBacklogRevisionAfterRequirementsChange(repoRoot);
      if (definitionHooks?.failAfterBacklogBump) {
        throw new Error('definition set test hook fail_after_backlog_bump');
      }
    }
    writeTextConfined(repoRoot, rel, body.endsWith('\n') ? body : `${body}\n`);
    if (spec.artifact === 'requirements' && definitionHooks?.failAfterRequirementsWrite) {
      throw new Error('definition set test hook fail_after_requirements_write');
    }

    const project = genesis.readProject(repoRoot);
    const nextPosition =
      project.planning_position === 'greenfield' ? 'product_definition_underway' : project.planning_position;
    genesis.writeProject(repoRoot, {
      ...project,
      planning_position: nextPosition,
      revision: project.revision + 1,
    });
    return { artifact: spec.artifact, path: rel };
  });
}

function readPlanningEpics(repoRoot) {
  const raw = genesis.readJsonFile(repoRoot, EPICS_REL);
  if (!raw) return null;
  if (raw.schema_version !== PLANNING_SCHEMA_VERSION) {
    throw new Error(`Unsupported epics schema_version: ${raw.schema_version}`);
  }
  genesis.assertTrustedShape(raw, 'epics');
  return raw;
}

function readPlanningPhases(repoRoot) {
  const raw = genesis.readJsonFile(repoRoot, PHASES_REL);
  if (!raw) return null;
  if (raw.schema_version !== PLANNING_SCHEMA_VERSION) {
    throw new Error(`Unsupported phases schema_version: ${raw.schema_version}`);
  }
  genesis.assertTrustedShape(raw, 'phases');
  return raw;
}

function epicIdsFromSpec(spec, repoRoot) {
  const ids = new Set();
  if (spec.epics) {
    for (const e of spec.epics) ids.add(e.epic_id);
  }
  const existing = readPlanningEpics(repoRoot);
  if (existing?.epics) {
    for (const e of existing.epics) ids.add(e.epic_id);
  }
  return ids;
}

function phaseIdsFromSpec(spec, repoRoot) {
  const ids = new Set();
  if (spec.phases) {
    for (const p of spec.phases) ids.add(p.phase_id);
  }
  const existing = readPlanningPhases(repoRoot);
  if (existing?.phases) {
    for (const p of existing.phases) ids.add(p.phase_id);
  }
  return ids;
}

function mergeBacklogEntries(priorStories, incomingStories, mode, repoRoot) {
  assertNoDuplicateIncomingBacklogRows(incomingStories);
  const prior = priorStories || [];
  const byId = new Map(prior.map((s) => [s.work_item_id, { ...s }]));
  const incomingIds = new Set((incomingStories || []).map((s) => s.work_item_id));

  for (const row of incomingStories || []) {
    genesis.assertValidId(row.work_item_id, 'work_item_id');
    const before = byId.get(row.work_item_id);
    const wi = genesis.readWorkItem(repoRoot, row.work_item_id);
    if (wi?.status === 'completed') {
      const truth = completedBacklogTruth(wi, prior);
      if (!truth) {
        throw new Error(
          `Story ${row.work_item_id} is complete and is not on the backlog, so it can't be added again. Add a new story instead.`
        );
      }
      const normMerged = normalizeBacklogStoryRow({ acceptance_criteria: [], ...before, ...row });
      if (JSON.stringify(normMerged) !== JSON.stringify(truth)) {
        throw new Error(`Story ${row.work_item_id} is complete and can't be changed. Add a new story instead.`);
      }
      byId.set(row.work_item_id, truth);
      continue;
    }
    byId.set(row.work_item_id, { acceptance_criteria: [], ...before, ...row });
  }

  if (mode === 'replace') {
    for (const entry of prior) {
      if (incomingIds.has(entry.work_item_id)) continue;
      if (storyBacklogLocked(repoRoot, entry.work_item_id)) {
        byId.set(entry.work_item_id, entry);
        continue;
      }
      byId.delete(entry.work_item_id);
    }
  }

  const merged = [...byId.values()];
  merged.sort((a, b) => {
    const pa = a.priority ?? 100;
    const pb = b.priority ?? 100;
    if (pa !== pb) return pa - pb;
    return a.work_item_id.localeCompare(b.work_item_id);
  });
  return merged;
}

function backlogRowsFromSpec(spec, repoRoot) {
  const mode = spec.backlog_mode === 'replace' ? 'replace' : 'merge';
  const prior = genesis.readBacklog(repoRoot);
  if (spec.backlog_stories) {
    return mergeBacklogEntries(prior?.stories, spec.backlog_stories, mode, repoRoot);
  }
  if (!(spec.stories || []).length) return null;

  const incoming = spec.stories.map((s, idx) => ({
    work_item_id: s.work_item_id,
    priority: s.priority ?? idx + 1,
    ...(s.acceptance_criteria !== undefined ? { acceptance_criteria: s.acceptance_criteria } : {}),
  }));
  return mergeBacklogEntries(prior?.stories, incoming, mode, repoRoot);
}

function projectedWorkItemsForValidation(repoRoot, patches) {
  const projected = new Map(genesis.readAllWorkItems(repoRoot).map((wi) => [wi.work_item_id, { ...wi }]));
  for (const patch of patches || []) {
    if (patch.create) {
      projected.set(patch.payload.work_item_id, {
        status: 'draft',
        workflow_position: 'none',
        ...patch.payload,
      });
    } else {
      const existing = projected.get(patch.work_item_id) || genesis.readWorkItem(repoRoot, patch.work_item_id);
      projected.set(patch.work_item_id, { ...existing, ...patch.payload });
    }
  }
  return [...projected.values()];
}

function assertCaptureIssueIdsUnique(workItems) {
  const seen = new Map();
  for (const wi of workItems) {
    const cid = wi.capture_issue_id;
    if (!cid) continue;
    const key = String(cid).toLowerCase();
    if (seen.has(key)) {
      throw new Error(
        `Stories ${seen.get(key)} and ${wi.work_item_id} share capture issue id ${cid}. Use one story per capture issue.`
      );
    }
    seen.set(key, wi.work_item_id);
  }
}

function assertBacklogEntriesInProject(repoRoot, backlogStories, patches) {
  const projected = projectedWorkItemsForValidation(repoRoot, patches);
  const byId = new Map(projected.map((wi) => [wi.work_item_id, wi]));
  for (const entry of backlogStories) {
    if (!byId.has(entry.work_item_id)) {
      throw new Error(`Backlog references unknown work_item_id: ${entry.work_item_id}. Create the work item first.`);
    }
  }
}

function plannedWorkItemPatchesFromStories(repoRoot, stories, spec = {}) {
  const patches = [];
  const projected = new Map(genesis.readAllWorkItems(repoRoot).map((wi) => [wi.work_item_id, { ...wi }]));
  const epicIds = epicIdsFromSpec(spec, repoRoot);
  const phaseIds = phaseIdsFromSpec(spec, repoRoot);

  for (const story of stories) {
    genesis.assertValidId(story.work_item_id, 'work_item_id');
    if (story.epic_id && !epicIds.has(story.epic_id)) {
      throw new Error(`Unknown epic_id: ${story.epic_id}. Add it to epics first.`);
    }
    if (story.phase_id && !phaseIds.has(story.phase_id)) {
      throw new Error(`Unknown phase_id: ${story.phase_id}. Add it to phases first.`);
    }

    const exists = projected.get(story.work_item_id) || genesis.readWorkItem(repoRoot, story.work_item_id);
    if (exists?.status === 'completed') {
      if (
        story.epic_id !== undefined ||
        story.phase_id !== undefined ||
        story.depends_on !== undefined ||
        story.capture_issue_id !== undefined
      ) {
        throw new Error(`Story ${story.work_item_id} is complete and can't be changed. Add a new story instead.`);
      }
      continue;
    }

    const dependsOn =
      story.depends_on !== undefined ? [...story.depends_on] : exists?.depends_on || [];

    const nextDoc = {
      work_item_id: story.work_item_id,
      work_item_type: 'story',
      epic_id: story.epic_id !== undefined ? story.epic_id : exists?.epic_id ?? null,
      phase_id: story.phase_id !== undefined ? story.phase_id : exists?.phase_id ?? null,
      capture_issue_id:
        story.capture_issue_id !== undefined ? story.capture_issue_id : exists?.capture_issue_id ?? null,
      depends_on: dependsOn,
      acceptance_criteria: story.acceptance_criteria || exists?.acceptance_criteria || [],
    };

    projected.set(story.work_item_id, {
      ...(exists || { status: 'draft', workflow_position: 'none' }),
      ...nextDoc,
    });

    patches.push({ work_item_id: story.work_item_id, create: !exists, payload: nextDoc });
  }

  const projectedItems = [...projected.values()];
  assertCaptureIssueIdsUnique(projectedItems);
  genesis.detectDependencyCycle(projectedItems);
  return patches;
}

function planPlanningApply(repoRoot, spec) {
  assertProjectMutationGuards(repoRoot);

  let epicsDoc = null;
  if (spec.epics) {
    epicsDoc = {
      schema_version: PLANNING_SCHEMA_VERSION,
      revision: (readPlanningEpics(repoRoot)?.revision || 0) + 1,
      epics: spec.epics,
    };
    for (const epic of epicsDoc.epics) genesis.assertValidId(epic.epic_id, 'epic_id');
    genesis.assertTrustedShape(epicsDoc, 'epics');
  }

  let phasesDoc = null;
  if (spec.phases) {
    const epicIds = epicIdsFromSpec(spec, repoRoot);
    phasesDoc = {
      schema_version: PLANNING_SCHEMA_VERSION,
      revision: (readPlanningPhases(repoRoot)?.revision || 0) + 1,
      phases: spec.phases,
    };
    for (const phase of phasesDoc.phases) {
      genesis.assertValidId(phase.phase_id, 'phase_id');
      if (phase.epic_id && !epicIds.has(phase.epic_id)) {
        throw new Error(`A phase points to an unknown epic_id: ${phase.epic_id}. Add it to epics first.`);
      }
    }
    genesis.assertTrustedShape(phasesDoc, 'phases');
  }

  const stories = spec.stories || [];
  assertNoDuplicateStoryIdsAcrossPlanningSpec(stories, spec.backlog_stories);
  assertPlanningIncomingStoriesSafe(stories, spec.backlog_stories);
  const storySpecFields = new Set([
    'work_item_id',
    'epic_id',
    'phase_id',
    'depends_on',
    'capture_issue_id',
    'priority',
    'acceptance_criteria',
  ]);
  for (const story of stories) {
    for (const key of Object.keys(story)) {
      if (!storySpecFields.has(key)) {
        throw new Error(
          `Unknown story field: ${key}. Use work_item_id, epic_id, phase_id, depends_on, capture_issue_id, priority, and acceptance_criteria only.`
        );
      }
    }
  }
  if (spec.epics) {
    const epicIds = epicIdsFromSpec(spec, repoRoot);
    for (const story of stories) {
      if (story.epic_id && !epicIds.has(story.epic_id)) {
        throw new Error(`Unknown epic_id: ${story.epic_id}. Add it to epics first.`);
      }
    }
  }
  if (spec.phases || stories.some((s) => s.phase_id)) {
    const phaseIds = phaseIdsFromSpec(spec, repoRoot);
    for (const story of stories) {
      if (story.phase_id && !phaseIds.has(story.phase_id)) {
        throw new Error(`Unknown phase_id: ${story.phase_id}. Add it to phases first.`);
      }
    }
  }

  const workItemPatches = plannedWorkItemPatchesFromStories(repoRoot, stories, spec);
  let backlogStories = backlogRowsFromSpec(spec, repoRoot);
  if (backlogStories) {
    backlogStories = backlogStories.map((row) => normalizeBacklogStoryRow(row));
    const priorBacklog = genesis.readBacklog(repoRoot);
    assertBacklogHonorsCompletedStories(repoRoot, priorBacklog?.stories, backlogStories);
    assertBacklogEntriesInProject(repoRoot, backlogStories, workItemPatches);
    genesis.detectDependencyCycle(projectedWorkItemsForValidation(repoRoot, workItemPatches));
  }

  const project = genesis.readProject(repoRoot);
  const projectPatch = {
    planning_position:
      backlogStories || stories.length ? 'backlog_established' : project.planning_position,
    revision: project.revision + 1,
  };

  return { epicsDoc, phasesDoc, workItemPatches, backlogStories, projectPatch };
}

function commitPlanningPlan(repoRoot, plan) {
  if (plan.epicsDoc) {
    gfs.mkdirSync(repoRoot, PLANNING_DIR, { recursive: true });
    genesis.writeJsonAtomic(
      repoRoot,
      path.join(genesis.projectRoot(repoRoot), 'planning', 'epics.json'),
      plan.epicsDoc
    );
  }
  if (plan.phasesDoc) {
    gfs.mkdirSync(repoRoot, PLANNING_DIR, { recursive: true });
    genesis.writeJsonAtomic(
      repoRoot,
      path.join(genesis.projectRoot(repoRoot), 'planning', 'phases.json'),
      plan.phasesDoc
    );
  }

  for (const patch of plan.workItemPatches) {
    if (patch.create) {
      genesis.createWorkItemInner(repoRoot, {
        work_item_id: patch.payload.work_item_id,
        work_item_type: 'story',
        epic_id: patch.payload.epic_id,
        phase_id: patch.payload.phase_id,
        capture_issue_id: patch.payload.capture_issue_id,
        depends_on: patch.payload.depends_on,
      });
    } else {
      genesis.updateWorkItemInner(repoRoot, patch.work_item_id, (doc) => ({
        ...doc,
        epic_id: patch.payload.epic_id ?? doc.epic_id,
        phase_id: patch.payload.phase_id ?? doc.phase_id,
        depends_on: patch.payload.depends_on,
        revision: doc.revision + 1,
      }));
    }
  }

  if (plan.projectPatch) {
    const project = genesis.readProject(repoRoot);
    genesis.writeProject(repoRoot, { ...project, ...plan.projectPatch });
  }

  if (plan.backlogStories) {
    genesis.writeBacklogStories(repoRoot, plan.backlogStories);
  }
}

function applyPlanningSpec(repoRoot, spec) {
  return genesis.withGenesisStoreLock(repoRoot, () => {
    const plan = planPlanningApply(repoRoot, spec);
    commitPlanningPlan(repoRoot, plan);
    return {
      epics: spec.epics ? readPlanningEpics(repoRoot) : null,
      phases: spec.phases ? readPlanningPhases(repoRoot) : null,
      backlog: genesis.readBacklog(repoRoot),
    };
  });
}

function assessExecutionModeCheckpoint(repoRoot, workItemId) {
  genesis.assertValidId(workItemId, 'work_item_id');
  const wi = genesis.readWorkItem(repoRoot, workItemId);
  if (!wi) throw new Error(`Unknown work_item_id: ${workItemId}`);
  if (wi.status === 'completed') {
    return { safe: false, reason: "This work item is complete, so its mode can't change." };
  }
  if (wi.halted) {
    return { safe: false, reason: `Work item is halted at ${wi.halt_step}; clear halt first` };
  }
  if (wi.workflow_position === 'execute_plan' && wi.status === 'active') {
    return { safe: false, reason: 'Cannot switch mode during execute_plan; finish or halt first' };
  }
  if (genesis.workItemShowsQaReservation(wi)) {
    const stale = genesis.qaWorkflowBlockMessage(repoRoot, workItemId);
    if (stale) {
      return { safe: false, reason: stale };
    }
    const qa = genesis.readEffectiveQaResults(repoRoot, workItemId);
    if (!qa || qa.qa_incomplete) {
      if (genesis.governedQaTestRunInProgress(repoRoot, workItemId)) {
        return {
          safe: false,
          reason: 'Cannot switch mode while a QA test run is in progress; wait for it to finish.',
        };
      }
      return { safe: false, reason: genesis.QA_INCOMPLETE_FRESH_RUN_MSG };
    }
  }
  return { safe: true, reason: null };
}

function assertExecutionModeChangeAllowed(repoRoot, workItemId, newMode) {
  if (!newMode) return;
  const wi = genesis.readWorkItem(repoRoot, workItemId);
  if (!wi) throw new Error(`Unknown work_item_id: ${workItemId}`);
  const current = wi.execution_mode || 'interactive';
  if (newMode === current) return;
  const checkpoint = assessExecutionModeCheckpoint(repoRoot, workItemId);
  if (!checkpoint.safe) {
    throw new Error(checkpoint.reason || "Mode change refused: the story isn't at a safe checkpoint (it's halted, in execute_plan, or running a QA test).");
  }
}

function switchWorkItemExecutionMode(repoRoot, workItemId, options) {
  return genesis.withGenesisStoreLock(repoRoot, () => {
    assertProjectMutationGuards(repoRoot);
    const mode = options.mode;
    if (!mode || !['interactive', 'autonomous'].includes(mode)) {
      throw new Error('--mode must be interactive or autonomous');
    }
    assertExecutionModeChangeAllowed(repoRoot, workItemId, mode);
    const updated = genesis.updateWorkItemInner(repoRoot, workItemId, (doc) => ({
      ...doc,
      execution_mode: mode,
      revision: doc.revision + 1,
    }));
    return {
      work_item_id: workItemId,
      execution_mode: updated.execution_mode,
      checkpoint: assessExecutionModeCheckpoint(repoRoot, workItemId),
    };
  });
}

function readRequirementOps(repoRoot) {
  return genesis.readJsonFile(repoRoot, REQUIREMENT_OPS_REL) || { completed: {} };
}

function writeRequirementOps(repoRoot, doc) {
  genesis.writeRequirementOpsRecord(repoRoot, doc);
}

const RESERVED_REQUIREMENT_MARKER_RE = /<!--\s*genesis-requirement-op:/i;

function assertRequirementTextSafe(text) {
  if (RESERVED_REQUIREMENT_MARKER_RE.test(String(text))) {
    throw new Error(
      "Requirement text can't contain the reserved genesis-requirement-op marker. Rephrase the requirement."
    );
  }
}

function requirementOpKey(options) {
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        text: String(options.text).trim(),
        stories: options.stories || [],
      })
    )
    .digest('hex');
}

function planRequirementAdd(repoRoot, options) {
  if (!options.text || !String(options.text).trim()) {
    throw new Error('requirement add needs --text with the requirement.');
  }
  const newStories = options.stories || [];
  const backlog = genesis.readBacklog(repoRoot);
  if (newStories.length && !backlog) {
    throw new Error(
      'Add a backlog before adding stories with requirement add. Run planning apply or backlog set first.'
    );
  }

  const workItemPatches = [];
  const projected = new Map(genesis.readAllWorkItems(repoRoot).map((wi) => [wi.work_item_id, { ...wi }]));
  const epicIds = epicIdsFromSpec({}, repoRoot);
  const phaseIds = phaseIdsFromSpec({}, repoRoot);

  for (const story of newStories) {
    assertStoryIncomingFieldsSafe(story, `Requirement story ${story.work_item_id}`);
    genesis.assertValidId(story.work_item_id, 'work_item_id');
    if (story.epic_id && !epicIds.has(story.epic_id)) {
      throw new Error(`Unknown epic_id: ${story.epic_id}. Add it to epics first.`);
    }
    if (story.phase_id && !phaseIds.has(story.phase_id)) {
      throw new Error(`Unknown phase_id: ${story.phase_id}. Add it to phases first.`);
    }
    const existing = projected.get(story.work_item_id) || genesis.readWorkItem(repoRoot, story.work_item_id);
    if (existing?.status === 'completed') {
      throw new Error(`Story ${story.work_item_id} is complete and can't be changed. Add a new story instead.`);
    }
    const dependsOn = story.depends_on || [];
    const payload = {
      work_item_id: story.work_item_id,
      work_item_type: 'story',
      epic_id: story.epic_id ?? null,
      phase_id: story.phase_id ?? null,
      capture_issue_id: story.capture_issue_id ?? null,
      depends_on: dependsOn,
    };
    if (!existing) {
      workItemPatches.push({ create: true, payload });
      projected.set(story.work_item_id, { status: 'draft', workflow_position: 'none', ...payload });
    } else {
      projected.set(story.work_item_id, { ...existing, ...payload });
    }
  }

  let mergedBacklogStories = null;
  if (backlog && newStories.length) {
    mergedBacklogStories = mergeBacklogEntries(
      backlog.stories,
      newStories.map((s, idx) => {
        const existing = projected.get(s.work_item_id) || genesis.readWorkItem(repoRoot, s.work_item_id);
        const priorRow = (backlog.stories || []).find((r) => r.work_item_id === s.work_item_id);
        let acceptance_criteria;
        if (s.acceptance_criteria !== undefined) acceptance_criteria = s.acceptance_criteria;
        else if (priorRow?.acceptance_criteria?.length) acceptance_criteria = priorRow.acceptance_criteria;
        else if (existing?.acceptance_criteria?.length) acceptance_criteria = existing.acceptance_criteria;
        else acceptance_criteria = [];
        return {
          work_item_id: s.work_item_id,
          priority: s.priority ?? (backlog.stories?.length || 0) + idx + 1,
          acceptance_criteria,
        };
      }),
      'merge',
      repoRoot
    ).map((row) => normalizeBacklogStoryRow(row));
    assertBacklogEntriesInProject(repoRoot, mergedBacklogStories, workItemPatches);
  }

  const projectedItems = [...projected.values()];
  assertCaptureIssueIdsUnique(projectedItems);
  genesis.detectDependencyCycle(projectedItems);

  return { workItemPatches, mergedBacklogStories, newStories };
}

function addRequirementAfterLaunch(repoRoot, options) {
  return genesis.withGenesisStoreLock(repoRoot, () => {
    assertProjectMutationGuards(repoRoot);

    const opKey = requirementOpKey(options);
    const ops = readRequirementOps(repoRoot);
    if (ops.completed && ops.completed[opKey]) {
      return ops.completed[opKey];
    }

    const trimmed = String(options.text).trim();
    assertRequirementTextSafe(trimmed);
    genesis.assertNoSecretsInText(trimmed, 'requirement add text');
    const plan = planRequirementAdd(repoRoot, options);
    const marker = `<!-- genesis-requirement-op:${opKey} -->`;
    const reqRel = definitionRel('requirements');
    const prior = readTextConfined(repoRoot, reqRel) || '# Requirements\n\n';

    if (plan.mergedBacklogStories) {
      const priorBacklog = genesis.readBacklog(repoRoot);
      assertBacklogHonorsCompletedStories(repoRoot, priorBacklog?.stories, plan.mergedBacklogStories);
    }

    genesis.bumpBacklogRevisionAfterRequirementsChange(repoRoot);
    const requirementHooks = require('./genesis-crash-test-injection.js').requirementAdd;
    if (requirementHooks?.failAfterBacklogBump) {
      throw new Error('requirement add test hook fail_after_backlog_bump');
    }

    ops.pending = ops.pending || {};
    if (!ops.pending[opKey]) {
      ops.pending[opKey] = { started_at: new Date().toISOString() };
      writeRequirementOps(repoRoot, ops);
    }

    for (const patch of plan.workItemPatches) {
      genesis.createWorkItemInner(repoRoot, patch.payload);
    }

    if (!prior.includes(marker)) {
      const stamp = new Date().toISOString();
      const entry = `\n## Added ${stamp}\n\n${marker}\n${trimmed}\n`;
      writeTextConfined(repoRoot, reqRel, prior + entry);
    }
    if (requirementHooks?.failAfterRequirementsWrite) {
      throw new Error('requirement add test hook fail_after_requirements_write');
    }

    let backlog = genesis.readBacklog(repoRoot);
    if (plan.mergedBacklogStories) {
      backlog = genesis.writeBacklogStories(repoRoot, plan.mergedBacklogStories);
    } else {
      backlog = genesis.readBacklog(repoRoot);
    }

    const result = {
      requirements_path: reqRel,
      backlog,
      backlog_approval: getBacklogApprovalStatus(repoRoot),
      note: plan.newStories.length
        ? 'The backlog has a new revision. Run backlog approve --confirm human so new stories become eligible.'
        : null,
    };

    ops.completed = ops.completed || {};
    ops.completed[opKey] = result;
    if (ops.pending) delete ops.pending[opKey];
    writeRequirementOps(repoRoot, ops);
    return result;
  });
}

module.exports = {
  DEFINITION_DIR,
  PLANNING_DIR,
  DEFINITION_ARTIFACTS,
  assertProjectMutationGuards,
  discoverGenesisEntry,
  summarizeDefinition,
  getBacklogApprovalStatus,
  getLatestBacklogApproval,
  assertBacklogApprovedForEligibility,
  recordBacklogApproval,
  setDefinitionArtifact,
  applyPlanningSpec,
  planPlanningApply,
  planRequirementAdd,
  commitPlanningPlan,
  assessExecutionModeCheckpoint,
  assertExecutionModeChangeAllowed,
  switchWorkItemExecutionMode,
  addRequirementAfterLaunch,
  hashBacklogStories,
  backlogLineageOf,
  normalizeBacklogStoryRow,
  assertBacklogHonorsCompletedStories,
  assertHumanApprover,
};