# Genesis State Foundation specification

Reviewable architecture for how Genesis knows where a **project** and its **work items** are in the lifecycle. This document follows the Explore and Design command shape (`.cursor/commands/explore.md`, `.cursor/commands/design_decisions.md`) as persisted design input. It does not authorize implementation.

**Parent Capture:** Refs [#31](https://github.com/Leftyshields/project-genesis/issues/31) (issue is not edited or closed by this doc).

**Related:** `docs/design/multiplayer-intake.md` (A14), `docs/design/multiplayer-open-decisions.md` (D4 ratified; D3 narrow confirm exception and D18 Project Definition ratified by Brian on Dec 31, 2026 and shipped in PR #38; D6, D7, D10, D11, D12 accepted Dec 30, 2026).

**Constraint (ratified):** [D4](multiplayer-open-decisions.md#d4-architecture-for-one-or-more-creators) requires one internal architecture for one or more creators, with collaboration optional in the experience, familiar single-creator workflows, and a safe upgrade path.

**Agreed requirement (Brian, Dec 30, 2026):** Genesis should support taking an idea through ideation and full project specification as epics, phases and stories, then developing those stories one after another. Recorded as intake A14.

**Design standard (proposal):** Genesis must never report a state, completion, or approval that it cannot substantiate (ChatGPT's review, Dec 30, 2026).

**Precedent:** `docs/backlog.md` in this repo already decomposes the framework epic into dependency-ordered stories; product planning should formalize that pattern (ChatGPT's planning feedback, Dec 30, 2026).

---

## Terminology (proposal)

| Term | Meaning |
| ---- | ------- |
| Project Definition | Product planning workflow from ideation through approved backlog (D18 ratified by Brian on Dec 31, 2026 and shipped in PR #38). |
| Story Development | Canonical nine-step engineering loop per story (existing `workflow.md`). |
| Workflow checkpoint | Routine gate between the nine engineering steps (artifact and order checks). |
| Governance gate | Human or Reconcile approval required before progression (D1 Working direction; D10 contract OPEN). |
| Recovery | Resuming a run or work item after interrupt, conflict resolution, or machine change. |
| Health | Project or run quality signal (tests, verify, instantiate), not workflow position. |

---

## Exploration snapshot

Persisted here in lieu of `.ai/context/last_explore.md` because this slice is docs-only in the framework repo.

### Restated problem

Genesis today tracks one local run through `run_config.json` and step artifacts under `.ai/context/`. That fits sequential, single-checkout work but cannot safely express multiple active work items, shared authoritative intent, or recovery across sessions and agents without clearer identities, checkpoints, deterministic transitions, and authoritative shared state.

### User and job-to-be-done

**Creator (Brian today; additional creators later):** Start or resume Genesis work, know project lifecycle and work-item position independently, run more than one capture-backed initiative without cross-contamination, and trust that reported completion is substantiated.

### Current behavior (on `main`)

| Concern | Where it lives today |
| ------- | ------------------- |
| Run mode and completed steps | `.ai/context/run_config.json` via `scripts/genesis-run.js` |
| Next step | `expectedNextStep()` over `STEP_ORDER` (nine steps; `.cursor/commands/workflow.md`) |
| Gate validation | `validate-gate` / `step-complete` |
| Capture | `.ai/context/last_capture.md` (one file per checkout) |
| Workflow orchestrator | `scripts/genesis-run.js` (nine-step loop, gates, halt) |
| Organism runtime | `lib/`, `.genome/`, `scripts/run-path.js` (genome execution; separate responsibility) |
| Private context | `.ai/context/` gitignored |

### Desired behavior (target)

Independent **project lifecycle** and **work item activity**; distinct identifiers; **authoritative** shared state with revision control; **durably recoverable** checkpoints; hardened workflow gates (R5); Reconcile that can **resume** or **revisit** earlier steps.

### Success criteria

- Acceptance scenarios (below) pass for a future implementation.
- State design stays within ratified D4.

### Constraints

- Docs-only in this slice.
- `npm run test:instantiate` before migration or upgrade test matrices.
- Autonomous mode must not bypass required governance (Reconcile).
- Do not rely on autonomous routine work for authorization until D14 is settled (D12 accepted).
- Existing security constraints unchanged (no secrets in shared context; scan before commit).

### Open questions

Linked in [multiplayer-open-decisions.md](multiplayer-open-decisions.md): D7 exact layout; D10 artifact and approval contract. D3 (narrow `--confirm human` exception) and D18 Project Definition ratified by Brian on Dec 31, 2026 and shipped in PR #38. Accepted and referenced here: D6, D7, D10 (placement), D11, D12; D4 ratified.

---

R1 to R5 in this document are the required changes from ChatGPT's State Foundation review. They are separate from R1 to R6 in `multiplayer-intake.md`.

## R1. Project lifecycle vs work item activity

**Problem addressed:** Treating "all items finished postmortem" as Day 2 readiness confuses an **operational** project with **completed features**. A Day 2 project can have many active captures.

**Proposal:** Track separate dimensions (ChatGPT's review, Dec 30, 2026):

| Dimension | Example values |
| --------- | ---------------- |
| Project lifecycle | `greenfield`, `initial_development`, `operational` |
| `planning_position` | `greenfield`, `ideation_underway`, `product_definition_underway`, `backlog_established` (agent-facing; proposal) |
| Work item status | `draft`, `active`, `waiting`, `blocked`, `completed` |
| Workflow position | One of the nine step names (`STEP_ORDER`), or `none` when no engineering step is active |
| Project health | `unknown`, `green`, `degraded`, `failing` |
| Execution mode | `interactive`, `autonomous` |

While a story is underway, work item status and workflow position show its progress. When `planning_position` is `backlog_established` and no story is active, the agent selects the next eligible story. In an `operational` project, the agent continues existing work or captures new requirements (see section B).

- A new Capture for a **story** does **not** demote project lifecycle from `operational` to `initial_development`.
- Completing Postmortem for one work item marks **that item** completed; moving the project to `operational` requires **explicit baseline acceptance** and recorded evidence (OPEN: exact criteria and artifacts).
- Day 2 follow-on work is a **product** concept (new captures against an operational project), not a single boolean derived only from step lists.

---

## R2. Identity model

Capture issue ID remains the human-facing correlate of a work item, but the architecture uses **distinct identifiers** (proposal):

| Identifier | Role |
| ---------- | ---- |
| `project_id` | Permanent project identity (stable if repo is renamed or transferred; not only a git remote URL string) |
| `work_item_id` | Stable id for a Capture-backed initiative (may map 1:1 to issue id initially) |
| `run_id` | One execution attempt of workflow for a work item (today's `run_id` in `run_config.json`) |
| `revision` | Version of intent, state, or artifact set (for optimistic concurrency) |
| `creator_id` | Human exercising authority (OPEN until D14) |

A revised Capture or a new run after failure must not overwrite history or attach unrelated completion evidence to the wrong work item.

---

## R3. Authoritative shared state

`scripts/genesis-run.js` is the **transition interface** within one checkout. That does not alone guarantee authority across machines (ChatGPT's review, Dec 30, 2026).

**Accepted in D11:**

- **Local persistence** for solo development (`.ai/context/` and successors).
- **Versioned shared persistence** under `.genesis/project/` for collaboration (D7 accepted; exact layout OPEN).
- **One transition contract** for `step-complete`, `halt`, and Reconcile outcomes on both stores.
- **Concurrency:** shared records carry `revision` (or equivalent). A transition **accepts** one writer advancing revision *n* to *n+1*; **rejects** stale writers; callers **refresh and retry**. No always-on server required for the contract definition.

See [D11](multiplayer-open-decisions.md#d11-authoritative-state-management) (accepted).

---

## R4. Durable checkpoints

**Locally completed** vs **durably recoverable** (proposal):

| Class | Meaning |
| ----- | ------- |
| Locally completed | Step recorded in local `run_config.json` with artifacts that exist only under gitignored `.ai/context/`. |
| Durably recoverable | Checkpoint advertised as portable: required evidence is reachable from git (or committed shared store) on another machine without private copies. |

A durable checkpoint record should include (proposal):

- Project, work item, and run identifiers.
- Completed step and result summary.
- Relevant source and artifact revisions (content hashes or revision ids OPEN).
- Validation evidence (e.g. test log pointer).
- Outstanding actions and blocking decisions.
- Information required to resume safely.

If evidence exists only in private local storage, the checkpoint must **not** be labeled durably recoverable.

**Recovery across machines:** Pull committed project and work-item state; select `work_item_id` / issue; run `status`. Private artifacts must be recreated, re-run, or replaced by committed pointers before gates pass.

---

## R5. Workflow gate hardening (later build)

Requirements verified against `scripts/genesis-run.js` on `main` (ChatGPT's review, Dec 30, 2026). Each claim was checked in source.

| Weakness | Verified? | Requirement for later build |
| -------- | --------- | ---------------------------- |
| After the final step, `expectedNextStep()` returns `null`, and `stepComplete` only rejects when `next && next !== stepName`, so **additional** `step-complete` calls after Postmortem are not rejected by order logic | **Yes** (`stepComplete` lines 257-259) | Completed runs cannot advance without an explicit recovery or new-run transition; unknown step names still rejected elsewhere. |
| `initRun` on existing config updates `issue_id` from capture while **preserving** `steps` | **Yes** (lines 211-216) | Work items cannot inherit completion evidence from a different issue; re-init must validate or reset steps when issue identity changes. |
| Non-empty `--artifacts` **replaces** the standard `STEP_ARTIFACTS` list for gates | **Yes** (`validateStepGate` line 144; `stepComplete` 263-264) | Required artifacts cannot be bypassed by substituting arbitrary paths; custom paths must be additive or explicitly audited. |
| Gates mostly check **file existence**; only `create_plan` compares capture/plan issue IDs | **Yes** | Bind artifacts and validation evidence to `work_item_id`, `run_id`, and `revision`; substantiate completions. |

Additional principle: **Genesis should never report completion it cannot substantiate.**

---

## A. Product planning model (direction from A14 and D7; D18 shipped in PR #38)

ChatGPT's planning feedback, Dec 30, 2026 (required change A). The specification adds product structure beyond projects, work items and runs:

- Product vision and approved requirements.
- Epics, phases, stories and backlog (see `docs/backlog.md` for a dependency-ordered example in this repo).
- Priorities and dependencies (readiness, not hierarchy alone).
- Acceptance criteria per story.
- Delivery milestones.

Phases group stories within an epic or coordinate delivery across epics. Epics and phases do not automatically start a nine-step implementation run.

---

## B. Project planning position (follows the accepted Project Definition stage; values are a proposal)

Required change B. Suggested agent behavior by project situation:

| Project situation | Suggested agent behavior |
| ----------------- | ------------------------ |
| Greenfield | Begin ideation or Project Definition |
| Ideation underway | Resume brainstorming |
| Product definition underway | Continue refining requirements |
| Backlog established | Select the next eligible story |
| Story underway | Resume Story Development nine-step workflow |
| Operational lifecycle | Continue existing stories or capture new requirements |

Existing projects with established product context and backlog may **skip** initial Project Definition and enter backlog-aware story selection (ChatGPT's planning feedback, Dec 30, 2026).

---

## C. Backlog-aware execution (proposal)

Required change C. Genesis should know which story is eligible to start from priority, dependency satisfaction and approval status. **Sequential execution is the default** (matches A14). Multiplayer may later run independent stories in parallel without changing the model.

---

## D. Reconcile in product planning (accepted; D10 contract OPEN)

Required change D. Reconcile is available during **Project Definition** as well as Story Development (D10 accepted). Creators may disagree on vision, epic priority or delivery order before stories exist. When an approved product decision changes later, Genesis must identify affected epics, stories, captures and active execution plans (artifact and approval contract OPEN).

---

## Stories, epics and work items (proposal)

| Term | Purpose |
| ---- | ------- |
| Project | The product being developed |
| Epic | A major capability or outcome |
| Phase | A delivery sequence or milestone within or across epics |
| Story | An independently deliverable requirement |
| Work item | A trackable development unit (story, bug, design investigation, …) |
| Capture | Documented intent behind a work item |
| Run | An execution attempt through Genesis |

A story normally has one stable `work_item_id`, its own Capture, and potentially multiple runs if execution restarts. Not every work item is a story.

_Example structure (illustration only):_ Project Multiplayer Genesis → Epic State Foundation → Phase 1 Local state → Stories (schema, isolation, gate hardening).

---

## State model (proposal)

### Example project record

_Example only; not a committed schema._

```json
{
  "schema_version": "1.0.0",
  "project_id": "proj_genesis_demo_001",
  "lifecycle": "initial_development",
  "planning_position": "backlog_established",
  "health": "green",
  "genesis_framework_version": "0.1.0",
  "shared_revision": 4
}
```

### Example work item record

_Example only._

```json
{
  "schema_version": "1.0.0",
  "work_item_id": "wi_story_state_schema",
  "work_item_type": "story",
  "capture_issue_id": "EPH-EXAMPLE-01",
  "epic_id": "epic_state_foundation",
  "phase_id": "phase_1_local_state",
  "status": "active",
  "workflow_position": "explore",
  "execution_mode": "interactive",
  "active_run_id": "run-1735590000000",
  "active_reconciliation_id": null,
  "depends_on": [],
  "revision": 2
}
```

### Work item fields (proposal)

| Field | Purpose |
| ----- | ------- |
| `schema_version` | Required on persisted records (v1); rollback policy for shared store deferred |
| `work_item_id` | Stable initiative id (State Foundation R2) |
| `work_item_type` | story, bug, design_investigation, … |
| `capture_issue_id` | `# Issue ID` header value |
| `epic_id`, `phase_id` | Optional parent grouping (proposal) |
| `status` | draft / active / waiting / blocked / completed |
| `workflow_position` | Active step in `STEP_ORDER`, or `none` when Story Development is not in progress |
| `depends_on` | Other work item ids for backlog readiness |
| `steps_completed` | Completed steps with artifact metadata and recoverability class |
| `execution_mode` | interactive / autonomous |
| `creator_id` | OPEN (D14) |
| `halted`, `halt_step`, `halt_reason` | Operational halt (today's `haltRun`; blocks that run) |
| `active_reconciliation_id` | Pointer to durable reconciliation record when governance blocks progression (replaces ad hoc pause booleans) |

### Halt vs Reconcile (D10 placement accepted; contract open)

| | **Halt** | **Reconcile** |
| - | -------- | ------------- |
| Purpose | Operational failure or missing gate input | Alignment on intent or plan |
| Scope | Typically whole run | Affected work items per record |
| Clear | Fix artifact or reason; no approval contract | Approved reconciliation outcome |
| Resume | Continue from same workflow position | **Resume** at recorded position, or **revisit** earlier checkpoint with downstream invalidation |

**Reconciliation record (durable; accepted in D10, fields proposed):** conflict summary, affected work items, required approvals, approved resolution, recovery mode (`resume` | `revisit`), `earliest_affected_step`, invalidated step ids, artifact revisions superseded. Work items reference `active_reconciliation_id` while blocked. Reconcile **restores alignment**, not merely clearing a flag.

**Revisit / rollback:** If Reconcile changes architecture during Execute, Design and Plan completions may be invalid. Genesis must find the **earliest affected checkpoint**, invalidate downstream completion evidence for that work item, and return workflow position there. It must not resume Execute on an obsolete plan.

**After Postmortem:** When Story Development completes for a story, `workflow_position` becomes `none` (no active nine-step step), work item `status` becomes `completed`, and evidence is recorded. Starting the next story begins a new run at `capture`.

### Shared vs private context

| Layer | Role |
| ----- | ---- |
| `.genome/` | Framework blueprint and Organism configuration (existing) |
| `.genesis/project/` | Versioned project identity, approved intent, governance, shared work state (D7 accepted; layout OPEN) |
| `.ai/context/` | Private working context and local artifacts (gitignored) |

Secrets are **never** stored in committed shared context. Content is scanned for secrets and private details before commit.

### Runtime roles

| Component | Responsibility |
| --------- | -------------- |
| `scripts/genesis-run.js` | Nine-step workflow orchestrator: gates, halt, run config, test hook |
| `lib/` + Organism runtime | Genome execution, guardrails, health overlay (not workflow step order) |

Do not merge these into one conceptual "runtime" when assigning enforcement (D12 accepted).

### Deterministic transitions

Keep `STEP_ORDER`, `STEP_ARTIFACTS`, gate and halt semantics; add work-item scoping, revision checks (R3), R5 hardening, and reconciliation-driven rollback (see Halt vs Reconcile above, D10).

### Compatibility and migration

1. `npm run test:instantiate` and `npm test` before migration tests.
2. Import legacy `run_config.json` per work item without dropping history.
3. Single-creator behavior unchanged when collaboration is off.
4. [D15](multiplayer-open-decisions.md#d15-migration-and-upgrades) is ratified: non-destructive, repeatable, recoverable migrations; full upgrade mechanism deferred.

---

## Reconcile vs checkpoint (D10 accepted; contract OPEN)

Prior guidance from ChatGPT, Dec 30, 2026 (Capture/Reconcile intake): Checkpoint asks whether to proceed; Reconcile asks whether intent is still aligned.

**Accepted in D10 (Dec 30, 2026):**

- Nine steps unchanged; Reconcile is not a mandatory tenth step.
- **Initial** Reconcile between Capture and Explore when collective intent is needed.
- Callable from any engineering step and during **Project Definition** on material conflict; independent of routine interactive checkpoints.
- Autonomous mode never bypasses required governance; pause **affected** work only.
- Solo creator may use the same mechanism when contradicting approved intent.

Artifact and approval contract: **[D10 contract OPEN](multiplayer-open-decisions.md#d10-capture-and-reconcile-contract)**.

### Execution modes vs Reconcile

| Behavior | Interactive | Autonomous |
| -------- | ----------- | ---------- |
| Routine checkpoint | Human confirmation | Automatic validation |
| Material disagreement | Reconcile | Reconcile |
| Required human decision | Pause | Pause affected work |
| Within delegated authority | Continue after confirmation | Continue automatically |

Skipping explanations must **not** skip approval or consent.

---

## Product and engineering workflow diagram

Project Definition, backlog, Story Development (nine steps), eligibility and approval before the next story, Reconcile in both workflows (D6, D10 accepted).

```mermaid
flowchart TB
  PD["Project Definition: ideation through roadmap approval"]
  BL["Approved backlog: priorities, dependencies, criteria"]
  subgraph SD [Story Development nine-step loop]
    direction LR
    C[Capture] --> E[Explore]
    C -.->|collective intent needed| IR[Initial Reconcile optional]
    IR --> E
    E --> D[Design] --> P[Create Plan]
    P --> Pre[Pre-Implementation] --> X[Execute] --> CR[Code Review] --> Q[QA] --> PM[Postmortem]
  end
  NS[Select next eligible story]
  EA[Eligibility and approval]
  R[Reconcile]
  PD --> BL
  BL --> EA
  NS --> C
  PM --> UB[Update backlog]
  UB --> EA
  EA --> NS
  PD -.->|material conflict| R
  SD -.->|material conflict| R
  R --> Resume[Resume at recovery position]
  R --> Revisit[Revisit earliest affected checkpoint]
  Resume -.-> PD
  Resume -.-> SD
  Revisit -.->|invalidate downstream| SD
  Revisit -.->|invalidate downstream| PD
```

Existing projects with an established backlog may skip Project Definition and start from the approved backlog.

---

## Work item state transition diagram

_Simplified example of work item status._

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> active: capture accepted
  active --> waiting: dependency or reconcile
  waiting --> active: unblocked
  active --> blocked: halt or reconcile
  blocked --> active: halt cleared or reconcile resume
  blocked --> active: reconcile revisit rollback
  active --> completed: postmortem completed
  completed --> [*]
```

---

## Acceptance scenarios

| # | Scenario | Pass condition (observable) |
| - | -------- | --------------------------- |
| 1 | Greenfield project | No backlog and no active story run: `lifecycle` and `planning_position` are `greenfield`; agent suggests ideation or Project Definition (not Story Development Capture until a story is selected). |
| 2 | Interrupted run | Incomplete work item: `workflow_position` matches `validate-gate`; missing artifacts listed; recoverability class shown when private-only. |
| 3 | Operational baseline | Project `lifecycle` becomes `operational` only with explicit recorded baseline acceptance, not solely because one work item finished Postmortem. A new Capture for a **story** on an operational project leaves lifecycle unchanged. |
| 4 | Two local work items | Two `work_item_id` values: independent `steps_completed` and revisions; completing a step on one does not mutate the other (State Foundation v1 scope). |
| 5 | Existing Genesis project | Legacy `run_config.json` imports; history visible; `npm run test:instantiate` passed before migration tests. |
| 6 | Invalid transition | Out-of-order `step-complete` fails; post-complete run cannot accept further routine steps without new run or recovery (R5). |
| 7 | Issue re-init | Changing capture issue id without cleared steps fails or resets inherited steps (R5). |
| 8 | Artifact gate | Cannot pass gate with arbitrary `--artifacts` paths that omit required standard artifacts (R5). |
| 9 | Reconcile revisit | After Reconcile with `revisit`, downstream steps invalidated and workflow position at `earliest_affected_step`; cannot Execute against obsolete plan. |
| 10 | Epic with two stories (v1) | One epic with two stories where **story B depends on story A**: story A runs Story Development to completion (`workflow_position` `none`, status `completed`); story B becomes eligible only after A completes; story B starts without overwriting story A history. |

---

## v1 implementation settlement (proposal)

Implemented choices and acceptance mapping: `genesis-state-foundation-v1-choices.md`.

Items to settle for v1 implementation (proposal):

- **Durable writes:** Persist state before advertising step completion; support crash recovery to last durable checkpoint.
- **Atomic revision:** Check-and-write transitions with safe retries (State Foundation R3).
- **Migration:** Repeatable, interruptible migration with rollback; per-work-item artifact files where needed ([D15](multiplayer-open-decisions.md#d15-migration-and-upgrades) ratified; full upgrade mechanism deferred).
- **Validation:** Strict ID formats; path confinement for artifact references.
- **Instantiation:** Exclude `.genesis/project/` in `instantiate.sh` (same pattern as `docs/design/` today) before writing committed project state there.
- **Trust:** Treat shared records as untrusted input; count only verifiable approvals toward governance state.

---

## Security and governance notes (constraints)

- Do not rely on autonomous routine execution for authorization until **D14** is settled (D12 accepted).
- Committed shared context never holds secrets; scan for secrets and private details before commit; authenticated approvals where governance requires.
- Autonomous mode may skip narrative at checkpoints but must **not** skip required approval or consent.
- **D14 OPEN** for `creator_id` and approvals.

---

## State Foundation v1: first implementation (proposal)

Per ChatGPT's State Foundation and **planning** reviews, Dec 30, 2026. Do not expand v1 into a full project-management system; do recognize the product planning layer in data and validation.

**In scope**

- **Versioned schemas** with required `schema_version` on project and work item records (local persistence first; shared-store rollback policy deferred).
- Stable epic, phase, story and work item references; optional parents; `work_item_type`; dependencies; backlog relationship and execution readiness.
- Independent state for **two local story work items** under **one epic** without cross-contamination.
- Deterministic transitions with State Foundation R5 gate hardening and **story eligibility** checks (D12 accepted).
- State-aware `status`, resume and next-story selection behavior.
- Legacy `.ai/context/run_config.json` compatibility.
- Workflow gate regression tests for R5 requirements.
- **v1 validation scenario:** Define one epic with two stories where story 2 depends on story 1; associate story 1 with work item and Capture; execute through Story Development; record completion; determine story 2 eligible only after story 1 completes; begin story 2 without overwriting story 1.

**Explicitly excluded**

- Distributed coordination and multi-writer shared revision merges.
- Multi-creator authorization (D14).
- Reconcile automation (D10 artifact and approval contract OPEN).
- Full ideation wizard, automatic backlog generation, advanced scheduling.
- GitHub App or coordination service.

**Optional follow-ons:** Machine-readable **next-actions** for native agents (D6 accepted); document **signaling, health and governed adaptation** parallels to Organism runtime in a later doc slice.

---

## Non-goals (this specification slice)

- Implementation code, commands, or workflows on `main`.
- Further ratification beyond D4 and Brian's Dec 30, 2026 acceptances recorded in `multiplayer-open-decisions.md`.
- Editing or closing issue #31.

---

## Document history

| Date | Change |
| ---- | ------ |
| 2026-12-30 | Initial State Foundation spec; D4 ratified |
| 2026-12-30 | Reconcile pause fields, checkpoint recovery, D7 secrets wording, diagram |
| 2026-12-30 | ChatGPT State Foundation review: R1-R5, reconciliation record, v1 scope, dual diagrams |
| 2026-12-30 | Planning feedback: Project Definition, A-D, D18, epic two-story v1, workflow diagram |
| 2026-12-30 | Brian accepted D6, D7, D10, D11, D12 and Project Definition stage; diagram and scenario alignment |
