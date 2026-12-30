# Genesis State Foundation specification

Reviewable architecture for how Genesis knows where a **project** and its **work items** are in the lifecycle. This document follows the Explore and Design command shape (`.cursor/commands/explore.md`, `.cursor/commands/design_decisions.md`) as persisted design input. It does not authorize implementation.

**Parent Capture:** Refs [#31](https://github.com/Leftyshields/project-genesis/issues/31) (issue is not edited or closed by this doc).

**Related:** `docs/design/multiplayer-intake.md`, `docs/design/multiplayer-open-decisions.md` (D4 ratified Dec 30, 2026; D7, D11, D6, D12 proposals below stay OPEN).

**Constraint (ratified):** [D4](multiplayer-open-decisions.md#d4-architecture-for-one-or-more-creators) requires one internal architecture for one or more creators, with collaboration optional in the experience, familiar single-creator workflows, and a safe upgrade path.

---

## Exploration snapshot

Persisted here in lieu of `.ai/context/last_explore.md` because this slice is docs-only in the framework repo.

### Restated problem

Genesis today tracks one local run through `run_config.json` and step artifacts under `.ai/context/`. That fits sequential, single-checkout work but cannot safely express multiple active work items, shared authoritative intent, or recovery across sessions and agents without clearer project and work-item state, durable checkpoints, and deterministic transition rules.

### User and job-to-be-done

**Creator (Brian today; additional creators later):** Start or resume Genesis work, know whether the project is greenfield, mid-run, or ready for Day 2 follow-on work, and run more than one capture-backed work item without cross-contamination.

### Current behavior (on `main`)

| Concern | Where it lives today |
| ------- | ------------------- |
| Run mode and completed steps | `.ai/context/run_config.json` via `scripts/genesis-run.js` (`mode`, `issue_id`, `steps[]`, `halted`, …) |
| Next step | `expectedNextStep()` over canonical `STEP_ORDER` (nine steps; matches `.cursor/commands/workflow.md`) |
| Gate validation | `validate-gate` / `step-complete`: required artifacts per step, capture/plan issue ID match, step order |
| Capture content | `.ai/context/last_capture.md` (one file per checkout) |
| Decision log (local) | `.ai/context/decisions.tsv` via `decision-log.js` / decision-trail skill |
| Framework genome | `.genome/` and `lib/` (organism/runtime; not project lifecycle state) |
| Private agent context | `.ai/context/` is gitignored |

`status` returns the full `run_config.json` object; agents infer position from `steps` and `halted`.

### Desired behavior (target)

| Concern | Target capability (proposal until implemented) |
| ------- | ----------------------------------------------- |
| Project state | Identity, lifecycle phase, framework version, health signals |
| Work item state | Per capture/issue ID: current step, ownership, dependencies, execution mode |
| Checkpoints | Durable enough to resume after interrupt; auditable what completed |
| Context | Committed shared project knowledge vs private per-machine `.ai/context/` |
| Transitions | Only through deterministic rules (orchestrator), not ad hoc agent progression |
| Compatibility | Existing installs keep history; migration is explicit and test-gated |

### Success criteria

- Observable answers for greenfield, interrupted run, Day 2 readiness, two parallel work items, legacy project upgrade, and blocked invalid transitions (see Acceptance scenarios).
- State design stays within ratified D4 (no second architecture for single creator).
- Open decisions D7, D11, D6, D12, D10 remain OPEN in the register with linked proposals here.

### Constraints

- Docs-only in this slice; no schemas, commands, or workflow code changes on `main`.
- `npm run test:instantiate` must pass before any future migration or upgrade test suite is trusted (installer regression is a hard prerequisite).
- Autonomous mode must not bypass required collective governance when implemented (see Reconcile).
- Settle [D14](multiplayer-open-decisions.md#d14-identity-and-authorization) and [D12](multiplayer-open-decisions.md#d12-runtime-enforcement-boundary) before relying on autonomous routine work or authorization.

### Risks and unknowns

- Location of committed shared context (D7 OPEN).
- Concurrency and authority without impersonation (D11, D14 OPEN).
- Reconcile contract details (D10 OPEN).

### Conflicts with existing code

| Area | Current | This spec proposes | Action (later slice) |
| ---- | ------- | ------------------ | -------------------- |
| Single `run_config.json` | One active run per checkout | Project record plus one or more work items | Extend orchestrator |
| Single `last_capture.md` | Overwrites per capture | Work-item-scoped capture artifacts | Extend capture contract |
| Gitignored context only | No committed lifecycle | Committed project state + private scratch | Introduce committed path (D7) |

### Open questions (linked to register)

- [D7](multiplayer-open-decisions.md#d7-where-shared-project-context-lives): exact committed layout.
- [D11](multiplayer-open-decisions.md#d11-authoritative-state-management): consistency under concurrent agents.
- [D6](multiplayer-open-decisions.md#d6-native-agent-relationship): interface vs protocol boundaries in practice.
- [D12](multiplayer-open-decisions.md#d12-runtime-enforcement-boundary): full enforcement surface.
- [D10](multiplayer-open-decisions.md#d10-capture-and-reconcile-contract): Reconcile inputs and outputs.

---

## Design: state model (proposal)

Legend: **Existing** = on `main` today. **Proposal** = not implemented. **OPEN** = decision not settled.

### Project state (proposal)

A **project** is the instantiated Genesis application repo (product + embedded framework copy).

| Field (proposal) | Purpose |
| ---------------- | ------- |
| `project_id` | Stable id (e.g. repo origin or chosen slug) |
| `genesis_framework_version` | Pin or range for compatibility checks |
| `lifecycle_phase` | e.g. `greenfield`, `active_development`, `day2_ready` (derived from work items and closures) |
| `health` | Last test pass, last `verify-genesis`, instantiate smoke status (when recorded) |

**Existing:** No committed project manifest; inference from closure docs and local `run_config.json`.

### Work item state (proposal)

A **work item** maps to a Capture issue ID (same header rule as `parseIssueIdFromCapture` in `scripts/genesis-run.js`).

| Field (proposal) | Purpose |
| ---------------- | ------- |
| `issue_id` | Matches `# Issue ID` in capture |
| `current_step` | One of the nine step names (snake_case as in `STEP_ORDER`) |
| `steps_completed` | Mirror of completed entries with artifacts and timestamps |
| `mode` | `interactive` or `autonomous` for this item |
| `owner` | Creator identity (OPEN until D14) |
| `dependencies` | Other issue IDs that must reach a gate before this item proceeds |
| `halted` / `halt_step` / `halt_reason` | Same semantics as today (`haltRun` in `scripts/genesis-run.js`) |
| `reconcile_pause` | `true` when progression is blocked pending Reconcile outcome (proposal) |
| `reconcile_pause_reason` | What conflict triggered the pause (proposal) |
| `resume_at_step` | Step name where `step-complete` may resume after Reconcile (proposal) |
| `affected_issue_ids` | This item plus any dependents paused with it (proposal; may list only self) |

**Existing:** Single work item implied by one `run_config.json` per checkout.

**Halt vs Reconcile pause (proposal):** **Halt** is an operational stop for the whole run (missing artifact, gate failure, agent-called `halt`): `halted` is true, `step-complete` is rejected until the reason is cleared. **Reconcile pause** is a governance stop for alignment: only listed work items are blocked, `resume_at_step` records where to continue (often the current step, not the next), and clearing requires a Reconcile outcome (D10 OPEN), not merely fixing a missing file. Other work items on the project may keep moving if they do not depend on the reconciled intent.

### Durable checkpoints (proposal)

**Existing:** Each `step-complete` appends to `run_config.steps` with `completed_at` and artifact paths; gates require files on disk.

**Proposal:**

- **Local checkpoint:** Keep `.ai/context/` as private working memory (draft explore, scratch).
- **Durable checkpoint:** On `step-complete`, persist a committed summary or pointer set (location OPEN under D7) for steps that produce shared intent (capture after Reconcile, design, plan, closure).
- **Recovery:** `status` (or successor) reports per work item the next incomplete step and missing artifacts, same rules as `validate-gate`.

**Recovery across sessions, machines, and agents (proposal):** A second machine or agent resumes by cloning or pulling the repo, reading **committed** project and work-item state (D7 path plus issue-scoped artifacts in git), and running `init` / `status` for the target `issue_id`. It does not need the first machine's `.ai/context/` unless the creator copies it privately. Steps already marked complete in committed state stay complete. If a completed step listed only **private** artifact paths under `.ai/context/`, that machine cannot satisfy `validate-gate` until those files are recreated, copied locally, or the step is re-run to publish durable copies (summaries or pointers in committed storage). Committed checkpoints should record enough pointer metadata that gates do not depend solely on one checkout's gitignored files.

### Shared vs private context (proposal)

| Layer | **Existing** | **Proposal** |
| ----- | ------------ | ------------ |
| Private | `.ai/context/*` gitignored | Unchanged: agent scratch, local logs, `test_results.json` |
| Framework | `.genome/` committed | Unchanged: organism/genome, not multiplayer intent |
| Shared project | Docs and code only | Versioned **authoritative project context** (D7 option d): approved intent, captures summary, decision register mirrors, framework pin |

**Proposal for [D7](multiplayer-open-decisions.md#d7-where-shared-project-context-lives) (OPEN):** Add a committed directory such as `.genesis/project/` (name OPEN) for shared lifecycle and intent. Secrets are never stored there. Content is scanned for secrets and private details before it is committed.

**Proposal for [D6](multiplayer-open-decisions.md#d6-native-agent-relationship) (OPEN):** Native coding agent remains the conversational interface; Genesis (orchestrator + commands) remains the governing protocol. Agents read and write artifacts; they do not unilaterally advance `steps`.

**Proposal for [D11](multiplayer-open-decisions.md#d11-authoritative-state-management) (OPEN):** `scripts/genesis-run.js` (or its successor) remains the **single writer** for step transitions. Agents call `step-complete` / `halt`; concurrent agents resolve through versioned committed state and failed gates rather than last-write-wins on markdown alone.

**Proposal for [D12](multiplayer-open-decisions.md#d12-runtime-enforcement-boundary) (OPEN):**

| Enforced in code (deterministic) | Left to agents (judgment) |
| -------------------------------- | --------------------------- |
| Step order, artifact presence, capture/plan issue ID match | Explore analysis, design content, implementation |
| Halt and resume semantics | When to invoke Reconcile on material conflict |
| Mode upgrade rules (`init --autonomous`) | Wording of captures and plans |
| Future: authorization checks | Routine narrative at checkpoints |

Material governance pauses require human decision or Reconcile outcome before `step-complete` for affected steps (future; depends D1, D14).

### Deterministic transitions (proposal)

**Existing rules (keep):** `STEP_ORDER`, `STEP_ARTIFACTS`, `validateStepGate`, `stepComplete` order check, `haltRun`.

**Proposal additions:**

- Work-item-scoped config files or a single manifest indexing multiple items (implementation OPEN).
- Invalid transition: same error class as today (`Step order violation`, `Step gate failed`).
- Project lifecycle derives from aggregates (all items postmortem + closure docs implies `day2_ready` proposal).

### Compatibility and migration (proposal)

**Existing:** `instantiate.sh` copies framework into a target; excludes `docs/design/` from product copies. No in-place multiplayer migration tool.

**Proposal:**

1. Run `npm run test:instantiate` and `npm test` before any migration test matrix.
2. Read legacy `run_config.json` into work-item model without dropping `steps` history.
3. Default single-creator repos behave as today when collaboration features are off.
4. Full migration design stays [D15](multiplayer-open-decisions.md#d15-migration-and-upgrades) OPEN.

---

## Reconcile vs checkpoint (D10 OPEN)

Guidance attributed to **ChatGPT, Dec 30, 2026** (Brian has not settled D10).

| Mechanism | Question |
| --------- | -------- |
| **Checkpoint** | Ready to proceed to the next step? |
| **Reconcile** | Still aligned on what to build and how to build it? |

**Existing:** Nine-step loop in `.cursor/commands/workflow.md`; interactive mode expects human confirmation at checkpoints; autonomous validates gates without pausing for routine steps.

**Proposal:**

- Keep all **nine steps** by name; **Reconcile** is not a tenth mandatory step.
- **Initial Reconcile** between Capture and Explore when collective intent must be established.
- **Reconcile** is callable from any step on material conflict (architecture disagreement in Design, requirement contradiction in Execute, scope change in QA).
- Independent of interactive checkpoints: Interactive Mode does not auto-run Reconcile every step.
- **Autonomous Mode** never bypasses required governance; on material disagreement, pause affected work only and resume at the correct step after Reconcile.
- Same mechanism may handle a **solo creator** contradicting previously approved intent without extra collaboration ceremony.
- State model must support **pausing only affected work items** and resuming at the right step.

Contract details (artifacts, approvals, joins) stay **[D10 OPEN](multiplayer-open-decisions.md#d10-capture-and-reconcile-contract)**.

### Execution modes vs Reconcile (proposal)

| Behavior | Interactive | Autonomous |
| -------- | ----------- | ---------- |
| Routine checkpoint | Human confirmation | Automatic validation |
| Material disagreement | Reconcile | Reconcile |
| Required human decision | Pause | Pause affected work |
| Within delegated authority | Continue after confirmation | Continue automatically |

Skipping explanations in autonomous mode must **not** skip approval or consent where governance requires it.

---

## Workflow diagram

Nine named steps plus callable Reconcile (not a fixed tenth step).

```mermaid
flowchart LR
  subgraph loop [Genesis nine-step loop]
    C[Capture]
    E[Explore]
    D[Design]
    P[Create Plan]
    Pre[Pre-Implementation]
    X[Execute]
    CR[Code Review]
    Q[QA]
    PM[Postmortem]
    C --> E --> D --> P --> Pre --> X --> CR --> Q --> PM
  end
  R[Reconcile]
  C -.->|optional initial Reconcile| R
  R --> E
  loop -.->|callable from any step on material conflict| R
```

---

## Acceptance scenarios

Observable pass conditions for a future implementation. Until then, treat as specification tests.

| # | Scenario | Pass condition (observable) |
| - | -------- | --------------------------- |
| 1 | New project | No `run_config.json` (and no committed work items): `status` (or successor) reports greenfield / no active work item; next suggested action is Capture or `init`. |
| 2 | Interrupted run | `run_config.json` exists with incomplete `steps`: `expectedNextStep` matches `validate-gate` for that step; missing artifacts listed explicitly. |
| 3 | Completed initial build | All nine steps completed for an issue ID and closure doc exists: lifecycle reports Day 2 readiness (or equivalent flag) for follow-on capture. |
| 4 | Two active work items | Two issue IDs each have independent `steps` and artifacts; completing a step on one does not mutate the other's state. |
| 5 | Existing Genesis project | Pre-migration `run_config.json` still readable; history visible after migration dry-run; `npm run test:instantiate` passed in CI or locally before migration tests run. |
| 6 | Invalid workflow transition | `step-complete` or `validate-gate` for out-of-order step exits non-zero with `Step order violation` or gate failure; no silent advance. |

---

## Security and governance notes (constraints)

- Do not rely on autonomous routine execution for authorization until **D14** and **D12** are settled.
- Committed **shared context** never holds secrets; scan for secrets and private details before commit; authenticated approvals before merge where governance requires.
- Autonomous mode may skip narrative explanation at checkpoints but must **not** skip required approval or consent.
- Identity binding for `owner` and approvals is **D14 OPEN**.

---

## Smallest first build slice (proposal)

After this spec is approved for implementation:

1. **Committed project stub** (minimal JSON or markdown index under D7 path): framework version + lifecycle phase derived from existing `run_config.json` only.
2. **Work item ID explicit in run config** (generalize today's `issue_id` without breaking single-item repos).
3. **CLI `status` enhancement:** human-readable greenfield / interrupted / day2 summary using existing fields only.
4. **No** second creator, Reconcile automation, or shared capture merge in slice 1.

Validates acceptance scenarios 1, 2, and 6 before parallel work items (scenario 4).

---

## Non-goals (this specification slice)

- Implementing schemas, new commands, GitHub workflows, or multiplayer runtime.
- Ratifying D7, D11, D6, D12, D10 (proposals above stay OPEN in the register).
- Editing or closing issue #31.

---

## Document history

| Date | Change |
| ---- | ------ |
| 2026-12-30 | Initial State Foundation spec; D4 cited as ratified same day |
| 2026-12-30 | Reconcile pause fields, checkpoint recovery, D7 secrets wording, diagram |
