'use strict';

const crypto = require('crypto');
const path = require('path');
const gfs = require('./genesis-fs.js');
const genesis = require('./genesis-state.js');

const DEFINITION_DIR = '.genesis/project/definition';
const PLANNING_DIR = '.genesis/project/planning';
const EPICS_REL = `${PLANNING_DIR}/epics.json`;
const PHASES_REL = `${PLANNING_DIR}/phases.json`;

const PLANNING_SCHEMA_VERSION = '1.0.0';
const DEFINITION_ARTIFACTS = ['vision', 'requirements', 'architecture', 'roadmap'];

function definitionRel(artifact) {
  if (!DEFINITION_ARTIFACTS.includes(artifact)) {
    throw new Error(`Unknown definition artifact: ${artifact}. Use vision, requirements, architecture or roadmap.`);
  }
  return `${DEFINITION_DIR}/${artifact}.md`;
}

/**
 * Confined read/write under .genesis/project/ with validated path segments.
 * @param {string} repoRoot
 * @param {string} rel
 */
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
  const tmp = `${rel}.tmp-${process.pid}-${Date.now()}`;
  gfs.writeFileSync(repoRoot, tmp, text, 'utf-8');
  gfs.renameSync(repoRoot, tmp, rel);
}

/**
 * @param {string} repoRoot
 */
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
        `node scripts/genesis-state.js artifact-path ${active.workflow_next_step || active.workflow_position}`,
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
        'node scripts/genesis-state.js approve-start <work_item_id>',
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
      suggested_commands: [
        'node scripts/genesis-state.js backlog approve --confirm human',
      ],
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

/**
 * @param {{ approver_kind?: string }} options
 */
function assertHumanApprover(options, label) {
  const kind = options.approver_kind || options.confirm || 'human';
  if (kind === 'agent') {
    throw new Error(`An agent can't record ${label}. A person must run it with --confirm human.`);
  }
  if (kind !== 'human') {
    throw new Error(`Run it with --confirm human to record ${label}.`);
  }
}

function getLatestBacklogApproval(repoRoot) {
  const dir = path.join(genesis.projectRoot(repoRoot), 'approvals');
  if (!gfs.existsSync(repoRoot, gfs.resolveRepoRel(repoRoot, dir))) return null;
  let latest = null;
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
    if (!latest || String(raw.recorded_at) > String(latest.recorded_at)) latest = raw;
  }
  return latest;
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
  if (appr.backlog_revision_at_approval !== backlog.revision) {
    return {
      approved: false,
      reason: 'stale_approval',
      backlog_revision: backlog.revision,
      approved_revision: appr.backlog_revision_at_approval,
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
    if (status.reason === 'stale_approval') {
      throw new Error(
        'The backlog changed since it was approved. Run backlog approve --confirm human before stories become eligible.'
      );
    }
    throw new Error("The backlog needs the creator's approval. Run backlog approve --confirm human.");
  }
}

/**
 * @param {string} repoRoot
 * @param {{ note?: string, confirm?: string, approver_kind?: string }} options
 */
function recordBacklogApproval(repoRoot, options = {}) {
  return genesis.withGenesisStoreLock(repoRoot, () => {
    assertHumanApprover(options, 'backlog approval');
    const backlog = genesis.readBacklog(repoRoot);
    if (!backlog || !(backlog.stories || []).length) {
      throw new Error('Add at least one story to the backlog before approving it.');
    }
    genesis.detectDependencyCycle(genesis.readAllWorkItems(repoRoot));

    const approvalId = `appr_${crypto.randomBytes(8).toString('hex')}`;
    genesis.assertValidId(approvalId, 'approval_id');

    const record = {
      schema_version: genesis.APPROVAL_SCHEMA_VERSION,
      approval_id: approvalId,
      approval_type: 'backlog',
      backlog_revision_at_approval: backlog.revision,
      recorded_at: new Date().toISOString(),
      note: options.note || 'backlog approved by creator (local record only)',
      approver_kind: 'human',
      authenticated: false,
    };
    genesis.writeApproval(repoRoot, record);

    const project = genesis.readProject(repoRoot);
    if (project) {
      genesis.writeProject(repoRoot, {
        ...project,
        planning_position: 'backlog_established',
        revision: project.revision + 1,
      });
    }
    return record;
  });
}

/**
 * @param {string} repoRoot
 * @param {{ artifact: string, file?: string, text?: string }} spec
 */
