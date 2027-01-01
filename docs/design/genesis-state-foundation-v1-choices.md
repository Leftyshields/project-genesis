# State Foundation v1 implementation choices

Companion to `genesis-state-foundation.md`. Records provisional v1 choices for the first local implementation. None of these ratify open decisions in `multiplayer-open-decisions.md`.

**Parent Capture:** Refs [#31](https://github.com/Leftyshields/project-genesis/issues/31).

## Provisional layout (D7 accepted; exact layout OPEN)

| Path | Role |
| ---- | ---- |
| `.genesis/project/project.json` | Project lifecycle and planning position |
| `.genesis/project/backlog.json` | Ordered story entries with priority |
| `.genesis/project/work_items/<work_item_id>.json` | Per work item state |
| `.genesis/project/approvals/<approval_id>.json` | Local backlog and story start approvals |
| `.genesis/project/definition/*.md` | Project Definition: vision, requirements, architecture, roadmap |
| `.genesis/project/planning/epics.json` | Epic list |
| `.genesis/project/planning/phases.json` | Phase list |
| `.ai/context/genesis/active.json` | Active work item pointer (private) |
| `.ai/context/genesis/runs/<work_item_id>/run_config.json` | Scoped run config when governance is engaged |
| `.ai/context/genesis/runs/<work_item_id>/artifacts/<basename>` | Per-work-item workflow artifacts when governance is engaged |

Legacy `.ai/context/run_config.json` and legacy step artifact paths remain when governance is not engaged.

## Governance engagement (init-project vs migrate vs genesis-run)

| State | `genesis-run` behavior |
| ----- | ---------------------- |
| No `.genesis/project/project.json` | Fully legacy paths and `run_config.json`. |
| `init-project` only (store exists, migration not complete, no active work item) | Legacy workflow unchanged. Agents may keep using `.ai/context/` paths. `genesis-run init` is not blocked. |
| `migrate` completes or `start-story` / `start-one-off` runs (via `setActiveWorkItem`) | Governance engaged (`project.json`: `workflow_governance_engaged`, `active_work_item_id`). Scoped `run_config` and gates; `init` only via authorized `start-*`. |

`init-project` prepares the store and does not engage governance. While a legacy `run_config.json` is in progress and migration is not complete, `start-story` and `start-one-off` are refused.

Engagement and active work item live in **project.json** (durable across clone without `.ai/`). `.ai/context/genesis/active.json` is an optional mirror only.

On successful `migrate`, legacy step files are adopted **once** into the migrated work item scope (`legacy_artifacts_adopted_by`). Later work items must write their own scoped artifacts. `migrate` sets `active_work_item_id` on the project record.

**Migration prelude:** Run `genesis-state.js init-project` before `migrate` on repos that already use Genesis workflow locally.

## Workflow artifacts under governance

Agents resolve the write path with:

```bash
node scripts/genesis-state.js artifact-path <step>
```

Scoped storage uses `path.basename` of each legacy artifact path. v1 assumes the standard one-file-per-step layout so basenames do not collide across steps.

Gate validation does **not** copy legacy paths into non-migrate work items. Slash commands use `artifact-path` when governed (see `.cursor/commands/` step files).

`migrate rollback` deletes only paths listed in migration state that pass store confinement checks under `.genesis/project/` or `.ai/context/genesis/runs/`. It does not remove `.ai/context/genesis/governed-qa-history.json`.

## ChatGPT build review R1 to R8 (PR #36)

These IDs are separate from State Foundation design R1 to R5 in `genesis-state-foundation.md`. They refer to ChatGPT's review areas for this implementation.

| Area | Enforcement | Tests |
| ---- | ----------- | ----- |
| R1 Story start | Backlog membership, no completed restart, `approval_binding_hash` over capture issue id + sorted `depends_on` + `work_item_type`, execution mode check, dependency satisfaction (failed delivery does not count) | `lib/genesis-review-regression.test.js` R1, dependency R3 |
| R2 Artifacts | Scoped realpath validation (no symlink escape), capture issue id match, content hashes on step record | R2 regression tests, cross-story legacy gate test |
| R3 QA / delivery | `final_passed` required for qa gate; `genesis-run test` writes scoped `test_results.json`; failed delivery blocks dependents | R3 regression; scenario 10 uses real `genesis-run test` |
| R4 Identity | `init-project` and `createWorkItem` refuse overwrites | R4 regression |
| R5 Migration | Next step after last import; rollback restores project snapshot; no overwrite of unrelated work items | R5 regression, migration tests |
| R6 Authority | Work item is source of truth; `recoverRunState` compares step fingerprints; `halt` syncs work item blocked | R6 regression, recover tests |
| R7 Commands | Governed init via `start-story` / `start-one-off`; postmortem closure under scoped artifacts | `genesis_run.md`, `postmortem.md`, `artifact-path` in step commands |
| R8 Planning | `saveBacklog` sets `backlog_established`; greenfield to `initial_development` on story start; baseline requires `--evidence`; status suggests approve/start when eligible | R8 regression, status tests |

Concurrent updates must end at revision **44** (four processes times eight updates plus twelve parent updates): `scripts/genesis-state.concurrent.test.js`.

## Reviewer note mapping

| Note | Choice | Tests |
| ---- | ------ | ----- |
| 1 Approval before story start | `approve-start --confirm human` writes `approvals/*.json` with `authenticated: false` and `approver_kind: human`. `start-story` enforces backlog approval, scope binding, and safe mode changes; it does not take `--confirm`. A story that already started can resume only while its start approval still matches the backlog; scope changes need a new `approve-start`. Upgraded in progress stories need one explicit `approve-start` after backlog approval. One-off types skip backlog approval. | `lib/genesis-state.test.js`, `lib/genesis-review-regression.test.js`, `lib/genesis-pr38-review.test.js` |
| 2 Next story selection | Sort by `priority` ascending, tie break `work_item_id` lexicographic. Reject missing, self, and cyclic `depends_on`. Empty eligible list returns explicit reason. | backlog tests |
| 3 One-off work | `start-one-off` for `bug`, `design_investigation`, `adhoc` only. `--direct-workflow` on stories rejected at CLI. Familiar `genesis-run.js` steps after authorized start. | bug skip test, scoped run test, scenario 10 |
| 4 Crash recovery | `writeJsonAtomic` (temp, fsync, rename). `persistStepCompletion` updates work item under lock first, then atomic scoped `run_config`. `recoverRunState` runs on normal `readRunConfig`, `init`, and `step-complete` when governance is engaged. Stale per-work-item `.lock` files are removed after two minutes. Dual-write faults injected via test-only hooks on `persistStepCompletion`, not production env vars. Migration tracks `created_files` for rollback via `migrate rollback`. | durable write test, persist hooks, recover test, migration retry test, stale lock test |
| 5 Concurrent local updates | `updateWorkItem` with expected `revision`, `retryOnStale`, and cross-process `.lock` file per work item. | stale revision test, `scripts/genesis-state.concurrent.test.js` |
| 6 Legacy migration | `migrate`; one-time `adoptLegacyArtifactsOnce`; rollback with path validation. | migration test, rollback test, interrupted migration, legacy cross-story gate test |
| 7 ID and path validation | IDs allow only lowercase letters, digits, `_`, and `-`; `resolveConfinedPath` blocks `..` and symlink escape; `assertArtifactInActiveScope` for gate paths. | ID and path tests |
| 8 Instantiate exclude | `instantiate.sh` excludes `.genesis/project/` in rsync and cp fallback. | `scripts/instantiate.test.js` |
| 9 Untrusted input | `normalize*Record` and `assertTrustedShape`; secret patterns rejected in shared records. | trust test |
| 10 R5 gate hardening | `runWorkflowComplete`, issue ID change guard, `mergeGateArtifacts` in `genesis-run.js`; scoped artifacts when governance is engaged. | `scripts/genesis-run.test.js` R5 tests (these three behaviors failed on `main` at `66730d82`) |
| Init bypass | `genesis-run init` requires `authorizedByStateCli` from `start-story` / `start-one-off` only when governance is engaged. | init allowed/blocked tests |
| Sequential stories | `assertSequentialSingleActiveStory` in `startStoryDevelopment`. | scenario 10 e2e, second active story test |
| Operational baseline | `baseline record --evidence <path>` required; lifecycle `operational` only via explicit record. | status operational fields test |

## Acceptance scenarios (v1 automated)

| Spec # | Coverage |
| ------ | -------- |
| 1 Greenfield project | `buildProjectStatus`: `project_lifecycle`, `planning_position`, no `active_work_item_id` |
| 2 Interrupted run | `buildProjectStatus`: `active_work_item` with `workflow_position` and `missing_artifacts` for active or blocked items (including halted runs) |
| 3 Operational baseline | `recordOperationalBaseline` + `operational_baseline_recorded` |
| 4 Two local work items | `two story work items stay isolated` test |
| 5 Legacy import | migration test; init-project before migrate documented |
| 6 Invalid transition after complete | R5 postmortem test |
| 7 Issue re-init | R5 issue id change test |
| 8 Artifact gate | R5 custom artifacts test; scoped path rejection in `validateStepGate` |
| 9 Reconcile revisit | Out of v1 scope (D10 contract OPEN) |
| 10 Epic two stories | `scripts/genesis-state-scenario10.e2e.test.js` |

## Store lock recovery (ratified by Brian on 2026-12-31)

Genesis uses conservative, fail-closed store locking: mutating commands acquire `.genesis/project/.store.lock` exclusively via temp plus `link()` and never delete an existing lock automatically. Operators recover manually after all writers stop. This revises the earlier hardening goal of automatic abandonment recovery. It does not change D4, D11, or D15. Fencing tokens remain deferred to D13; OS-level file locks may be considered later.

## D15 migration (RATIFIED, Brian 2026-12-30)

v1 provides `migrate`, `migrate rollback`, and `rollbackMigration` only. Migrations must be non-destructive, repeatable, and recoverable. No automatic upgrade on `genesis-run init` (full upgrade mechanism deferred).

## D9 implementation ownership (RATIFIED, Brian 2026-12-30)

The coding agent implements, an independent agent reviews, and Brian authorizes material decisions.

## Approvals and D14

Local approvals are explicit records only. They are not authenticated identity and must not be treated as governance proof for multi-creator work.

## Module layout

v1 ships a single module `lib/genesis-state.js` containing state I/O, work items, migration, workflow persistence, and status.