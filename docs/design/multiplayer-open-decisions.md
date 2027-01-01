# Multiplayer Genesis open decisions

Register of decisions for multiplayer Genesis. **Ratified** and **accepted** decisions are binding as recorded in each section. Other recommendations are suggestions until Brian records a choice.

Review update: ChatGPT's review, accepted by Brian on Dec 30, 2026, reframed D1 and D4, updated several recommendations, added D10 to D17, and set a decision order. D1 is a Working direction with decision type mapping still OPEN. Brian ratified D4 on Dec 30, 2026 (see D4). Brian ratified D9 and D15 on Dec 30, 2026. Brian accepted the recorded recommendations for **D6, D10, D11, D12** on Dec 30, 2026 (see each section). Brian ratified **D3, D7, D8**, and **D18** (product planning mechanics) on Dec 31, 2026. Other decisions stay OPEN.

Related intake: `docs/design/multiplayer-intake.md`. Parent Capture: issue #31.

## Decision order

Order recommended by ChatGPT's review, accepted by Brian on Dec 30, 2026. ChatGPT placed D4 first because it has the largest effect on state, governance, migration, runtime and backward compatibility. Brian ratified D4 on Dec 30, 2026.

| Priority | Decision | Review recommendation |
|----------|----------|------------------------|
| 1 | D4 Architecture | Ratified: one internal model for one or more creators; collaboration optional in the experience. |
| 2 | D7 Shared context | Accepted Dec 30, 2026 (option d); exact layout OPEN. |
| 3 | D6 Agent relationship | Accepted Dec 30, 2026 (option a). |
| 4 | D1 Governance | Configurable authority by decision type; no universal approval model. |
| 5 | D5 Missing captures | Wait and identify missing required inputs; prevent unauthorized progression. |
| 6 | D8 Execution modes | Explain implications and allow safe switching at checkpoints without losing progress. |
| 7 | D2 Upstream contributions | Review required initially, with explicit authorization before external submission. |
| 8 | D3 Invocation | Adopt "Enter Genesis Mode" while keeping existing commands. |
| 9 | D9 Implementation ownership | Coding agent implements, independent agent reviews, creator authorizes material decisions. |

D10 to D17 were added by the review without a priority. Their place in this order is OPEN. D18 was added later by ChatGPT's planning feedback; its place is also OPEN.

---

## D1. Governance policy

**Status:** Working direction: (f). OPEN: which decision types map to which authority.

Who approves what, by decision type and impact.

**Options:**

(a) Unanimous approval for shared vision changes.

(b) Quorum.

(c) Delegated owners per area.

(d) Advisory input with one final owner.

(e) Leave unset until a real second creator joins.

(f) Authority set per decision type and impact, combining (a) to (d).

Reframe from ChatGPT's review, accepted by Brian on Dec 30, 2026: Unanimous, quorum, delegated and advisory governance can coexist in one project, chosen by the type and impact of each decision rather than one project wide setting. Example from the review: product vision changes need collective approval; domain decisions are delegated; contributors give advisory input; routine implementation proceeds autonomously.

