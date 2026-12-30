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

Legacy `.ai/context/run_config.json` remains when the project store is absent.

**Coexistence rule:** When `.genesis/project/project.json` exists, the project store is authoritative for work items and scoped run configs. Legacy `run_config.json` is still read for migration source only.

## Reviewer note mapping

| Note | Choice | Tests |
| ---- | ------ | ----- |
| 1 Approval before story start | `approve-start` writes `approvals/*.json` with `authenticated: false`. `start-story` calls `assertMayStartStoryDevelopment`. Autonomous mode does not bypass this. Bug and `--direct-workflow` skip backlog approval only. | `lib/genesis-state.test.js` eligible/approval tests |
| 2 Next story selection | Sort by `priority` ascending, tie break `work_item_id` lexicographic. Reject missing, self, and cyclic `depends_on`. Empty eligible list returns explicit reason. | backlog tests |
| 3 One-off work | `work_item_type: bug` or `direct_workflow: true` uses familiar `genesis-run.js init` without backlog approval. | bug skip test, scoped run test |
| 4 Crash recovery | `writeJsonAtomic` (temp, fsync, rename). Work item update after run_config write in `stepComplete`. Migration tracks `created_files` for rollback via `rollbackMigration`. | durable write test, migration test |
| 5 Concurrent local updates | `updateWorkItem` with expected `revision` and `retryOnStale`. | stale revision test |
| 6 Legacy migration | `genesis-state.js migrate --work-item-id`. Repeatable when complete. Rollback removes listed files. | migration test |
| 7 ID and path validation | `ids.js` pattern; `resolveConfinedPath` blocks `..` and symlink escape. | ID and path tests |
| 8 Instantiate exclude | `instantiate.sh` excludes `.genesis/project/` in rsync and cp fallback. | `scripts/instantiate.test.js` |
| 9 Untrusted input | `normalize*Record` and `assertTrustedShape`; secret patterns rejected in shared records. | trust test |
| 10 R5 gate hardening | `runWorkflowComplete`, issue ID change guard, `mergeGateArtifacts` in `genesis-run.js`. | `scripts/genesis-run.test.js` R5 tests |

## Acceptance scenarios (v1 automated)

| Spec # | Coverage |
| ------ | -------- |
| 4 Two local work items | `two story work items stay isolated` test |
| 5 Legacy import | `migration imports legacy run_config` test |
| 6 Invalid transition after complete | R5 postmortem test |
| 7 Issue re-init | R5 issue id change test |
| 8 Artifact gate | R5 custom artifacts test |
| 10 Epic two stories | dependency eligibility test |

Scenarios 1 to 3 and 9 are partially covered by `buildProjectStatus` and manual CLI; Reconcile automation is out of v1 scope.

## D15 migration (OPEN)

v1 provides `migrate` and `rollbackMigration` only. No automatic upgrade on `init`.

## Approvals and D14

Local approvals are explicit records only. They are not authenticated identity and must not be treated as governance proof for multi-creator work.