function setDefinitionArtifact(repoRoot, spec) {
  return genesis.withGenesisStoreLock(repoRoot, () => {
    if (!genesis.readProject(repoRoot)) {
      throw new Error('No Genesis project yet. Run init-project first.');
    }
    const rel = definitionRel(spec.artifact);
    let body;
    if (spec.file) {
      const fileRel = spec.file.replace(/\\/g, '/');
      genesis.resolveConfinedPath(repoRoot, fileRel);
      body = gfs.readFileSync(repoRoot, fileRel, 'utf-8');
    } else if (spec.text != null) {
      body = String(spec.text);
    } else {
      throw new Error('definition set requires --file or --text');
    }
    if (!body.trim()) throw new Error('Definition artifact cannot be empty');
    writeTextConfined(repoRoot, rel, body.endsWith('\n') ? body : `${body}\n`);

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

/**
 * Apply epics, phases, stories in one locked transaction.
 * @param {string} repoRoot
 * @param {object} spec
 */
function applyPlanningSpec(repoRoot, spec) {
  return genesis.withGenesisStoreLock(repoRoot, () => {
    if (!genesis.readProject(repoRoot)) {
      throw new Error('No Genesis project yet. Run init-project first.');
    }

    if (spec.epics) {
      const epicsDoc = {
        schema_version: PLANNING_SCHEMA_VERSION,
        revision: (readPlanningEpics(repoRoot)?.revision || 0) + 1,
        epics: spec.epics,
      };
      for (const epic of epicsDoc.epics) {
        genesis.assertValidId(epic.epic_id, 'epic_id');
      }
      genesis.assertTrustedShape(epicsDoc, 'epics');
      gfs.mkdirSync(repoRoot, PLANNING_DIR, { recursive: true });
      genesis.writeJsonAtomic(repoRoot, path.join(genesis.projectRoot(repoRoot), 'planning', 'epics.json'), epicsDoc);
      assertProjectConfinedRel(repoRoot, EPICS_REL);
    }

    if (spec.phases) {
      const phasesDoc = {
        schema_version: PLANNING_SCHEMA_VERSION,
        revision: (readPlanningPhases(repoRoot)?.revision || 0) + 1,
        phases: spec.phases,
      };
      for (const phase of phasesDoc.phases) {
        genesis.assertValidId(phase.phase_id, 'phase_id');
        if (phase.epic_id) genesis.optionalValidId(phase.epic_id, 'epic_id');
      }
      genesis.assertTrustedShape(phasesDoc, 'phases');
      gfs.mkdirSync(repoRoot, PLANNING_DIR, { recursive: true });
      genesis.writeJsonAtomic(
        repoRoot,
        path.join(genesis.projectRoot(repoRoot), 'planning', 'phases.json'),
        phasesDoc
      );
    }

    const stories = spec.stories || [];
    for (const story of stories) {
      const exists = genesis.readWorkItem(repoRoot, story.work_item_id);
      const payload = {
        work_item_id: story.work_item_id,
        work_item_type: 'story',
        epic_id: story.epic_id ?? null,
        phase_id: story.phase_id ?? null,
        capture_issue_id: story.capture_issue_id ?? null,
        depends_on: story.depends_on || [],
        acceptance_criteria: story.acceptance_criteria || [],
      };
      if (exists) {
        if (exists.status === 'completed') {
          continue;
        }
        genesis.updateWorkItemInner(repoRoot, story.work_item_id, (doc) => ({
          ...doc,
          epic_id: payload.epic_id ?? doc.epic_id,
          phase_id: payload.phase_id ?? doc.phase_id,
          depends_on: payload.depends_on.length ? payload.depends_on : doc.depends_on,
          revision: doc.revision + 1,
        }));
      } else {
        genesis.createWorkItem(repoRoot, {
          work_item_id: payload.work_item_id,
          work_item_type: 'story',
          epic_id: payload.epic_id,
          phase_id: payload.phase_id,
          capture_issue_id: payload.capture_issue_id,
          depends_on: payload.depends_on,
        });
      }
    }

    if (spec.backlog_stories) {
      genesis.saveBacklog(repoRoot, { stories: spec.backlog_stories });
    } else if (stories.length) {
      const backlogEntries = stories.map((s, idx) => ({
        work_item_id: s.work_item_id,
        priority: s.priority ?? idx + 1,
        acceptance_criteria: s.acceptance_criteria || [],
      }));
      genesis.saveBacklog(repoRoot, { stories: backlogEntries });
    }

    const project = genesis.readProject(repoRoot);
    genesis.writeProject(repoRoot, {
      ...project,
      planning_position: spec.backlog_stories || stories.length ? 'backlog_established' : project.planning_position,
      revision: project.revision + 1,
    });

    return {
      epics: spec.epics ? readPlanningEpics(repoRoot) : null,
      phases: spec.phases ? readPlanningPhases(repoRoot) : null,
      backlog: genesis.readBacklog(repoRoot),
    };
  });
}

/**
 * Safe checkpoints: between nine-step workflow stages, not during execute_plan or in-flight QA.
 * @param {string} repoRoot
 * @param {string} workItemId
 */
function assessExecutionModeCheckpoint(repoRoot, workItemId) {
  genesis.assertValidId(workItemId, 'work_item_id');
  const wi = genesis.readWorkItem(repoRoot, workItemId);
  if (!wi) throw new Error(`Unknown work_item_id: ${workItemId}`);
  if (wi.halted) {
    return { safe: false, reason: `Work item is halted at ${wi.halt_step}; clear halt first` };
  }
  if (wi.workflow_position === 'execute_plan' && wi.status === 'active') {
    return { safe: false, reason: 'Cannot switch mode during execute_plan; finish or halt first' };
  }
  if (genesis.workItemShowsQaReservation(wi)) {
    const qa = genesis.readEffectiveQaResults(repoRoot, workItemId);
    if (!qa || qa.qa_incomplete) {
      return { safe: false, reason: 'Cannot switch mode while a QA test run is in progress; wait for it to finish.' };
    }
  }
  return { safe: true, reason: null };
}

/**
 * @param {string} repoRoot
 * @param {string} workItemId
 * @param {{ mode: string }} options
 */
function switchWorkItemExecutionMode(repoRoot, workItemId, options) {
  return genesis.withGenesisStoreLock(repoRoot, () => {
    const checkpoint = assessExecutionModeCheckpoint(repoRoot, workItemId);
    if (!checkpoint.safe) {
      throw new Error(checkpoint.reason || 'Mode switch refused outside a safe checkpoint');
    }
    const mode = options.mode;
    if (!mode || !['interactive', 'autonomous'].includes(mode)) {
      throw new Error('--mode must be interactive or autonomous');
    }
    const updated = genesis.updateWorkItemInner(repoRoot, workItemId, (doc) => ({
      ...doc,
      execution_mode: mode,
      revision: doc.revision + 1,
    }));

    const activeId = genesis.readProject(repoRoot)?.active_work_item_id;
    if (activeId === workItemId) {
      genesis.activateWorkItemForRun(repoRoot, workItemId, { mode, skipSetActive: true });
    }
    return { work_item_id: workItemId, execution_mode: updated.execution_mode, checkpoint };
  });
}

/**
 * Append a requirement and optionally extend the backlog in a new revision.
 * @param {string} repoRoot
 * @param {{ text: string, stories?: object[] }} options
 */
function addRequirementAfterLaunch(repoRoot, options) {
  return genesis.withGenesisStoreLock(repoRoot, () => {
    if (!options.text || !String(options.text).trim()) {
      throw new Error('requirement add needs --text with the requirement.');
    }
    const reqRel = definitionRel('requirements');
    const prior = readTextConfined(repoRoot, reqRel) || '# Requirements\n\n';
    const stamp = new Date().toISOString();
    const entry = `\n## Added ${stamp}\n\n${String(options.text).trim()}\n`;
    writeTextConfined(repoRoot, reqRel, prior + entry);

    let backlog = genesis.readBacklog(repoRoot);
    const newStories = options.stories || [];
    for (const story of newStories) {
      if (genesis.readWorkItem(repoRoot, story.work_item_id)?.status === 'completed') {
        throw new Error(`Story ${story.work_item_id} is complete and can't be changed. Add a new story instead.`);
      }
    }

    if (newStories.length) {
      for (const story of newStories) {
        const existing = genesis.readWorkItem(repoRoot, story.work_item_id);
        if (!existing) {
          genesis.createWorkItem(repoRoot, {
            work_item_id: story.work_item_id,
            work_item_type: 'story',
            epic_id: story.epic_id ?? null,
            phase_id: story.phase_id ?? null,
            depends_on: story.depends_on || [],
          });
        }
      }
      const priorEntries = (backlog?.stories || []).slice();
      const merged = [...priorEntries];
      for (const story of newStories) {
        if (!merged.some((e) => e.work_item_id === story.work_item_id)) {
          merged.push({
            work_item_id: story.work_item_id,
            priority: story.priority ?? merged.length + 1,
            acceptance_criteria: story.acceptance_criteria || [],
          });
        }
      }
      backlog = genesis.saveBacklog(repoRoot, { stories: merged });
    }

    const project = genesis.readProject(repoRoot);
    if (project && newStories.length) {
      genesis.writeProject(repoRoot, {
        ...project,
        planning_position: 'backlog_established',
        revision: project.revision + 1,
      });
    }

    return {
      requirements_path: reqRel,
      backlog,
      backlog_approval: getBacklogApprovalStatus(repoRoot),
      note: newStories.length
        ? 'The backlog has a new revision. Run backlog approve --confirm human so new stories become eligible.'
        : null,
    };
  });
}

/** Test helper: approve backlog when tests need eligible stories. */
function approveBacklogForTests(repoRoot) {
  return recordBacklogApproval(repoRoot, { confirm: 'human' });
}

module.exports = {
  DEFINITION_DIR,
  PLANNING_DIR,
  DEFINITION_ARTIFACTS,
  discoverGenesisEntry,
  summarizeDefinition,
  getBacklogApprovalStatus,
  getLatestBacklogApproval,
  assertBacklogApprovedForEligibility,
  recordBacklogApproval,
  setDefinitionArtifact,
  applyPlanningSpec,
  assessExecutionModeCheckpoint,
  switchWorkItemExecutionMode,
  addRequirementAfterLaunch,
  approveBacklogForTests,
};