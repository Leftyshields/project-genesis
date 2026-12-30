# State Foundation v1 implementation choices

Companion to `genesis-state-foundation.md`. Records provisional v1 choices for the first local implementation. None of these ratify open decisions in `multiplayer-open-decisions.md`.

**Parent Capture:** Refs [#31](https://github.com/Leftyshields/project-genesis/issues/31).

## Provisional layout (D7 OPEN)

| Path | Role |
| ---- | ---- |
| `.genesis/project/project.json` | Project lifecycle and planning position |
| `.genesis/project/backlog.json` | Ordered story entries with priority |
| `.genesis/project/work_items/<work_item_id>.json` | Per work item state |
| `.genesis/project/approvals/<approval_id>.json` | Local story start approvals |
| `.ai/context/genesis/active.json` | Active work item pointer (private) |
| `.ai/context/genesis/runs/<work_item_id>/run_config.json` | Scoped run config when governance is engaged |
| `.ai/context/genesis/runs/<work_item_id>/artifacts/<basename>` | Per-work-item workflow artifacts when governance is engaged |

Legacy `.ai/context/run_config.json` and legacy step artifact paths remain when governance is not engaged.

## Governance engagement (init-project vs migrate vs genesis-run)

| State | `genesis-run` behavior |
| ----- | ---------------------- |
| No `.genesis/project/project.json` | Fully legacy paths and `run_config.json`. |
| `init-project` only (store exists, migration not complete, no active work item) | Legacy workflow unchanged. Agents may keep using `.ai/context/` paths. `genesis-run init` is not blocked. |
| `migrate` completes or `start-story` / `start-one-off` sets an active work item | Governance engaged: scoped `run_config`, scoped gates, `init` only via authorized `start-*`, legacy artifacts promoted into scope at gates. |

`init-project` prepares the store and does not by itself switch genesis-run to scoped mode. That avoids hiding an in-progress legacy run while the user prepares migration.

On successful `migrate`, the migrated work item becomes the active pointer so the imported run resumes under governance without a silent legacy/config split.

**Migration prelude:** Run `genesis-state.js init-project` before `migrate` on repos that already use Genesis workflow locally.

## Workflow artifacts under governance

Agents resolve the write path with:

```bash
node scripts/genesis-state.js artifact-path <step>
```

Scoped storage uses `path.basename` of each legacy artifact path. v1 assumes the standard one-file-per-step layout so basenames do not collide across steps.

`genesis-run` also copies legacy files into the active work item scope at gate validation when only legacy paths exist, so slash commands that still mention `.ai/context/...` remain usable during transition.

## Reviewer note mapping

| Note | Choice | Tests |
| ---- | ------ | ----- |
| 1 Approval before story start | `approve-start` writes `approvals/*.json` with `authenticated: false`. `start-story` calls `assertMayStartStoryDevelopment`. Autonomous mode does not bypass this. Bug and one-off types skip backlog approval only. | `lib/genesis-state.test.js` eligible/approval tests |
| 2 Next story selection | Sort by `priority` ascending, tie break `work_item_id` lexicographic. Reject missing, self, and cyclic `depends_on`. Empty eligible list returns explicit reason. | backlog tests |
| 3 One-off work | `start-one-off` for `bug`, `design_investigation`, `adhoc` only. `--direct-workflow` on stories rejected at CLI. Familiar `genesis-run.js` steps after authorized start. | bug skip test, scoped run test, scenario 10 |
| 4 Crash recovery | `writeJsonAtomic` (temp, fsync, rename). `persistStepCompletion` updates work item under lock first, then atomic scoped `run_config`. `recoverRunState` runs on normal `readRunConfig`, `init`, and `step-complete` when governance is engaged. Stale per-work-item `.lock` files are removed after two minutes. Dual-write faults injected via test-only hooks on `persistStepCompletion`, not production env vars. Migration tracks `created_files` for rollback via `migrate rollback`. | durable write test, persist hooks, recover test, migration retry test, stale lock test |
| 5 Concurrent local updates | `updateWorkItem` with expected `revision`, `retryOnStale`, and cross-process `.lock` file per work item. | stale revision test, `scripts/genesis-state.concurrent.test.js` |
| 6 Legacy migration | `genesis-state.js migrate --work-item-id`. Repeatable when complete; retries from `in_progress`. `migrate rollback` removes listed files. | migration test, rollback test, interrupted migration test |
| 7 ID and path validation | Slash-safe id regex in `lib/genesis-state.js`; `resolveConfinedPath` blocks `..` and symlink escape; `assertArtifactInActiveScope` for gate paths. | ID and path tests |
| 8 Instantiate exclude | `instantiate.sh` excludes `.genesis/project/` in rsync and cp fallback. | `scripts/instantiate.test.js` |
| 9 Untrusted input | `normalize*Record` and `assertTrustedShape`; secret patterns rejected in shared records. | trust test |
| 10 R5 gate hardening | `runWorkflowComplete`, issue ID change guard, `mergeGateArtifacts` in `genesis-run.js`; scoped artifacts when governance is engaged. | `scripts/genesis-run.test.js` R5 tests (these three behaviors failed on `main` at `66730d82`) |
| Init bypass | `genesis-run init` requires `authorizedByStateCli` from `start-story` / `start-one-off` only when governance is engaged. | init allowed/blocked tests |
| Sequential stories | `assertSequentialSingleActiveStory` in `startStoryDevelopment`. | scenario 10 e2e, second active story test |
| Operational baseline | `baseline record` to `recordOperationalBaseline`; lifecycle `operational` only via explicit record. | status operational fields test |

## Acceptance scenarios (v1 automated)

| Spec # | Coverage |
| ------ | -------- |
| 1 Greenfield project | `buildProjectStatus`: `project_lifecycle`, `planning_position`, no `active_work_item_id` |
| 2 Interrupted run | `buildProjectStatus`: `active_work_item` with `workflow_position` and `missing_artifacts` |
| 3 Operational baseline | `recordOperationalBaseline` + `operational_baseline_recorded` |
| 4 Two local work items | `two story work items stay isolated` test |
| 5 Legacy import | migration test; init-project before migrate documented |
| 6 Invalid transition after complete | R5 postmortem test |
| 7 Issue re-init | R5 issue id change test |
| 8 Artifact gate | R5 custom artifacts test; scoped path rejection in `validateStepGate` |
| 9 Reconcile revisit | Out of v1 scope (D10 OPEN) |
| 10 Epic two stories | `scripts/genesis-state-scenario10.e2e.test.js` |

## D15 migration (OPEN)

v1 provides `migrate`, `migrate rollback`, and `rollbackMigration` only. No automatic upgrade on `genesis-run init`.

## Approvals and D14

Local approvals are explicit records only. They are not authenticated identity and must not be treated as governance proof for multi-creator work.

## Module layout

v1 ships a single module `lib/genesis-state.js` containing state I/O, work items, migration, workflow persistence, and status.