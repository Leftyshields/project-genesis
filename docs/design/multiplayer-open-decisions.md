# Multiplayer Genesis open decisions

Register of decisions for multiplayer Genesis. Recommendations below are suggestions only. None are requirements until Brian chooses and records a decision.

Review update: ChatGPT's review, accepted by Brian on Dec 30, 2026, reframed D1 and D4, updated several recommendations, added D10 to D17, and set a decision order. D1 is a Working direction with decision type mapping still OPEN. That review initially recorded D4 as a Working direction pending ratification; Brian ratified D4 on Dec 30, 2026 (see D4). Other recommendations remain suggestions, and other decisions stay OPEN until Brian records a choice.

Related intake: `docs/design/multiplayer-intake.md`. Parent Capture: issue #31.

## Decision order

Order recommended by ChatGPT's review, accepted by Brian on Dec 30, 2026. ChatGPT placed D4 first because it has the largest effect on state, governance, migration, runtime and backward compatibility. Brian ratified D4 on Dec 30, 2026.

| Priority | Decision | Review recommendation |
|----------|----------|------------------------|
| 1 | D4 Architecture | Ratified: one internal model for one or more creators; collaboration optional in the experience. |
| 2 | D7 Shared context | Versioned authoritative project context, separate from private local context and framework Genome configuration. |
| 3 | D6 Agent relationship | Native agent as conversational interface; Genesis as governing protocol with enforceable runtime contracts. |
| 4 | D1 Governance | Configurable authority by decision type; no universal approval model. |
| 5 | D5 Missing captures | Wait and identify missing required inputs; prevent unauthorized progression. |
| 6 | D8 Execution modes | Explain implications and allow safe switching at checkpoints without losing progress. |
| 7 | D2 Upstream contributions | Review required initially, with explicit authorization before external submission. |
| 8 | D3 Invocation | Adopt "Enter Genesis Mode" while keeping existing commands. |
| 9 | D9 Implementation ownership | Coding agent implements, independent agent reviews, creator authorizes material decisions. |

D10 to D17 were added by the review without a priority. Their place in this order is OPEN.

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

**Status:** OPEN

How a collaborator enters genesis mode in their agent.

**Options:**

(a) "Enter Genesis Mode".

(b) Reuse existing commands such as `/genesis_run`.

(c) Decide after trying guided flows.

