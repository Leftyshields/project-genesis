# Multiplayer Genesis design intake

This record holds design input for **multiplayer Genesis** (multi creator mode and collective evolution). It separates statements Brian agreed to (with turn numbers from the December 2026 intake capture) from proposals that ChatGPT offered but Brian did not choose. It maps those elements onto files that already exist in this repository and points to open decisions in `docs/design/multiplayer-open-decisions.md`.

Nothing in this document authorizes implementation. Apart from keeping `docs/design/` out of `instantiate.sh`, runtime behavior, commands, schemas, and workflows on `main` are unchanged.

**Parent Capture:** GitHub issue [#31](https://github.com/Leftyshields/project-genesis/issues/31), *EPH-20261229-MC01: Multiplayer Genesis, Multi-Creator Mode and Collective Evolution*. The next Genesis run on that issue should treat this intake file and the open decisions register as Explore / Design inputs. Where this record and issue #31 disagree on what Brian agreed to, this record follows Brian's own turns.

## Review update

> On December 30, 2026, ChatGPT reviewed this PR at `f21a079`, and Brian accepted all of that feedback. Changes from the review are marked "ChatGPT's review, accepted by Brian on Dec 30, 2026". Those marks record acceptance of review feedback, not earlier agreement in the intake conversation. D1 records the review's direction as a Working direction. Brian ratified **D4** on Dec 30, 2026. Brian accepted the recommendations for **D6, D7, D10, D11, D12** and the **Project Definition** stage of **D18** on the same date (see `multiplayer-open-decisions.md`). Other decisions stay OPEN.

## Classification

These four categories come from ChatGPT's review, accepted by Brian on Dec 30, 2026:

| Category | Meaning |
|----------|---------|
| Agreed requirement | Explicit creator direction. |
| Working direction | Strongly supported but not formally ratified. |
| Open decision | Requires a creator decision. |
| Proposed solution | An implementation approach to evaluate. |

The label **Proposed, not decided by Brian** (Proposed solution) remains the display text for Proposed solution items below.

## Agreement record

Rule: a statement counts as Brian's only when his own message says it. A question, a request for a walkthrough, "Great.", "Good.", or silence is not agreement to the design that followed.

Per ChatGPT's review, accepted by Brian on Dec 30, 2026, a question can still introduce a requirement or a working direction even when the implementation stays undecided. Those items are listed in the reclassification table below.

| ID | Category | Recorded wording (verbatim when quoted; labeled otherwise) | Turn | What it covers | What it does not cover |
|----|----------|---------------------------|------|----------------|-------------------------|
| A1 | Agreed requirement | "I want to extend the capabilities to make it a multi-player architecture." | 2 | Goal: Genesis supports collaboration between people. | Any architecture for it. |
| A2 | Agreed requirement | "I'm trying to ground the collab using the existing workflows" | 9 | Direction: build collaboration on the existing Genesis workflows. | Capture Issues as the input. Brian asked "Would the inputs be capture issue?" and never confirmed the answer. Reclassified as a Working direction by ChatGPT's review, accepted by Brian on Dec 30, 2026 (see R1). |
| A3 | Agreed requirement | "I like it. If we do this, how would genesis change?" | 16 | Qualified liking of the turn 15 answer: keep authoritative project context in the repo, separate from conversation history. | The illustrative `.genome/` layout in turn 15, and the unified architecture ChatGPT proposed in reply. "If we do this" is conditional. Storage boundaries accepted (D7); exact layout stays open. |
| A4 | Agreed requirement | "It would need to have clear and simple instructions at each human input stage. Ideally genesis would guide that somehow. I want to avoid a lot of complicated steps that require a lot of reading and pre-planning. Think of a wizard-based process." | 17 | Requirement: simple, guided, wizard based instructions at every human input stage. | The Genesis Guide design, its prompt questions, or the "how involved" choice Brian objected to in turn 18. |
| A5 | Agreed requirement | "This all should be done with their native agents. As Brian I will converse with grok build and it should guide me through process. It talks to genesis. Or it becomes genesis" | 18 | Requirement: the experience runs inside each person's own coding agent; **accepted (D6):** native agent as conversational interface and Genesis as governing protocol. | Enforcement mechanics beyond D6/D12 acceptance. He named both options in turn 18 before D6 was accepted. |
| A6 | Agreed requirement | "the onboarding process needs to be clear and easy to understand." | 21 | Requirement: clear, easy onboarding for new collaborators. | The four step onboarding or progressive learning design. |
| A7 | Agreed requirement | "Also build reflection into that stage where you are focusing on the interactions with each user and adapt for easier process improvements based on friction, ease of use, etc" | 22 | Requirement: reflect on interactions with each user and adapt to reduce friction. | The signal list, the three adaptation levels, or the improvement loop. |
| A8 | Agreed requirement | "The learnings should remain on local and also commit back up to the main project to improve for future users. Then again for the main genesis repo at its origination outside of the embedded project. It should learn from the collective." | 23 | Requirement: learnings stay local, and also flow to the project and to the originating Genesis repo. | "Collective Reflect" as a name, promotion mechanics, safeguards. |
| A9 | Agreed requirement | "Genesis should report back up to its originating repo as pull requests" | 24 | Requirement: upstream reporting happens through pull requests. | Disabled, Review required, Autonomous, any default, and "no telemetry". |
| A10 | Agreed requirement | "Great let's add all that. And design concurrent development process next." | 26 | Scope: the nine gaps ChatGPT listed in turn 25 are in scope (concurrent execution, decision deadlocks, creator lifecycle, shared project awareness, framework version management, cross agent consistency, recovery and continuity, measuring self improvement, testing Genesis itself). | Any solution for them, including the concurrent design written after this message. |
| A11 | Agreed requirement | "Good. Consistency with the original vision is what I want." | 28 | Constraint: stay consistent with the original Genesis vision. | The five contracts or "state first". |
| A12 | Agreed requirement | Quoted: "There's something particularly fitting about using Genesis to build the next generation of Genesis." then "This ^^" | 30 | Endorses using Genesis to build the next Genesis. | The five stage adoption plan that followed. |
| A13 | Agreed requirement | "Okay let's do it" | 31 | Starts the effort to use Genesis to build the next Genesis. | Issue #31 contents, the eight milestone roadmap and the suggested instruction, which all came after it. It directly followed the turn 30 five stage plan, so whether Brian adopted each later stage is ambiguous; treat those stages as proposed until Brian confirms. D1 records governance as a Working direction with decision type mapping still OPEN per ChatGPT's review, accepted by Brian on Dec 30, 2026; upstream contribution mode (D2) stays open. |
| A14 | Agreed requirement | (paraphrase of dictated intent, Dec 30, 2026) | None | Genesis should support taking an idea through ideation and full project specification as epics, phases and stories, then developing those stories one after another in order. | Exact workflow mechanics, schemas and automation; see D18 and `genesis-state-foundation.md` (ChatGPT planning feedback, Dec 30, 2026). |

### Requested or asked

Brian's questions are listed here with the category each now carries:

| Turn | Request (summary) | Category now | Source |
|------|-------------------|--------------|--------|
| 3 | Whether the framework could extend for multi creator mode on top of existing single creator. | Architecture ratified in D4 (Brian, Dec 30, 2026) | ChatGPT's review, accepted by Brian on Dec 30, 2026 |
| 4 | How to facilitate vision differences. | Unchanged: question asking how to facilitate vision differences; the method stays a Proposed solution | Not reclassified by the review |
| 5, 6, 7, 11 | Walkthroughs (two creator scenario, discussion and approval, GitHub flow, instantiation). | Proposed solution (walkthroughs requested) | Unchanged |
| 9 (Capture Issues) | Whether the inputs would be Capture Issues. | Working direction (R1) | ChatGPT's review, accepted by Brian on Dec 30, 2026 |
| 12 | Whether Genesis detects missing captures, how many collaborators are possible, whether a whole team could work on this. | Working direction (D1); Open decision (D5) | Working direction (D1) per ChatGPT's review, accepted by Brian on Dec 30, 2026 (decision type mapping still OPEN). D5 unchanged. |
| 13 | Whether plan, build and validate would run in autonomous mode. | Proposed solution | Unchanged |
| 14 | What happens after day 0 when new requirements arrive. "That covers day 0" does not approve earlier turns. | Unchanged: question about later requirements; routing stays a Proposed solution | Not reclassified by the review |
| 15 | Whether day 0 and day 2 context would become context files in the repo. | Agreed requirement via A3 (shared repo context) | Already recorded in A3 |
| 16 | Whether single contributor mode must fit the new system and whether an existing project could upgrade to multi contributor. | Agreed requirement: existing projects can be upgraded to collaboration (R4); architecture ratified in D4 (Brian, Dec 30, 2026) | ChatGPT's review, accepted by Brian on Dec 30, 2026 |
| 18 | Concern that "how involved" is an important decision users may not understand, including whether they can switch modes. | Agreed requirement: creators must understand mode implications and whether modes can switch (R3); switching mechanics stay Open decision (D8) | ChatGPT's review, accepted by Brian on Dec 30, 2026 |
| 19 | What instantiation language would put the agent into genesis mode. | D3 ratified by Brian on Dec 31, 2026: Enter Genesis Mode (`enter`), with a narrow `--confirm human` exception for backlog and start approvals. Shipped in PR #38. | Unchanged |
| 20 | Whether the agent should know process position and offer options (stated as questions). | Agreed requirement: state awareness across greenfield, mid process resume and Day 2 (R2) | ChatGPT's review, accepted by Brian on Dec 30, 2026 |
| 27 | Whether Genesis would require a runtime for all of this. | Agreed requirement via A11: consistency with the original runtime vision (R6); runtime enforcement boundary accepted (D12) | ChatGPT's review, accepted by Brian on Dec 30, 2026 |
| 29 | Whether the design work could stay in the current tool or should hand off to another agent. | Ratified (D9): the coding agent implements, an independent agent reviews, and Brian authorizes material decisions. | ChatGPT's review, accepted by Brian on Dec 30, 2026 |

### Reclassified items

Reclassifications from ChatGPT's review, accepted by Brian on Dec 30, 2026:

| ID | Item | New category | Intake turns | Note |
|----|------|--------------|--------------|------|
| R1 | Capture Issues as the foundation for collaboration | Working direction | 9, 10 | Reconcile placement accepted (D10); the artifact and approval contract stays open. |
| R2 | State awareness: the agent knows where the process is and offers options for greenfield, mid process resume and Day 2 | Agreed requirement | 20 | State authority model accepted (D11). |
| R3 | Creators understand the implications of execution modes and whether they can switch | Agreed requirement | 18 | Switching mechanics stay open (D8). |
| R4 | Existing projects can be upgraded to allow collaboration | Agreed requirement | 16 | D15 ratified: migrations are non-destructive, repeatable and recoverable; the full upgrade mechanism is deferred. |
| R5 | Shared repository context, separate from conversation history | Agreed requirement | 15, 16 | Already A3. Storage boundaries accepted (D7); exact layout stays open. |
| R6 | Consistency with the original runtime vision | Agreed requirement | 27, 28 | Already A11. Runtime enforcement boundary accepted (D12). |

## Proposed, not decided by Brian

Items below are **Proposed, not decided by Brian** (Proposed solution) unless labeled **Accepted** or **Ratified** (intake turn in parentheses).

- **Proposed, not decided by Brian:** Creator Collective as an optional layer, single creator as default (turns 3, 7); later, one creator as a collective of one (turn 16).
- **Ratified (D4, Brian Dec 30, 2026):** one internal architecture for one or more creators, with collaboration optional in the experience, preserving familiar single-creator workflows and a safe upgrade path.
- **Proposed, not decided by Brian:** AI as neutral facilitator; three levels of agreement (turn 4).
- **Proposed, not decided by Brian:** Decision Room and Decision Issue; web, CLI and GitHub interfaces (turn 6).
- **Proposed, not decided by Brian:** Versioned consensus, where a change invalidates earlier approvals (turns 6, 7, 11).
- **Proposed, not decided by Brian:** GitHub as the first collaboration adapter, and a dedicated GitHub App (turns 6, 7, 10).
- **Proposed, not decided by Brian:** Two creator policy of equal creators (turns 5, 7); Unanimous, Quorum, Delegated, Advisory (turn 12); roles Creator, Contributor, Implementer (turn 12). D1 now records ChatGPT's review direction that governance can depend on decision type. D1 records this as a Working direction; the mapping of decision types to authority stays OPEN.
- **Proposed, not decided by Brian:** Day 2 routing: consensus at inception, delegation during execution, reconciliation by exception (turn 14).
- **Proposed, not decided by Brian:** Individual and collective captures as GitHub Issues and Join workflows (turns 8 to 11).
- **Accepted (D10, Brian Dec 30, 2026):** Reconcile placement and recovery model; the artifact and approval contract stays open.
- **Proposed, not decided by Brian:** Capture Readiness Gate that waits instead of failing (turn 12).
- **Proposed, not decided by Brian:** Autonomous Mode as separate from creator count (turn 13).
- **Proposed, not decided by Brian:** Illustrative `.genome/` layout and three knowledge types (turn 15).
- **Accepted (D7, Brian Dec 30, 2026):** Versioned authoritative project context in the repo, separate from private local context and framework Genome configuration; exact committed layout stays OPEN.
- Reversible migration of existing projects (turn 16) is covered by D15 (ratified).
- **Proposed, not decided by Brian:** Genesis Guide, progressive disclosure (turn 17).
- **Accepted (D6, Brian Dec 30, 2026):** Native agent as conversational interface; Genesis as governing protocol with enforceable runtime contracts.
- **Proposed, not decided by Brian:** "Enter Genesis Mode", its variants, "Exit Genesis Mode", bootstrap files (turns 19 to 21, 26, 31).
- **Proposed, not decided by Brian:** Separate project and work item state (turn 20); four step onboarding (turn 21).
- **Proposed, not decided by Brian:** Collective Reflect, three learning levels, safeguards (turns 22, 23).
- **Proposed, not decided by Brian:** Upstream contribution modes and a default of Disabled for some projects (turn 24).
- **Proposed, not decided by Brian:** Concurrent design: claims, leases, isolated branches, collision detection, three levels of GREEN (turn 26).
- **Proposed, not decided by Brian:** Local runtime with no central server, three layers (turn 27); five contracts, state first (turn 28).
- **Proposed, not decided by Brian:** Division of work between ChatGPT and an implementation agent, and ChatGPT as reviewer (turn 29).
- **Proposed, not decided by Brian:** Five stage adoption plan (turn 30); keeping `.genome/` and `.ai/context/` separate, eight milestone roadmap, suggested instruction (turn 31).

## Where issue #31 overstates agreement

Issue #31 is a useful parent Capture, but it states many ChatGPT proposals as requirements. Later work must not treat them as settled.

| Issue #31 wording | Status from Brian's turns |
|-------------------|---------------------------|
| "One creator is the simplest case of N creators; do not fork the framework" under "Non-negotiable architectural intent" | Turn 16 did not ratify this wording. **Ratified in D4** (Brian, Dec 30, 2026): one internal architecture for one or more creators with optional collaboration. ChatGPT's review had recommended that as a Working direction pending ratification. |
| "One discoverable invocation: "Enter Genesis Mode."" | **Ratified by Brian on Dec 31, 2026** (D3, shipped in PR #38). `enter` is the single Enter Genesis Mode entry, and `backlog approve` and `approve-start` require `--confirm human`. The guided wizard is still deferred. |
| "Capture readiness gate ... Support unanimous, quorum, delegated and advisory participation" | **Proposed, not decided by Brian** (turn 12). D1 is a Working direction with decision type mapping still OPEN per ChatGPT's review, accepted by Brian on Dec 30, 2026; D5 is OPEN. |
| "Native agents ... deterministic runtime contracts govern identity, state, authorization, coordination and learning" | Native agents: agreed (A5). Agent versus Genesis boundary: **accepted (D6)**. The five contracts and collective learning scope: **Proposed, not decided by Brian** (turn 28). |
| "No mandatory central always-on server" | Consistent with ChatGPT's turn 27 answer, but Brian only asked whether a runtime was needed. Treat as **Proposed, not decided by Brian**. |
| "GitHub is the first collaboration adapter" | **Proposed, not decided by Brian** (turns 6, 7, 10). |
| "changes invalidate affected approvals"; "authenticated human approvals" | **Proposed, not decided by Brian** (turns 6, 7, 11). |
| "Support disabled, approval-required and explicitly delegated upstream submissions"; "Default deny external promotion" | **Proposed, not decided by Brian** (turn 24). Brian required pull requests (A9). Open decision D2. |
| "Reuse the current Capture Issue format" | Direction agreed (A2); the artifact choice was a question; Capture Issues are now a Working direction (R1), per ChatGPT's review, accepted by Brian on Dec 30, 2026. Reconcile placement accepted (D10); the artifact and approval contract stays open. |
| "Keep product requirements and mission separate from framework Genome configuration" | **Accepted (D7):** separate authoritative project context from framework Genome configuration. Exact storage layout stays OPEN (turn 31 repo inspection; aligns with `docs/PRODUCT_VS_GENOME_MISSION.md`). |
| "Genesis itself is the first reference project" | Dogfooding idea agreed (A12, A13). The adoption stages are **Proposed, not decided by Brian**. |
| Priority order "durable state/contracts and compatibility before conversational navigation" | **Proposed, not decided by Brian** (turn 28 and turn 31 roadmap). |

Issue #31 correctly states it is "not authorization to implement the whole architecture in one run". That restraint should remain.

## Original Genesis principles

ChatGPT's review, accepted by Brian on Dec 30, 2026, asks that multiplayer Genesis extend the principles of the original Genesis vision rather than become a generic workflow management system. This supports A11.

| Principle | Where it lives today |
|-----------|---------------------|
| Shared Genome | `.genome/`, `docs/GENOME_SCHEMA_REFERENCE.md` |
| Role specific expression of knowledge | `.genome/EXPRESSION_DERIVATION.md`, `.genome/expression_profiles/`, `scripts/derive-expression-profiles.js` |
| Signaling and health aggregation | `lib/signaling.js`, `lib/run.js` |
| Guardrails and bounded adaptation | `.genome/guardrails.md`, `lib/guardrails.js`, `.genome/repair_policy.md`, `lib/repair.js` |
| Learning and governed evolution | `.cursor/commands/postmortem.md` Path A and Path B, `.cursor/commands/reflection.md`, `.cursor/skills/reflect-learnings/SKILL.md`, `docs/INSTANTIATED_APP_FEEDBACK.md` |

Later design slices should state how each change extends these principles.

## Human experience acceptance criteria

Candidate acceptance criteria from ChatGPT's review, accepted by Brian on Dec 30, 2026. They make A4, A6, A7, R2 and R3 testable. They are not implemented or measured in this slice.

| # | Criterion (from the review) | Observable pass check (proposed) |
|---|----------------------------|----------------------------------|
| H1 | A new collaborator can join an existing project without reading documentation first. | In a scripted trial, a first time collaborator given only the project and their agent completes joining without opening docs or asking a person for help. |
| H2 | A creator can resume interrupted work without reconstructing conversation history. | After a run is stopped mid process and reopened in a fresh agent session, the agent states the current stage and next step, and the creator continues without pasting earlier conversation. |
| H3 | An experienced creator can bypass explanations they do not need. | Every explanatory step offers a skip or direct command, and skipping reaches the same result. |
| H4 | The agent explains why human input is required at each human input stage. | An audit of one full run finds a stated reason at every human input prompt. |
| H5 | Reflection identifies friction and measures whether later improvements reduce it. | Each recorded friction item has a measure, and a later run reports that measure again after the improvement. |
| H6 | Overarching: "A person unfamiliar with Genesis should be able to join an existing project, collaborate productively through their native agent and contribute to the evolution of Genesis without having to understand its internal architecture." | In an end to end trial, a person new to Genesis joins, completes one contribution and submits one improvement, all through their agent, without being asked about internal architecture. |

The pass checks are a Proposed solution added for this PR. ChatGPT's review gave the criteria but no measures. Sample sizes and time limits are set when the related slice is designed.

## Architecture sketch from the review

Proposed solution from ChatGPT's review, accepted by Brian on Dec 30, 2026 as review feedback. **D6, D7, D11 and D12** were accepted on Dec 30, 2026; **D16** stays open.

- Single creator and Creator Collective.
- Native coding agents: conversational guidance and reasoning.
- Genesis: one canonical lifecycle. Capture, Reconcile when needed, Plan, Build, Validate.
- Genome and project context: shared knowledge, constraints and contracts.
- Governed runtime: state, authority, coordination, validation.
- Collective Reflect: local learning, then project learning, then upstream pull requests.

How this sketch maps onto the existing nine step sequence is OPEN.

## Mapping onto existing Genesis files

Reuse means the existing file already does the job today. Extend means a later slice would add to it. New means no file exists yet. Apart from keeping `docs/design/` out of `instantiate.sh`, this intake slice only adds documentation; "extend" and "new" rows describe later work.

| Design element | Existing path | Fit | First slice action |
|----------------|---------------|-----|-------------------|
| Parent Capture for multiplayer Genesis | Issue #31; format in `.cursor/commands/capture_issue.md` | Reuse | Reference #31 from this doc. Do not edit the issue. |
| Ground collaboration in existing workflows (A2) | `.cursor/commands/workflow.md`, `.cursor/commands/genesis_run.md` | Reuse | Describe only. |
| Nine step lifecycle stays canonical (A11) | `.cursor/commands/genesis_run.md` (Nine-Step Sequence) | Reuse | State as a constraint. |
| Capture as the unit of intent | `.cursor/commands/capture_issue.md`; runtime file `.ai/context/last_capture.md` (see note) | Extend later | `last_capture.md` is one file per checkout; several creators' captures would overwrite each other. |
| Run state and checkpoints | `scripts/genesis-run.js`; runtime `.ai/context/run_config.json` | Extend later | State is single run and local. `.ai/context/` is gitignored (see `.gitignore`). |
| State awareness (R2) | `scripts/genesis-run.js`; runtime `.ai/context/run_config.json` | Extend later | `status` reports the next incomplete step for one local run. |
| Decision history | `.cursor/skills/decision-trail/SKILL.md`; runtime `.ai/context/decisions.tsv` | Extend later | Candidate home for shared decision records. |
| Authoritative context in the repo (A3) | `docs/PRODUCT_VS_GENOME_MISSION.md`, `.genome/mission.md`, `docs/GENOME_SCHEMA_REFERENCE.md` | Accepted (D7) | See the decision in `multiplayer-open-decisions.md`. |
| Framework Genome and Organism runtime | `.genome/`, `lib/`, `scripts/build.js` | Reuse | No change in this slice. |
| Guided, wizard like prompts (A4) | `.cursor/commands/genesis_run.md` section 1b (asks mode when unclear) | Extend later | Cite as the existing pattern for one clear question. |
| Native agent experience (A5) | `.cursor/commands/*.md` (nineteen command files on `main`) | Extend later | No change in this slice. |
| Onboarding new collaborators (A6) | `README.md` quick start, `docs/WORKFLOW_COURSE.md` | Extend later | No change in this slice. |
| Reflection on interaction friction (A7) | `.cursor/commands/postmortem.md`, `.cursor/commands/reflection.md`, `.cursor/skills/reflect-learnings/SKILL.md` | Extend later | No change in this slice. |
| Learnings local, project, originating repo (A8, A9) | `.cursor/commands/postmortem.md` Path A and Path B, `docs/INSTANTIATED_APP_FEEDBACK.md` | Extend later | `docs/LESSONS.md` does not exist on `main`; open PR #30 proposes it. Later slices should align if that merges first. |
| Existing project upgrade (R4) | `instantiate.sh` | Extend later | Copies into a new target, or a non empty one with `--force`. Not an in place migration tool. Excludes `docs/design/` (multiplayer intake docs stay in the framework repo). Migration design is D15. |
| Original Genesis principles | See "Original Genesis principles" | Reuse | No change in this slice. |
| Human experience criteria | `README.md`, `.cursor/commands/genesis_run.md` | Extend later | Criteria H1 to H6 recorded only. |
| Intake record of the multiplayer design | none | New | `docs/design/multiplayer-intake.md` (this file) |
| Agreement and provenance table | none | New | This file, Agreement record |
| Open decisions register | none | New | `docs/design/multiplayer-open-decisions.md` |
| Mapping table | none | New | This file, Mapping section |

**Note on `.ai/context/`:** Paths under `.ai/context/` are real runtime locations referenced by commands and `scripts/genesis-run.js`, but the directory is listed in `.gitignore` and is not present in a fresh clone. Claims about `last_capture.md`, `run_config.json`, and `decisions.tsv` describe runtime behavior, not committed files.

## Deferred

| Deferred topic | Why deferred |
|----------------|--------------|
| Durable shared state and checkpoints | Spec drafted in `docs/design/genesis-state-foundation.md`; D7 accepted (layout OPEN). Implementation deferred. |
| Runtime contracts (identity, state, governance, coordination, learning) | **Proposed, not decided by Brian** (turn 28). |
| Governance, roles, readiness gate | D1 carries a Working direction; decision type mapping and D5 are OPEN. |
| Reconcile and Join workflows | Reconcile placement accepted (D10); the artifact and approval contract stays open; Join still **Proposed, not decided by Brian**. Depends on D1 (Working direction, mapping OPEN) and D4 (ratified Dec 30, 2026). |
| Invocation, guided wizard, onboarding | D3 ratified by Brian on Dec 31, 2026 and shipped in PR #38 (Enter Genesis Mode, with the narrow `--confirm human` exception). D18 Project Definition shipped in the same PR. Guided wizard still deferred. D6 accepted. Requirements A4, A5, A6 recorded for later. |
| Concurrent development (claims, leases, collisions) | **Proposed, not decided by Brian** (turn 26). |
| Collective learning and upstream PRs | D2 OPEN. Requirements A7 to A9 recorded. |
| Migration and framework upgrades | R4 makes upgrade a requirement; design depends on D4 (ratified Dec 30, 2026), D7 (accepted; layout OPEN) and D15 (ratified; full upgrade mechanism deferred). |
| Measuring human experience criteria H1 to H6 | Needs the related features built; sample sizes and time limits are set per slice. |
| Real second creator pilot | Later milestone; needs the above. |
| Editing issue #31 | Out of scope for this intake slice (documentation plus `docs/design/` exclude on `instantiate.sh` only). |
