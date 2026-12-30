# Multiplayer Genesis open decisions

Register of decisions that remain **OPEN** for multiplayer Genesis. Recommendations below are suggestions only. None are requirements until Brian chooses and records a decision.

Related intake: `docs/design/multiplayer-intake.md`. Parent Capture: issue #31.

---

## D1. Governance policy

**Status:** OPEN

Who approves what when creators disagree.

**Options:**

(a) Unanimous approval for shared vision changes.

(b) Quorum.

(c) Delegated owners per area.

(d) Advisory input with one final owner.

(e) Leave unset until a real second creator joins.

**Recommendation:** (e) for now. Record the four named policies in (a) through (d) as candidates only. Do not write a default into any repo file until Brian decides.

---

## D2. Upstream contribution mode

**Status:** OPEN

How learnings reach the originating Genesis repo.

**Options:**

(a) Disabled.

(b) Review required: a pull request is prepared and a person approves sending it.

(c) Autonomous within set bounds.

**Recommendation:** (b) Review required, which fits Brian's requirements A8 and A9 and keeps a person in control of what leaves a project. This is a recommendation only, not a policy.

---

## D3. Invocation phrase

**Status:** OPEN

How a collaborator enters genesis mode in their agent.

**Options:**

(a) "Enter Genesis Mode".

(b) Reuse existing commands such as `/genesis_run`.

(c) Decide after trying guided flows.

**Recommendation:** (c). Keep existing slash commands working either way.

---

## D4. One architecture or an optional multi creator layer

**Status:** OPEN

Whether single creator and multi creator projects share one unified model, or multi creator mode sits on top of an unchanged single creator mode.

**Options:**

(a) Unified model: one creator is a collective of one.

(b) Optional layer on top of unchanged single creator.

**Recommendation:** (b) for the first design pass, because it protects existing single creator projects (A11). Revisit before any state work.

---

## D5. Missing captures

**Status:** OPEN

What happens when not every expected creator has filed a capture.

**Options:**

(a) Wait and list who is missing.

(b) Fail.

(c) Proceed with whoever submitted.

**Recommendation:** (a) as a candidate, pending D1.

---

## D6. Native agent relationship

**Status:** OPEN

Whether the coding agent talks to Genesis or becomes Genesis.

**Options:**

(a) The agent talks to Genesis.

(b) The agent becomes Genesis.

**Recommendation:** (a), since Genesis already ships as commands and scripts the agent reads. Brian named both options in turn 18.

---

## D7. Where shared project context lives

**Status:** OPEN

Where durable multi creator project context is stored in the repo.

**Options:**

(a) Extend `.genome/` (turn 15 illustration).

(b) A committed area beside `.ai/context/`.

(c) Decide during state design.

**Recommendation:** (c), with the constraint that `.genome/` stays framework configuration, as `docs/PRODUCT_VS_GENOME_MISSION.md` describes. Note `.ai/context/` is gitignored today.

---

## D8. Switching between interactive and autonomous

**Status:** OPEN

How much to explain the mode choice and whether users can switch mid run.

**Options:**

(a) Explain implications at the choice and allow switching at checkpoints.

(b) Keep today's behavior.

**Recommendation:** (a) as a candidate. On `main`, `init --autonomous` upgrades interactive to autonomous and preserves completed steps. Downgrading autonomous to interactive is rejected by `scripts/genesis-run.js`; starting fresh or downgrading requires deleting `.ai/context/run_config.json` per `.cursor/commands/genesis_run.md`.

---

## D9. Who builds and reviews later slices

**Status:** OPEN

Division of design, implementation, and review work after this intake slice.

**Options:**

(a) Same split as this intake: the implementation agent builds and ChatGPT reviews.

(b) ChatGPT takes on more of the design work.

(c) The implementation agent handles both design and implementation.

**Recommendation:** (a), with each later slice starting only after Brian authorizes it. Brian left this open in turn 29.
