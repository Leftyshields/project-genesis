# Genesis State v1 (instantiated projects)

Genesis can now track a whole project as a backlog of stories. You approve each story before it starts, and Genesis keeps each story's progress and files separate. This version runs locally for one creator. See the [design docs](https://github.com/Leftyshields/project-genesis/tree/main/docs/design) ([genesis-state-foundation.md](https://github.com/Leftyshields/project-genesis/blob/main/docs/design/genesis-state-foundation.md), [multiplayer-intake.md](https://github.com/Leftyshields/project-genesis/blob/main/docs/design/multiplayer-intake.md); `docs/design/` is not copied on instantiate).

## Working now (local single creator)

- Project store under `.genesis/project/` (`project.json`, `backlog.json`, `work_items/`, `approvals/`)
- Scoped runs under `.ai/context/genesis/runs/<work_item_id>/` when governance is engaged
- Legacy single-run workflow under `.ai/context/run_config.json` until you migrate or `start-story`
- CLI: `node scripts/genesis-state.js` (run with no args for usage)
- Enter Genesis Mode: `node scripts/genesis-state.js enter` (shows where the project stands and where to resume; every existing command still works)
- Nine-step pipeline unchanged; when workflow governance is engaged use `artifact-path <step>` for every step except `execute_plan` and `postmortem` (postmortem returns two scoped paths as JSON)

## Quick commands

```bash
node scripts/genesis-state.js enter
node scripts/genesis-state.js init-project --project-id <id>
node scripts/genesis-state.js definition set --artifact vision --file docs/vision.md
node scripts/genesis-state.js planning apply --file planning-spec.json
node scripts/genesis-state.js work-item create --id <wi> --type story --capture-issue-id <ISSUE>
node scripts/genesis-state.js backlog set --file backlog.json
node scripts/genesis-state.js backlog approve --confirm human
node scripts/genesis-state.js eligible
node scripts/genesis-state.js approve-start <wi> --confirm human [--mode interactive|autonomous]
node scripts/genesis-state.js start-story <wi> [--mode interactive|autonomous]
node scripts/genesis-state.js start-one-off <wi> [--mode interactive|autonomous]
node scripts/genesis-state.js status
node scripts/genesis-state.js migrate --work-item-id <wi>
node scripts/genesis-state.js migrate rollback [--force]
node scripts/genesis-state.js clear-halt <wi>
node scripts/genesis-state.js baseline record --evidence <file>
```

`--confirm human` is required for `backlog approve` and `approve-start`. Leaving it out, or passing any other value, fails and writes nothing. The flag records a claim, not a verified person: anything that can run the CLI, including an agent, can pass it. Real identity checks are planned for later (D14).

**Governance and the CLI:** Workflow rules (backlog approval, story start approval, step gates, and store locking) are enforced on `node scripts/genesis-state.js` and `node scripts/genesis-run.js` commands. The `lib/` modules are internal helpers for those scripts, not a supported public API. Other Node code in the same process can bypass checks; treat the CLI as the trust boundary.

A completed story can't change. Genesis checks it against its backlog row, or its postmortem snapshot if there is one. A completed story that isn't on the backlog and has no snapshot can't be added back; use a new work item id instead.

**Upgrading:** a backlog saved before this version has no approval record, so no stories are eligible until you run `backlog approve --confirm human` once. If you already have a requirements file under `.genesis/project/definition/`, run `approve-start <wi> --confirm human` once for each story in progress after you upgrade, even when the backlog was already approved on the previous version. If a story was already in progress, including a legacy run still on its first step or halted partway through a run, run `approve-start <wi> --confirm human` once after the backlog is approved before you use `start-story` or `step-complete` to continue it. A story must stay on the backlog for every step while it runs. A start approval is tied to that story's backlog row (priority and acceptance criteria), its capture issue id, its dependencies, its execution mode on first start, and the current requirements document. Adding another story to the backlog does not by itself invalidate start approval for stories already running. If this story's row on the backlog changes, requirements text changes, or capture or dependencies change, run `approve-start <wi> --confirm human` again before you continue. If the backlog as a whole is no longer approved, run `backlog approve --confirm human` first. A legacy run that already reached postmortem stays in state as is. Its completed steps and delivery outcome can't change after migration, and it can't be resumed for new work.

When governance is engaged, `status` can also repair derived state. It rebuilds the scoped `run_config.json` from the work item and fills in missing `decisions.tsv` rows. If another command holds the store lock, `status` only reads and changes nothing (stderr: `status: another process holds the store lock, so nothing was repaired or written.`). It exits with code 1 if it finds state it cannot repair.

## Store lock recovery

