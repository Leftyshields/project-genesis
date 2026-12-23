---
name: reflect-learnings
description: Turn a finished genesis run into Accepted, Rejected, and Backlog learnings. Single reviewer. Accepted doc edits wait for explicit approval before landing.
---

# Reflect learnings

Mine the run from repo artifacts, not external transcript paths:

- `.ai/context/decisions.tsv`
- `design_decisions.md`, `last_plan.md`, postmortem and closure docs
- `code_review_changelog.md`, `test_results.json`

Single reviewer applies the synthesizer criteria from pstack reflect (durability, specificity, existing skill first, decision changing). Route structural enforcement to **Backlog** per **principle-encode-lessons-in-structure**.

## Output format in reflection_<ISSUE_ID>.md

```markdown
## Accepted

| Problem | Proposal | Routing |
|---|---|---|
| ... | ... | skill or doc path |

## Rejected

- Principle: ... Reason: ...

## Backlog

- Pattern, hit, suggested mechanism (lint, test, script)
```

## Apply rules

- Present the full Accepted table and **wait for explicit approval** before editing any file for an Accepted row.
- **Rejected** documents what not to chase.
- **Backlog** items may be copied to `docs/backlog.md` without approval.
- Do not auto apply Accepted edits in autonomous mode (including `--reflect` after postmortem). Log proposals in `reflection_<ISSUE_ID>.md` only until a human approves in chat.

## Side-by-side check (commands and shipped templates)

Before adopting an **Accepted** row that would edit a file under `.cursor/commands/` or a shipped template (`docs/ARCHITECTURE_TEMPLATE.md`, `docs/DEV_RUNBOOK_TEMPLATE.md`, `docs/GITHUB_PAGES_CHECKLIST.md`), run a lightweight comparison. Ordinary doc fixes (README, `docs/WORKFLOW_COURSE.md`, closure docs, and similar) do **not** require this check.

1. Pick one real past Genesis task that hit the problem (for example from `docs/CLOSURE_EPH-20260702-AL01.md`, `docs/CLOSURE_EPH-20260902-DCM1.md`, or an entry in `docs/INSTANTIATED_APP_FEEDBACK.md`).
2. Re-run the relevant step **twice** in a scratch copy or mental replay: once with the **current** command text, once with the **proposed** tweak.
3. Compare outputs against what went wrong the first time.
4. Record a **Side-by-side check** table in `.ai/context/reflection_<ISSUE_ID>.md`:

```markdown
## Side-by-side check

| Past task | What was compared | Result | Recommendation |
|---|---|---|---|
| EPH-… | current vs proposed `/…` for … | better / no change / worse | keep / drop |
```

If a deterministic script can verify the change (for example `sh scripts/verify-genesis.sh`), use that instead and note the command and outcome in the table (see **principle-prove-it-works**).

Outcome routing:

- **better** → present the table with the Accepted row; wait for explicit approval before editing.
- **no change / worse** → move the proposal to **Rejected** (with reason) or **Backlog**; do not edit commands or templates for that row.

One-line lessons that survive approval may be added to `docs/LESSONS.md` (see that file for caps and buckets).
