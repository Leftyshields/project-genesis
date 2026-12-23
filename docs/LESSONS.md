# Active lessons (capped)

Short, agent-readable reminders distilled from postmortems. Dated narrative and PR links stay in [INSTANTIATED_APP_FEEDBACK.md](INSTANTIATED_APP_FEEDBACK.md) and `docs/CLOSURE_*.md`.

**Cap:** about 10 one-line entries per section. When a section is full, merge duplicates or promote a recurring lesson into a lint, test, or script ([principle-encode-lessons-in-structure](../.cursor/skills/principle-encode-lessons-in-structure/SKILL.md)).

**Install:** `instantiate.sh` copies the whole `docs/` tree (no special step). New projects get this file with the rest of the templates.

---

## General agent habits

Planning, tool use, and verification patterns that apply across stacks.

| Lesson | Source |
|--------|--------|
| Treat **production parity** (deploy URL, scheduled jobs, public assets) as part of MVP, not only local CLI success. | EPH-20260606-DIG1 |
| **Scheduled pipelines** with date-stamped output are not idempotent on same-day re-runs; pick a verification strategy before re-dispatching. | EPH-20260607-COPY |
| Document **data provenance** (API vs seed vs manual) early so QA does not confuse sources late in the run. | EPH-20260531-H3M8 |
| Call **`step-complete`** after each step in interactive `/genesis_run`; deferring gates breaks `validate-gate` and QA order checks. | EPH-20260702-AL01 |
| **Local dev parity** (scripts in `package.json`, seed paths, demo data) belongs in "done," not as a QA surprise. | EPH-20260531-H3M8 |
| For **generated static HTML**, automated tests can be green while layout bugs need a **browser check** on rebuilt output. | EPH-20260701-LAND |
| **Accepted** reflection rows need **explicit human approval** before editing commands or templates; autonomous `--reflect` still waits. | EPH-20260702-AL01 |

---

## Project-specific fixes

Stack and Genesis workflow quirks for instantiated apps and this upstream repo.

| Lesson | Source |
|--------|--------|
| On GitHub Pages project sites (`username.github.io/repo/`), use **relative** asset paths (`assets/style.css`), not root-absolute `/assets/…`. | EPH-20260606-DIG1 |
| **Tailwind v4** content scanning may not emit utilities from dynamic TypeScript HTML template literals; use scanned component CSS and verify in browser after rebuild. | EPH-20260701-LAND |
| After a **closure doc** for a finished issue, **delete** `.ai/context/run_config.json` before `init` on a **new** Issue ID; `init` preserves completed steps for mid-run mode upgrade. | EPH-20260902-DCM1 |
| **`last_capture.md` Issue ID** is for the current session; reuse rules do not lock an ID after closure. | EPH-20260902-DCM1 |
| **Monorepo shared packages:** consumers importing `dist/` need a rebuild after package edits or changes look silent until QA. | EPH-20260531-H3M8 |
| **GitHub Actions bot commits** can make `git push` non-fast-forward; plan `git pull --rebase` before push when workflows commit. | EPH-20260606-DIG1 |