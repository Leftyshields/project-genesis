# Genesis State v1 (instantiated projects)

Genesis can now track a whole project as a backlog of stories. You approve each story before it starts, and Genesis keeps each story's progress and files separate. This version runs locally for one creator. See the [design docs](https://github.com/Leftyshields/project-genesis/tree/main/docs/design) ([genesis-state-foundation.md](https://github.com/Leftyshields/project-genesis/blob/main/docs/design/genesis-state-foundation.md), [multiplayer-intake.md](https://github.com/Leftyshields/project-genesis/blob/main/docs/design/multiplayer-intake.md); `docs/design/` is not copied on instantiate).

## Working now (local single creator)

- Project store under `.genesis/project/` (`project.json`, `backlog.json`, `work_items/`, `approvals/`)
- Scoped runs under `.ai/context/genesis/runs/<work_item_id>/` when governance is engaged
- Legacy single-run workflow under `.ai/context/run_config.json` until you migrate or `start-story`
- CLI: `node scripts/genesis-state.js` (run with no args for usage)
- Nine-step pipeline unchanged; for governed runs use `artifact-path <step>` for every step except `execute_plan` and `postmortem` (postmortem returns two scoped paths as JSON)

## Quick commands

```bash
node scripts/genesis-state.js init-project --project-id <id>
node scripts/genesis-state.js work-item create --id <wi> --type story --capture-issue-id <ISSUE>
node scripts/genesis-state.js backlog set --file backlog.json
node scripts/genesis-state.js eligible
node scripts/genesis-state.js approve-start <wi> [--mode interactive|autonomous]
node scripts/genesis-state.js start-story <wi> [--mode interactive|autonomous]
node scripts/genesis-state.js start-one-off <wi> [--mode interactive|autonomous]
node scripts/genesis-state.js status
node scripts/genesis-state.js migrate --work-item-id <wi>
node scripts/genesis-state.js migrate rollback [--force]
node scripts/genesis-state.js clear-halt <wi>
node scripts/genesis-state.js baseline record --evidence <file>
```

When governance is engaged, `status` can also repair derived state. It rebuilds the scoped `run_config.json` from the work item and fills in missing `decisions.tsv` rows. If another command holds the store lock, `status` only reads and changes nothing (stderr: `status: another process holds the store lock, so nothing was repaired or written.`). It exits with code 1 if it finds state it cannot repair.

## Store lock recovery

Genesis uses `.genesis/project/.store.lock` (exclusive store lock) and, briefly during stale-lock reclaim, `.genesis/project/.store.lock.reclaim`. Both are gitignored and must not be committed. During lock publish, Genesis may also write gitignored temp files named `.store.lock.tmp-<pid>-<start>-<token>` in the same directory; after 30 seconds of age, sweeps remove only temps whose creator process is dead or unknown on this host (live creators are skipped).

Ordinary commands recover on their own when a crashed process left a stale lock or reclaim file on **this machine**. That covers a lock whose process is gone, an empty or malformed lock after a short wait (30 seconds), and a process number that was reused by a new program. On Linux, Genesis confirms reuse by comparing `/proc/<pid>/stat` process start time. On other systems it can't confirm reuse and reports the start time as unknown. Genesis clears a reclaim file right away when the process that created it on this machine is gone. If that process can't be identified, Genesis clears the file after five minutes. A reclaim file from another host is cleared after five minutes only when you use the force-local override for this repository. A reclaim file from a running process on this machine is never cleared. Genesis never takes over a lock held by a running process on this machine.

**Lock file format:** Normal locks use four lines: pid, hostname, token (hex), then process start time (clock ticks on Linux, milliseconds elsewhere). Legacy locks have only two lines (pid and hostname); Genesis reclaims them when that pid is dead on this host.

**Force-local override:** Only mutating commands accept `--force-local-lock` or `GENESIS_STORE_LOCK_FORCE_LOCAL=1` for the current repository. For `genesis-state.js` that is `init-project`, `work-item create`, `backlog set`, `approve-start`, `start-story`, `start-one-off`, `clear-halt`, `baseline record`, `migrate`, and `migrate rollback`. For `genesis-run.js` that is `init`, `step-complete`, `halt`, `test`, and `log-decision`. Read-only commands such as `status`, `eligible`, `artifact-path`, and `validate-gate` reject the flag and ignore the environment variable.

If you still see `store lock is busy` in the error message:

1. Confirm no `genesis-state` or `genesis-run` process is still running on this machine, for example: `ps aux | grep genesis`.
2. Open the lock file. Line 1 is pid, line 2 is hostname. Lines 3 and 4 are token and process start time when present (legacy locks may have only lines 1 and 2). If the hostname is **not** this machine, do not delete the lock just because the pid is missing locally. That lock belongs to another host. Either wait for that host to finish or set `GENESIS_STORE_LOCK_FORCE_LOCAL=1` (or pass `--force-local-lock` on a single mutating command) only after you have confirmed that host is done. This tells Genesis to treat a lock from another host as reclaimable on this machine for that command and repository only. `status`, `eligible`, `artifact-path`, and `validate-gate` reject `--force-local-lock` and ignore the environment variable.
3. If the hostname is this machine and the pid is not running, retry the command (Genesis should reclaim automatically). Genesis clears a reclaim file right away when its process is gone, or after five minutes if that process can't be identified. A reclaim guard left by a process that is still running on this machine keeps the store busy; `--force-local-lock` does not remove a reclaim file held by a running process on this machine. Stop the stuck process first (line 1 of `.store.lock.reclaim` is the guard token; line 2 is the pid). If a guard is still there after that, delete `.genesis/project/.store.lock.reclaim` and retry.
4. As a last resort on this machine only, when the pid is dead, you may delete `.genesis/project/.store.lock` manually.

Do not delete lock files while another genesis command is active.

## Governed QA test runs

Only one QA test run can be in progress for a work item at a time. Each run writes its own log (`test_run_<id>.log`). If you start a second run while the first is still going, Genesis refuses it. Wait for the first run to finish, then retry. If the first run crashed, the next prepare clears a stale marker after the 30-second orphan grace when the owner process is gone on this host. A marker from another host needs `--force-local-lock` on a mutating command after that host is finished, or you may delete `.qa_in_flight.json` under that run's artifacts directory manually.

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
- Full Project Definition wizard (D18)
- Reconcile automation (D10 contract)
- Collective Reflect automation