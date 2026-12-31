We are performing a process postmortem.

Do NOT focus on code correctness.

Analyze:
- Where friction occurred
- Where rework happened
- What was misunderstood
- What instructions or documentation were missing

Then answer:
1. Root cause
2. What should change in prompts or docs
3. How to prevent this next time

**Also document:**
- Which workflow phases were **skipped** (e.g. `/code_review`, `/qa_checklist`, `/security_scan`) and whether that is acceptable for this milestone

Finally, propose updates to:
- System instructions
- Documentation
- Workflow rules

**Required outputs:**
1. Friction analysis: when governed, use the `postmortem` path from `node scripts/genesis-state.js artifact-path postmortem` (JSON field `postmortem`; active work item from `node scripts/genesis-state.js status`); else `.ai/context/postmortem_<ISSUE_ID>.md`
2. Closure summary: when governed, use the `closure` path from the same `artifact-path postmortem` command (do not hand-build `closure_<ISSUE_ID>.md`; gates reject paths outside the work item); else `docs/CLOSURE_<ISSUE_ID>.md`
3. Update `.cursor/commands/workflow.md` or related commands if lessons apply
4. **Path A (app repo):** Append a section to `docs/INSTANTIATED_APP_FEEDBACK.md` and open a PR (or push) from your app repo
5. **Path B (Genesis upstream, when templates should change):** Open a PR to [Project Genesis](https://github.com/Leftyshields/project-genesis) updating commands/templates; link the app-repo feedback entry. See **How to add entries** in `docs/INSTANTIATED_APP_FEEDBACK.md`

### Autonomous run summary (when `run_config.json` mode is autonomous)

Add these sections to `postmortem_<ISSUE_ID>.md`:

```markdown
## Run Summary
- Mode, run_id, issue_id from run_config.json

## Design Decisions
- Key decisions + rationale (from design_decisions.md)

## Code Review Fixes
- From code_review_changelog.md

## QA / Tests
- From test_results.json (pass/fail, remediation)

## Manual Review Items
- From code_review_changelog manual_review_needed + deferred QA items

## Learnings draft
- Short Accepted / Rejected / Backlog bullets to seed `/reflection` (full tables live in reflection_<ISSUE_ID>.md)
```

When governed, write the two required outputs listed in **Required outputs** above (postmortem and closure under the scoped artifacts directory). `artifact-path postmortem` prints both paths as JSON. Run `npm run genesis:run -- step-complete postmortem --artifacts <postmortem>,<closure>`.

If `run_config.json` has `reflect: true`, **immediately** continue with `/reflection` in the same session.

If `mode` is `autonomous`, this is the final mandatory step — summarize the full run; do not ask the user to confirm or run another command.

**Mid-run `--autonomous`:** When project governance is **not** engaged (`node scripts/genesis-state.js status` shows `governance_engaged: false`), run `npm run genesis:run -- init --autonomous` and continue per [genesis_run.md](genesis_run.md). When governance **is** engaged, never call `genesis-run init` directly; use `node scripts/genesis-state.js start-story <work_item_id> --mode autonomous` for stories, or `start-one-off <work_item_id> --mode autonomous` for `bug`, `design_investigation`, and `adhoc`. Use `clear-halt <work_item_id>` then the same start command to resume a halted run.

---

**Workflow Position:** Run this after feature deployment to reflect on the process and improve future workflows.

**Then — Close issue and ship:**
- Close the issue (e.g. create or update a closure doc such as `docs/CLOSURE_EPH-*.md` (legacy only; governed runs use the `closure` path above), or close the GitHub issue if applicable).
- Remind the user: to get changes on GitHub, run in **their terminal**: `git add -A && git commit -m 'Closes EPH-XXXX' && git push origin main`. The agent may not have access to push to the user's remote. Staging (`git add -A`) must be done before commit.

**Next Steps:**
1. Implement suggested documentation updates
2. Update workflow commands based on findings
3. Apply lessons learned to next feature development
4. **Optional:** Run `/reflection` when the deliverable includes updated documentation for handoff (README, workflow, runbooks)

See `.cursor/commands/workflow.md` for the complete development workflow.