Genesis uses a single exclusive store lock file at `.genesis/project/.store.lock`. Mutating commands create the lock in one safe step. If the lock file already exists, Genesis **refuses** the mutation. It never deletes or reclaims an existing lock automatically, no matter how old the file is, whether the pid looks dead, or which host wrote it. An unavailable store is better than a corrupted store.

While the lock is busy, read-only inspection (`status`, `eligible`, and `artifact-path`) still works and does not write recovery files or change lock state. `validate-gate` exits with a busy error like mutating commands.

**Lock file format (informational):** Normal locks use four lines: pid, hostname, token (hex), then process start time (clock ticks on Linux, milliseconds elsewhere). Legacy locks may have only pid and hostname. Busy errors include whatever could be read safely for operators.

**Manual recovery** when you see `store lock is busy`:

1. Stop every `genesis-state` and `genesis-run` process on **every** host that uses this repository. Make sure nothing new starts.
2. Check that the process ID in the error is no longer running on the host it names.
3. Delete `.genesis/project/.store.lock` only after step 1.
4. Optionally remove leftover files from older Genesis versions in the same directory: `.genesis/project/.store.lock.reclaim`, `.genesis/project/.store.lock.reclaim.gen-*`, and `.genesis/project/.store.lock.tmp-*`. Leftover temp files from a crashed acquire never block a new acquire; you may ignore them or delete them after the holder is stopped.
5. Retry your command.

Do not delete the lock while a Genesis command that changes state is still running.

## QA test runs with run IDs

Each `genesis-run test` run gets its own ID and a run number when it starts.

At reservation it records the story scope hash and requirements hash that match the current start approval. Those hashes are stored in `qa_reservation.json` in the run folder, in the run's results, and in `test_results.json`. A pass only counts for step-complete, postmortem, and later gates when both hashes still match the current scope and requirements. If requirements or backlog criteria change and you run `approve-start <wi> --confirm human` again, an older pass stops counting. Old run folders and logs stay on disk, but Genesis tells you to run `node scripts/genesis-run.js test` again. If you reapprove without changing scope or requirements, a pass that's still valid keeps counting. After the QA step is marked complete, Genesis still allows a new test when the recorded pass is stale so you aren't stuck before postmortem.

Each run's log and results are saved in their own folder, `.ai/context/genesis/runs/<work_item_id>/artifacts/qa_exec_<execution_id>/`, so runs never overwrite each other. You can start more than one run while QA is still in progress. Only the newest valid run's result counts. An older run keeps its evidence but can't replace a newer result. If the newest run never finishes, QA stays incomplete, even if an older run passed, and Genesis won't let the work item move on. Once the QA step is complete and the pass is still valid, new test runs are refused. Stories that are already complete and delivered keep their results. For a story that already finished the QA step, or for a completed delivery, older results without scope hashes still behave as before. An active story that hasn't finished the QA step needs a new test run that records these hashes, and another one after any scope or requirements change. QA results saved before run numbers were added have no run number or ID. They still count the way they always did until the first new `genesis-run test` run starts anywhere in this repository. After that, older results stop counting for every work item, even after a rollback, so run a new test if you need a passing result.

For backlog stories, Genesis checks the same start approval and backlog scope as step-complete before it reserves a run or writes QA history, and again before it records results. If approval is missing or out of date, the command refuses. A refusal before the run starts writes nothing, and a refusal before results are recorded keeps the run's evidence but records no result. Run `approve-start <wi> --confirm human` and try again. If the backlog as a whole is no longer approved, run `backlog approve --confirm human` first. One-off work items (bug, design_investigation, adhoc) are exempt, same as for step checks.

Genesis remembers that new test runs have started in `.ai/context/genesis/governed-qa-history.json` and in the per-run folders under `.ai/context/genesis/runs/<work_item_id>/artifacts/qa_exec_<execution_id>/`. Don't delete them. Commands like `git clean -fdX` remove them, and an older result could then count again. If the history file is damaged, the QA gate refuses older results. Run `genesis-run test` to start fresh. Genesis keeps the damaged file as `.ai/context/genesis/governed-qa-history.corrupt-<timestamp>.json`.

Example `backlog.json`:

```json
{
  "stories": [
    { "work_item_id": "wi_login", "priority": 1 },
    { "work_item_id": "wi_reports", "priority": 2 }
  ]
}
```

`phase_id` on a work item is an optional planning label. `workflow_position` tracks capture through postmortem separately.

## Planned later

- Authenticated multi-creator approvals (D14)
- A fuller guided Project Definition wizard (the core D18 flow already works through `enter`, `definition set`, `planning apply` and `backlog approve`)
- Reconcile automation (D10 contract)
- Collective Reflect automation