**Recommendation** (ChatGPT's review, accepted by Brian on Dec 30, 2026): (f), configurable authority by decision type, with no universal approval model. Earlier recommendation (e) is superseded. Which decision types map to which authority stays OPEN.

---

## D2. Upstream contribution mode

**Status:** OPEN

How learnings reach the originating Genesis repo.

**Options:**

(a) Disabled.

(b) Review required: a pull request is prepared and a person approves sending it.

(c) Autonomous within set bounds.

**Recommendation** (ChatGPT's review, accepted by Brian on Dec 30, 2026): (b) Review required initially, with explicit authorization before any external submission. This matches the earlier recommendation.

---

## D3. Invocation phrase

**Status:** RATIFIED (Brian, Dec 31, 2026): (a).

How a collaborator enters genesis mode in their agent.

**Options:**

(a) "Enter Genesis Mode".

(b) Reuse existing commands such as `/genesis_run`.

(c) Decide after trying guided flows.

**Decision** (ratified by Brian on Dec 31, 2026): Adopt **Enter Genesis Mode** as the single guided entry (`node scripts/genesis-state.js enter`). Every existing command and script keeps working unchanged.

**Narrow exception** (ratified by Brian on Dec 31, 2026, enforced in Project Definition v1): only `backlog approve` and `approve-start` require an explicit `--confirm human` flag. All other commands are unchanged. `start-story` consumes the recorded start approval and does not take `--confirm`.

**Prior recommendation** (ChatGPT's review, accepted by Brian on Dec 30, 2026): (a).

---

## D4. Architecture for one or more creators

**Status:** Ratified by Brian on Dec 30, 2026: (c).

How single creator and multi creator projects relate. ChatGPT's review, accepted by Brian on Dec 30, 2026, found the earlier choice between a unified model and an optional layer was a false choice. That review recommended (c) as a Working direction pending ratification; Brian ratified it on Dec 30, 2026.

**Options:**

(a) Unified model: one creator is a collective of one. (earlier framing)

(b) Optional layer on top of unchanged single creator. (earlier framing)

(c) One internal architecture supporting one to N creators, with collaboration optional in the experience and existing single creator workflows kept familiar. Backward compatibility does not need two architectures.

**Decision** (ratified by Brian on Dec 30, 2026): Genesis will use one internal architecture supporting one or more creators, while preserving existing single-creator workflows, minimizing interaction overhead and providing a safe upgrade path for existing projects.

Ratifying this establishes an architectural constraint without prematurely selecting a storage technology, runtime implementation or collaboration mechanism.

**Prior recommendation** (ChatGPT's review, accepted by Brian on Dec 30, 2026): (c). Earlier recommendation (b) is superseded.

### Dependency phases (proposal)

ChatGPT's Dec 30, 2026 guidance proposed grouping the other decisions by dependency rather than deciding everything upfront. The phases are a planning proposal. D4, D9 and D15 are ratified; D6, D7, D10, D11 and D12 are accepted with OPEN items noted in each section.

| Phase | Decisions | Focus |
| ----- | --------- | ----- |
| 1 | D4 | Foundational architecture |
| 2 | D7, D11, D6, D12 | State, context and runtime boundaries |
| 3 | D14, D1, D5, D10 | Identity, governance and reconciliation |
| 4 | D3, D8 | Conversational experience and execution modes |
| 5 | D13 | Concurrent development |
| 6 | D15, D17 | Migration and cross-agent compatibility |
| 7 | D2, D16 | Collective learning and upstream evolution |

Migration and compatibility requirements should inform every phase, even though their full implementation comes later. D9, implementation and review ownership, applies throughout. D18 was added later by ChatGPT's planning feedback; its place is also OPEN.

---

## D5. Missing captures

**Status:** OPEN

What happens when not every expected creator has filed a capture.

**Options:**

(a) Wait and list who is missing.

(b) Fail.

(c) Proceed with whoever submitted.

**Recommendation** (ChatGPT's review, accepted by Brian on Dec 30, 2026): (a) wait and identify missing required inputs, and prevent unauthorized progression. Pending D1.

---

## D6. Native agent relationship

**Status:** Accepted by Brian on Dec 30, 2026: (a).

Whether the coding agent talks to Genesis or becomes Genesis.

**Options:**

(a) The agent talks to Genesis.

(b) The agent becomes Genesis.

**Decision** (accepted by Brian on Dec 30, 2026): The native coding agent is the conversational interface; Genesis is the governing protocol with enforceable runtime contracts. Different native agents may share the same state and rules; agents should not infer workflow position from arbitrary files when Genesis can return deterministic state and permitted next actions. The agent also guides project ideation and backlog development, not only the nine-step story loop.

**Prior recommendation** (ChatGPT's review, Dec 30, 2026): Option (a). Brian named both options in turn 18.

---

## D7. Where shared project context lives

**Status:** RATIFIED (Brian, Dec 31, 2026): (d) with layout under `.genesis/project/`. **OPEN:** any extra paths multiplayer needs beyond the v1 Project Definition folders.

Where durable multi creator project context is stored in the repo.

**Options:**

(a) Extend `.genome/` (turn 15 illustration).

(b) A committed area beside `.ai/context/`.

(c) Decide during state design.

(d) Versioned authoritative project context, separate from private local context and from framework Genome configuration.

**Decision** (accepted by Brian on Dec 30, 2026): Versioned authoritative project context, separate from private local context and framework Genome configuration. Use explicit separation: **`.genome/`** framework blueprint and Organism configuration; **`.genesis/project/`** versioned project identity, approved intent, governance, and shared work state; **`.ai/context/`** private working context and local artifacts. Shared storage holds sufficient context for collaboration, not unlimited accumulation, and includes approved product vision, roadmap, epics, phases, stories and dependencies when product planning is in use. Secrets are never stored in committed shared context; content is scanned for secrets and private details before commit.

**Prior recommendation** (ChatGPT's review, Dec 30, 2026): Option (d).

---

## D8. Switching between interactive and autonomous

**Status:** RATIFIED (Brian, Dec 31, 2026): (a) with enforceable safe checkpoints in the state CLI.

How much to explain the mode choice and whether users can switch mid run.

R3 (intake) records that creators must understand mode implications and whether they can switch (ChatGPT's review, accepted by Brian on Dec 30, 2026). The mechanics stay OPEN here.

**Options:**

(a) Explain implications at the choice and allow switching at checkpoints.

(b) Keep today's behavior.

**Decision** (ratified by Brian on Dec 31, 2026): Switching in either direction is allowed only at **safe checkpoints** enforced by `mode switch` (refused during `execute_plan` or while a QA test run is in progress). Completed steps are kept, and no approval is skipped.

**Safe checkpoint (v1):** the work item is not halted, is not in `execute_plan`, and has no QA test run in progress.

**Prior recommendation** (ChatGPT's review, accepted by Brian on Dec 30, 2026): (a).

---

## D9. Who builds and reviews later slices

**Status:** RATIFIED (Brian, Dec 30, 2026)

Division of design, implementation, and review work after this intake slice.

**Options:**

(a) Same split as this intake: the implementation agent builds and ChatGPT reviews.

(b) ChatGPT takes on more of the design work.

(c) The implementation agent handles both design and implementation.

(d) Coding agent implements, an independent agent reviews, and the creator authorizes material decisions.

**Decision** (ratified by Brian on Dec 30, 2026): Option (d). The coding agent implements, an independent agent reviews, and Brian authorizes material decisions.

**Prior recommendation** (ChatGPT's review, accepted by Brian on Dec 30, 2026): (d). Earlier recommendation (a) is superseded. Brian left this open in turn 29.

---

D10 to D17 were added by ChatGPT's review, accepted by Brian on Dec 30, 2026.

## D10. Capture and Reconcile contract

**Status:** Accepted by Brian on Dec 30, 2026 (Reconcile placement and recovery model). **OPEN:** artifact and approval contract.

Defines how individual captures become approved collective intent.

**Decision** (accepted by Brian on Dec 30, 2026): Reconcile is callable from any of the nine engineering steps and during **Project Definition**; optional **initial** Reconcile between Capture and Explore when collective intent is needed; independent of routine checkpoints; outcomes are **resume** or **revisit** the earliest affected checkpoint with downstream invalidation; use a durable **reconciliation record** instead of pause flags. Reconciliation also applies to product vision, epic scope, priorities and roadmap changes, and must identify affected epics, stories, captures and active plans when approved product decisions change.

**OPEN:** Artifact and approval contract for how captures become approved collective intent.

**Options (artifact and approval contract only):** To be compared during design.

**Prior recommendation** (ChatGPT's review, Dec 30, 2026): Endorse Reconcile placement in principle as above.

Related: R1 (intake), `docs/design/genesis-state-foundation.md`.

---

## D11. Authoritative state management

**Status:** Accepted by Brian on Dec 30, 2026.

Determines how distributed agents maintain consistent state and prevent race conditions.

**Decision** (accepted by Brian on Dec 30, 2026): The orchestrator is the canonical **transition interface**, but checkout-local writes alone do not establish distributed authority. Use **local persistence** for individual development, **versioned shared persistence** for collaboration, **one transition contract** across both, and **explicit concurrency guarantees** (accept one revision advance, reject stale writes, refresh and retry) before enabling distributed writes. Authoritative state includes **backlog readiness** and **dependency state**, not only per-story workflow progression. This preserves D4 without an always-on server.

**Prior recommendation** (ChatGPT's review, Dec 30, 2026): As above.

Related: R2 (intake), D7. Details in `docs/design/genesis-state-foundation.md` (State Foundation R3).

---

## D12. Runtime enforcement boundary

**Status:** Accepted by Brian on Dec 30, 2026. Identity and authorization enforcement remains tied to **D14** (open).

Defines what agents decide versus what deterministic code enforces.

**Decision** (accepted by Brian on Dec 30, 2026): **Agents handle:** understanding intent, exploring possibilities, recommending decisions, identifying semantic conflicts, generating implementation, explaining outcomes. **Genesis enforces:** valid state transitions, required artifacts, approval requirements, identity and authorization (when D14 is settled), revision consistency, audit and validation gates, and **story eligibility** plus **dependency checks** for backlog execution. Only the authorized transition mechanism clears a governance block. Distinguish **workflow orchestrator** (`scripts/genesis-run.js`) from **Organism runtime** (`lib/`, `.genome/`); do not merge responsibilities. Skipping explanations must not skip approval or consent. Autonomous routine work must not rely on authorization until **D14** is settled.

**Prior recommendation** (ChatGPT's review, Dec 30, 2026): Expand deterministic enforcement as above.

Related: R6 (intake), D6. Gate hardening requirements: `docs/design/genesis-state-foundation.md` (State Foundation R5).

---

## D13. Concurrent development

**Status:** OPEN

Defines ownership, dependencies, collision handling and integration gates.

**Options:** To be compared during design.

**Recommendation:** None yet. ChatGPT's review added this decision without recommending an answer.

Related: A10.

---

## D14. Identity and authorization

**Status:** OPEN

Prevents agents from impersonating creators or granting themselves authority.

**Options:** To be compared during design.

**Recommendation:** None yet. ChatGPT's review added this decision without recommending an answer.

Related: D1.

---

## D15. Migration and upgrades

**Status:** RATIFIED (Brian, Dec 30, 2026)

Determines how existing Genesis installations safely adopt new capabilities.

**Decision** (ratified by Brian on Dec 30, 2026): Upgrades and migrations must be **non-destructive**, **repeatable**, and **recoverable**. State Foundation v1 ships explicit `migrate` / `migrate rollback` tooling only; a full automatic upgrade mechanism remains deferred.

**Options for the deferred upgrade mechanism:** To be compared during design.

**Prior recommendation:** None yet for the full upgrade mechanism. ChatGPT's review added this decision without recommending an answer for automation scope.

Related: R4 (intake).

---

## D16. Collective learning lifecycle

**Status:** OPEN

Defines how observations become validated improvements and how those improvements flow downstream.

**Options:** To be compared during design.

**Recommendation:** None yet. ChatGPT's review added this decision without recommending an answer.

Related: A7, A8, A9, D2.

---

## D17. Compatibility and conformance

**Status:** OPEN

Ensures different coding agents consistently follow Genesis.

**Options:** To be compared during design.

**Recommendation:** None yet. ChatGPT's review added this decision without recommending an answer.

Related: A5.

---

## D18. Product planning and work decomposition

**Status:** RATIFIED (Brian, Dec 31, 2026): epics and phases organize work; stories are executable work items; the backlog is approved and versioned before story development proceeds.

Establishes the relationship between ideation, product definition, epics, phases, stories, work items and their execution.

**Options:** To be compared during design.

**Decision** (ratified by Brian on Dec 31, 2026):

- **Project Definition** artifacts live under `.genesis/project/definition/` (vision, requirements, architecture, roadmap) and `.genesis/project/planning/` (epics and phases).
- Backlog rows reference existing work items by `work_item_id`, with priority and acceptance criteria. Epic, phase, and dependencies come from the planning spec (`planning apply`) and are stored on each work item.
- **Backlog approval** is a separate local record tied to an exact `backlog.json` revision; changes invalidate prior backlog approval before stories become eligible.
- **Story Development** remains the existing nine-step workflow, one story at a time, using prior story start approvals and eligibility rules.

**Deferred:** full wizard automation, authenticated approvals (D14), Reconcile automation (D10 artifact contract), multiplayer concurrency (D13).

**Prior recommendation** (ChatGPT's planning feedback, Dec 30, 2026): Also formalize Story Development and treat stories as work items with epics and phases as grouping only. See `docs/design/genesis-state-foundation.md` sections A to D.

Related: A14, `docs/backlog.md` (existing dependency-ordered epic example in this repo).
