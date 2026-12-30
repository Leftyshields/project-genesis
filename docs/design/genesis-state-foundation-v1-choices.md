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
| `.ai/context/genesis/runs/<work_item_id>/run_config.json` | Scoped run config when project store is present |
| `.ai/context/genesis/runs/<work_item_id>/artifacts/<basename>` | Per-work-item workflow artifacts when project store is active |

Legacy `.ai/context/run_config.json` remains when the project store is absent.

**Coexistence rule:** When `.genesis/project/project.json` exists, the project store is authoritative for work items and scoped run configs. Legacy `run_config.json` is still read for migration source only; `genesis-run init` does not write legacy paths when the project store is present.

**Migration prelude:** Run `genesis-state.js init-project` before `migrate` on repos that already use Genesis workflow locally. Legacy behavior continues until migration completes.

## Reviewer note mapping

| Note | Choice | Tests |
| ---- | ------ | ----- |
| 1 Approval before story start | `approve-start` writes `approvals/*.json` with `authenticated: false`. `start-story` calls `assertMayStartStoryDevelopment`. Autonomous mode does not bypass this. Bug and one-off types skip backlog approval only. | `lib/genesis-state.test.js` eligible/approval tests |
| 2 Next story selection | Sort by `priority` ascending, tie break `work_item_id` lexicographic. Reject missing, self, and cyclic `depends_on`. Empty eligible list returns explicit reason. | backlog tests |
| 3 One-off work | `start-one-off` for `bug`, `design_investigation`, `adhoc` only. `--direct-workflow` on stories rejected at CLI. Familiar `genesis-run.js` steps after authorized start. | bug skip test, scoped run test, scenario 10 |
| 4 Crash recovery | `writeJsonAtomic` (temp, fsync, rename). `persistStepCompletion` updates work item under lock first, then atomic scoped `run_config`. `recoverRunState` reconciles from work item when inconsistent. `GENESIS_TEST_HOOK` for dual-write tests. Migration tracks `created_files` for rollback via `migrate rollback`. | durable write test, persist hooks, recover test, migration test |
| 5 Concurrent local updates | `updateWorkItem` with expected `revision`, `retryOnStale`, and cross-process `.lock` file per work item. | stale revision test, `scripts/genesis-state.concurrent.test.js` |
| 6 Legacy migration | `genesis-state.js migrate --work-item-id`. Repeatable when complete. `migrate rollback` removes listed files. | migration test, rollback test |
| 7 ID and path validation | `ids.js` pattern (in `lib/genesis-state.js`); `resolveConfinedPath` blocks `..` and symlink escape; `assertArtifactInActiveScope` for gate paths. | ID and path tests |
| 8 Instantiate exclude | `instantiate.sh` excludes `.genesis/project/` in rsync and cp fallback. | `scripts/instantiate.test.js` |
| 9 Untrusted input | `normalize*Record` and `assertTrustedShape`; secret patterns rejected in shared records. | trust test |
| 10 R5 gate hardening | `runWorkflowComplete`, issue ID change guard, `mergeGateArtifacts` in `genesis-run.js`; scoped artifacts when store active. | `scripts/genesis-run.test.js` R5 tests |
| Init bypass | `genesis-run init` requires `authorizedByStateCli` from `start-story` / `start-one-off` when project store present. | init blocked test |
| Sequential stories | `assertSequentialSingleActiveStory` in `startStoryDevelopment`. | scenario 10 e2e |
| Operational baseline | `baseline record` → `recordOperationalBaseline`; lifecycle `operational` only via explicit record. | scenario 3 test |

## Acceptance scenarios (v1 automated)

| Spec # | Coverage |
| ------ | -------- |
| 1 Greenfield project | `buildProjectStatus` → `acceptance.scenario_1_greenfield` |
| 2 Interrupted run | `buildProjectStatus` → `acceptance.scenario_2_interrupted` (missing scoped artifacts) |
| 3 Operational baseline | `recordOperationalBaseline` + `acceptance.scenario_3_operational` |
| 4 Two local work items | `two story work items stay isolated` test |
| 5 Legacy import | `migration imports legacy run_config` test; init-project before migrate documented |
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

v1 ships a single module `lib/genesis-state.js` (merged from the former `lib/genesis-state/` package).