**Recommendation** (ChatGPT's review, accepted by Brian on Dec 30, 2026): (a) adopt "Enter Genesis Mode" while keeping existing commands working. Earlier recommendation (c) is superseded. Brian has not chosen the phrase himself; this is review feedback.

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

ChatGPT's Dec 30, 2026 guidance proposed grouping the other decisions by dependency rather than deciding everything upfront. The phases are a planning proposal; only D4 is ratified here.

| Phase | Decisions | Focus |
| ----- | --------- | ----- |
| 1 | D4 | Foundational architecture |
| 2 | D7, D11, D6, D12 | State, context and runtime boundaries |
| 3 | D14, D1, D5, D10 | Identity, governance and reconciliation |
| 4 | D3, D8 | Conversational experience and execution modes |
| 5 | D13 | Concurrent development |
| 6 | D15, D17 | Migration and cross-agent compatibility |
| 7 | D2, D16 | Collective learning and upstream evolution |

Migration and compatibility requirements should inform every phase, even though their full implementation comes later. D9, implementation and review ownership, applies throughout.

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

**Status:** OPEN

Whether the coding agent talks to Genesis or becomes Genesis.

**Options:**

(a) The agent talks to Genesis.

(b) The agent becomes Genesis.

**Recommendation** (ChatGPT's review, accepted by Brian on Dec 30, 2026): (a) the native agent is the conversational interface, and Genesis is the governing protocol with enforceable runtime contracts. Brian named both options in turn 18.

**State Foundation proposal** (OPEN; see `docs/design/genesis-state-foundation.md`): Agents produce and edit artifacts via commands; only the orchestrator (`scripts/genesis-run.js` or successor) records step completion. Agents must not treat chat agreement as gate passage.

---

## D7. Where shared project context lives

**Status:** OPEN

Where durable multi creator project context is stored in the repo.

**Options:**

(a) Extend `.genome/` (turn 15 illustration).

(b) A committed area beside `.ai/context/`.

(c) Decide during state design.

(d) Versioned authoritative project context, separate from private local context and from framework Genome configuration.

**Recommendation** (ChatGPT's review, accepted by Brian on Dec 30, 2026): (d). Earlier recommendation (c) is superseded. The exact location and layout stay OPEN.

**State Foundation proposal** (OPEN; see `docs/design/genesis-state-foundation.md`): Committed lifecycle and intent under a new path such as `.genesis/project/` (name OPEN); `.ai/context/` stays private and gitignored; `.genome/` stays framework configuration only. Secrets are never stored in committed shared context; content is scanned for secrets and private details before commit.

---

## D8. Switching between interactive and autonomous

**Status:** OPEN

How much to explain the mode choice and whether users can switch mid run.

R3 records that creators must understand mode implications and whether they can switch (ChatGPT's review, accepted by Brian on Dec 30, 2026). The mechanics stay OPEN here.

**Options:**

(a) Explain implications at the choice and allow switching at checkpoints.

(b) Keep today's behavior.

**Recommendation** (ChatGPT's review, accepted by Brian on Dec 30, 2026): (a) explain implications and allow safe switching at checkpoints without losing progress. On `main`, `init --autonomous` upgrades interactive to autonomous and preserves completed steps. Downgrading autonomous to interactive is rejected by `scripts/genesis-run.js`; starting fresh or downgrading requires deleting `.ai/context/run_config.json` per `.cursor/commands/genesis_run.md`.

---

## D9. Who builds and reviews later slices

**Status:** OPEN

Division of design, implementation, and review work after this intake slice.

**Options:**

(a) Same split as this intake: the implementation agent builds and ChatGPT reviews.

(b) ChatGPT takes on more of the design work.

(c) The implementation agent handles both design and implementation.

(d) Coding agent implements, an independent agent reviews, and the creator authorizes material decisions.

**Recommendation** (ChatGPT's review, accepted by Brian on Dec 30, 2026): (d). Earlier recommendation (a) is superseded. Brian left this open in turn 29.

---

D10 to D17 were added by ChatGPT's review, accepted by Brian on Dec 30, 2026.

## D10. Capture and Reconcile contract

**Status:** OPEN

Defines how individual captures become approved collective intent.

**Options:** To be compared during design.

**Recommendation:** None yet. ChatGPT's review added this decision without recommending an answer.

Related: R1.

**State Foundation input** (OPEN; see Reconcile section in `docs/design/genesis-state-foundation.md`): ChatGPT guidance on Dec 30, 2026 distinguishes Checkpoint from Reconcile; initial Reconcile between Capture and Explore when collective intent is needed; callable from any of the nine steps; independent of routine checkpoints; autonomous mode never bypasses required governance; solo creator may use the same mechanism when contradicting approved intent. Artifact and approval contract still OPEN.

---

## D11. Authoritative state management

**Status:** OPEN

Determines how distributed agents maintain consistent state and prevent race conditions.

**Options:** To be compared during design.

**Recommendation:** None yet. ChatGPT's review added this decision without recommending an answer.

Related: R2, D7.

**State Foundation proposal** (OPEN; see `docs/design/genesis-state-foundation.md`): The genesis orchestrator remains the single writer for step transitions; agents invoke `step-complete` / `halt`. Committed state uses versioning (details OPEN) so conflicting writes fail gates instead of silently overwriting.

---

## D12. Runtime enforcement boundary

**Status:** OPEN

Defines what agents decide versus what deterministic code enforces.

**Options:** To be compared during design.

**Recommendation:** None yet. ChatGPT's review added this decision without recommending an answer.

Related: R6, D6.

**State Foundation proposal** (OPEN; see `docs/design/genesis-state-foundation.md`): Code enforces order, artifacts, issue ID match, halt, and mode rules; agents handle content. Settle D12 with D14 before autonomous routine work depends on authorization. Skipping explanations must not skip approval or consent.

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

**Status:** OPEN

Determines how existing Genesis installations safely adopt new capabilities.

**Options:** To be compared during design.

**Recommendation:** None yet. ChatGPT's review added this decision without recommending an answer.

Related: R4.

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
