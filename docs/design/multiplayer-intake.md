# Multiplayer Genesis design intake

This record holds design input for **multiplayer Genesis** (multi creator mode and collective evolution). It separates statements Brian agreed to (with turn numbers from the December 2026 intake capture) from proposals that ChatGPT offered but Brian did not choose. It maps those elements onto files that already exist in this repository and points to open decisions in `docs/design/multiplayer-open-decisions.md`.

Nothing in this document authorizes implementation. Runtime behavior, commands, schemas, and workflows on `main` are unchanged.

**Parent Capture:** GitHub issue [#31](https://github.com/Leftyshields/project-genesis/issues/31), *EPH-20261229-MC01: Multiplayer Genesis, Multi-Creator Mode and Collective Evolution*. The next Genesis run on that issue should treat this intake file and the open decisions register as Explore / Design inputs. Where this record and issue #31 disagree on what Brian agreed to, this record follows Brian's own turns.

## Agreement record

Rule: a statement counts as Brian's only when his own message says it. A question, a request for a walkthrough, "Great.", "Good.", or silence is not agreement to the design that followed.

| ID | What Brian said (verbatim) | Turn | What it covers | What it does not cover |
|----|---------------------------|------|----------------|-------------------------|
| A1 | "I want to extend the capabilities to make it a multi-player architecture." | 2 | Goal: Genesis supports collaboration between people. | Any architecture for it. |
| A2 | "I'm trying to ground the collab using the existing workflows" | 9 | Direction: build collaboration on the existing Genesis workflows. | Capture Issues as the input. Brian asked "Would the inputs be capture issue?" and never confirmed the answer. |
| A3 | "I like it. If we do this, how would genesis change?" | 16 | Qualified liking of the turn 15 answer: keep authoritative project context in the repo, separate from conversation history. | The illustrative `.genome/` layout in turn 15, and the unified architecture ChatGPT proposed in reply. "If we do this" is conditional. |
| A4 | "It would need to have clear and simple instructions at each human input stage. Ideally genesis would guide that somehow. I want to avoid a lot of complicated steps that require a lot of reading and pre-planning. Think of a wizard-based process." | 17 | Requirement: simple, guided, wizard based instructions at every human input stage. | The Genesis Guide design, its prompt questions, or the "how involved" choice Brian objected to in turn 18. |
| A5 | "This all should be done with their native agents. As Brian I will converse with grok build and it should guide me through process. It talks to genesis. Or it becomes genesis" | 18 | Requirement: the experience runs inside each person's own coding agent. | Whether the agent talks to Genesis or becomes Genesis. He named both. |
| A6 | "the onboarding process needs to be clear and easy to understand." | 21 | Requirement: clear, easy onboarding for new collaborators. | The four step onboarding or progressive learning design. |
| A7 | "Also build reflection into that stage where you are focusing on the interactions with each user and adapt for easier process improvements based on friction, ease of use, etc" | 22 | Requirement: reflect on interactions with each user and adapt to reduce friction. | The signal list, the three adaptation levels, or the improvement loop. |
| A8 | "The learnings should remain on local and also commit back up to the main project to improve for future users. Then again for the main genesis repo at its origination outside of the embedded project. It should learn from the collective." | 23 | Requirement: learnings stay local, and also flow to the project and to the originating Genesis repo. | "Collective Reflect" as a name, promotion mechanics, safeguards. |
| A9 | "Genesis should report back up to its originating repo as pull requests" | 24 | Requirement: upstream reporting happens through pull requests. | Disabled, Review required, Autonomous, any default, and "no telemetry". |
| A10 | "Great let's add all that. And design concurrent development process next." | 26 | Scope: the nine gaps ChatGPT listed in turn 25 are in scope (concurrent execution, decision deadlocks, creator lifecycle, shared project awareness, framework version management, cross agent consistency, recovery and continuity, measuring self improvement, testing Genesis itself). | Any solution for them, including the concurrent design written after this message. |
| A11 | "Good. Consistency with the original vision is what I want." | 28 | Constraint: stay consistent with the original Genesis vision. | The five contracts or "state first". |
| A12 | Quoted: "There's something particularly fitting about using Genesis to build the next generation of Genesis." then "This ^^" | 30 | Endorses using Genesis to build the next Genesis. | The five stage adoption plan that followed. |
| A13 | "Okay let's do it" | 31 | Starts the effort to use Genesis to build the next Genesis. | Issue #31 contents, the eight milestone roadmap and the suggested instruction, which all came after it. Governance and contribution mode stay open. It directly followed the turn 30 five stage plan, so whether Brian adopted each later stage is ambiguous; treat those stages as proposed until Brian confirms. |

### Requested or asked, not agreed

Brian's questions show interest, not a design choice:

| Turn | Request (summary) |
|------|-------------------|
| 3 | Whether the framework could extend for multi creator mode on top of existing single creator. |
| 4 | How to facilitate vision differences. |
| 5, 6, 7, 11 | Walkthroughs (two creator scenario, discussion and approval, GitHub flow, instantiation). |
| 12 | Whether Genesis detects missing captures, how many collaborators are possible, whether a whole team could work on this. |
| 13 | Whether plan, build and validate would run in autonomous mode. |
| 14 | What happens after day 0 when new requirements arrive. "That covers day 0" does not approve earlier turns. |
| 15 | Whether day 0 and day 2 context would become context files in the repo. |
| 16 | Whether single contributor mode must fit the new system and whether an existing project could upgrade to multi contributor. |
| 18 | Concern that "how involved" is an important decision users may not understand, including whether they can switch modes. |
| 19 | What instantiation language would put the agent into genesis mode. |
| 20 | Whether the agent should know process position and offer options (stated as questions). |
| 27 | Whether Genesis would require a runtime for all of this. |
| 29 | Whether the design work could stay in the current tool or should hand off to another agent. |

## Proposed, not decided by Brian

Each item below is **Proposed, not decided by Brian** (intake turn in parentheses).

- **Proposed, not decided by Brian:** Creator Collective as an optional layer, single creator as default (turns 3, 7); later, one creator as a collective of one (turn 16).
- **Proposed, not decided by Brian:** AI as neutral facilitator; three levels of agreement (turn 4).
- **Proposed, not decided by Brian:** Decision Room and Decision Issue; web, CLI and GitHub interfaces (turn 6).
- **Proposed, not decided by Brian:** Versioned consensus, where a change invalidates earlier approvals (turns 6, 7, 11).
- **Proposed, not decided by Brian:** GitHub as the first collaboration adapter, and a dedicated GitHub App (turns 6, 7, 10).
- **Proposed, not decided by Brian:** Two creator policy of equal creators (turns 5, 7); Unanimous, Quorum, Delegated, Advisory (turn 12); roles Creator, Contributor, Implementer (turn 12).
- **Proposed, not decided by Brian:** Day 2 routing: consensus at inception, delegation during execution, reconciliation by exception (turn 14).
- **Proposed, not decided by Brian:** Individual and collective captures as GitHub Issues, new Reconcile and Join workflows (turns 8 to 11).
- **Proposed, not decided by Brian:** Capture Readiness Gate that waits instead of failing (turn 12).
- **Proposed, not decided by Brian:** Autonomous Mode as separate from creator count (turn 13).
- **Proposed, not decided by Brian:** Illustrative `.genome/` layout and three knowledge types (turn 15); reversible migration of existing projects (turn 16).
- **Proposed, not decided by Brian:** Genesis Guide, progressive disclosure (turn 17); native agent as interface and Genesis as protocol (turn 18).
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
| "One creator is the simplest case of N creators; do not fork the framework" under "Non-negotiable architectural intent" | **Proposed, not decided by Brian** (turn 16). Open decision D4. |
| "One discoverable invocation: "Enter Genesis Mode."" | **Proposed, not decided by Brian** (turn 19). Open decision D3. |
| "Capture readiness gate ... Support unanimous, quorum, delegated and advisory participation" | **Proposed, not decided by Brian** (turn 12). Open decisions D1 and D5. |
| "Native agents ... deterministic runtime contracts govern identity, state, authorization, coordination and learning" | Native agents: agreed (A5). The five contracts: **Proposed, not decided by Brian** (turn 28). |
| "No mandatory central always-on server" | Consistent with ChatGPT's turn 27 answer, but Brian only asked whether a runtime was needed. Treat as **Proposed, not decided by Brian**. |
| "GitHub is the first collaboration adapter" | **Proposed, not decided by Brian** (turns 6, 7, 10). |
| "changes invalidate affected approvals"; "authenticated human approvals" | **Proposed, not decided by Brian** (turns 6, 7, 11). |
| "Support disabled, approval-required and explicitly delegated upstream submissions"; "Default deny external promotion" | **Proposed, not decided by Brian** (turn 24). Brian required pull requests (A9). Open decision D2. |
| "Reuse the current Capture Issue format" | Direction agreed (A2); the artifact choice was a question. |
| "Keep product requirements and mission separate from framework Genome configuration" | **Proposed, not decided by Brian** (turn 31, after repo inspection). It fits `docs/PRODUCT_VS_GENOME_MISSION.md`, but Brian did not reply in the intake. |
| "Genesis itself is the first reference project" | Dogfooding idea agreed (A12, A13). The adoption stages are **Proposed, not decided by Brian**. |
| Priority order "durable state/contracts and compatibility before conversational navigation" | **Proposed, not decided by Brian** (turn 28 and turn 31 roadmap). |

Issue #31 correctly states it is "not authorization to implement the whole architecture in one run". That restraint should remain.

## Mapping onto existing Genesis files

Reuse means the existing file already does the job today. Extend means a later slice would add to it. New means no file exists yet. This intake slice only adds documentation; "extend" and "new" rows describe later work.

| Design element | Existing path | Fit | First slice action |
|----------------|---------------|-----|-------------------|
| Parent Capture for multiplayer Genesis | Issue #31; format in `.cursor/commands/capture_issue.md` | Reuse | Reference #31 from this doc. Do not edit the issue. |
| Ground collaboration in existing workflows (A2) | `.cursor/commands/workflow.md`, `.cursor/commands/genesis_run.md` | Reuse | Describe only. |
| Nine step lifecycle stays canonical (A11) | `.cursor/commands/genesis_run.md` (Nine-Step Sequence) | Reuse | State as a constraint. |
| Capture as the unit of intent | `.cursor/commands/capture_issue.md`; runtime file `.ai/context/last_capture.md` (see note) | Extend later | `last_capture.md` is one file per checkout; several creators' captures would overwrite each other. |
| Run state and checkpoints | `scripts/genesis-run.js`; runtime `.ai/context/run_config.json` | Extend later | State is single run and local. `.ai/context/` is gitignored (see `.gitignore`). |
| Decision history | `.cursor/skills/decision-trail/SKILL.md`; runtime `.ai/context/decisions.tsv` | Extend later | Candidate home for shared decision records. |
| Authoritative context in the repo (A3) | `docs/PRODUCT_VS_GENOME_MISSION.md`, `.genome/mission.md`, `docs/GENOME_SCHEMA_REFERENCE.md` | Open (D7) | Record the options in `multiplayer-open-decisions.md`. |
| Framework Genome and Organism runtime | `.genome/`, `lib/`, `scripts/build.js` | Reuse | No change in this slice. |
| Guided, wizard like prompts (A4) | `.cursor/commands/genesis_run.md` section 1b (asks mode when unclear) | Extend later | Cite as the existing pattern for one clear question. |
| Native agent experience (A5) | `.cursor/commands/*.md` (nineteen command files on `main`) | Extend later | No change in this slice. |
| Onboarding new collaborators (A6) | `README.md` quick start, `docs/WORKFLOW_COURSE.md` | Extend later | No change in this slice. |
| Reflection on interaction friction (A7) | `.cursor/commands/postmortem.md`, `.cursor/commands/reflection.md`, `.cursor/skills/reflect-learnings/SKILL.md` | Extend later | No change in this slice. |
| Learnings local, project, originating repo (A8, A9) | `.cursor/commands/postmortem.md` Path A and Path B, `docs/INSTANTIATED_APP_FEEDBACK.md` | Extend later | `docs/LESSONS.md` does not exist on `main`; open PR #30 proposes it. Later slices should align if that merges first. |
| Existing project upgrade | `instantiate.sh` | Extend later | Copies into a new target, or a non empty one with `--force`. Not an in place migration tool. |
| Intake record of the multiplayer design | none | New | `docs/design/multiplayer-intake.md` (this file) |
| Agreement and provenance table | none | New | This file, Agreement record |
| Open decisions register | none | New | `docs/design/multiplayer-open-decisions.md` |
| Mapping table | none | New | This file, Mapping section |

**Note on `.ai/context/`:** Paths under `.ai/context/` are real runtime locations referenced by commands and `scripts/genesis-run.js`, but the directory is listed in `.gitignore` and is not present in a fresh clone. Claims about `last_capture.md`, `run_config.json`, and `decisions.tsv` describe runtime behavior, not committed files.

## Deferred

| Deferred topic | Why deferred |
|----------------|--------------|
| Durable shared state and checkpoints | Needs D7 and design review first. Changes behavior. |
| Runtime contracts (identity, state, governance, coordination, learning) | **Proposed, not decided by Brian** (turn 28). |
| Governance, roles, readiness gate | D1 and D5 are OPEN. |
| Reconcile and Join workflows | **Proposed, not decided by Brian**; depends on D1 and D4. |
| Invocation, guided wizard, onboarding | D3 and D6 OPEN. Requirements A4, A5, A6 recorded for later. |
| Concurrent development (claims, leases, collisions) | **Proposed, not decided by Brian** (turn 26). |
| Collective learning and upstream PRs | D2 OPEN. Requirements A7 to A9 recorded. |
| Migration and framework upgrades | Depends on D4 and D7. |
| Real second creator pilot | Later milestone; needs the above. |
| Editing issue #31 | Out of scope for the intake docs slice. |
