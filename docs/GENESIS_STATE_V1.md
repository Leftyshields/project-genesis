# Genesis State Foundation v1 (instantiated projects)

This summary ships in every instantiated app. For the full specification, see the [Project Genesis repository](https://github.com/Leftyshields/project-genesis/blob/main/docs/design/genesis-state-foundation.md) (`docs/design/` is not copied on instantiate).

## Working now (local single creator)

- Project store under `.genesis/project/` (`project.json`, `backlog.json`, `work_items/`, `approvals/`)
- Scoped runs under `.ai/context/genesis/runs/<work_item_id>/` when governance is engaged
- Legacy single-run workflow under `.ai/context/run_config.json` until you migrate or `start-story`
- CLI: `node scripts/genesis-state.js` (see `node scripts/genesis-state.js` with no args for usage)
- Nine-step pipeline unchanged; use `node scripts/genesis-state.js artifact-path <step>` when governed

## Planned later

- Authenticated multi-creator approvals (D14)
- Full Project Definition wizard (D18)
- Reconcile automation (D10)
- Collective Reflect automation

## Quick commands

```bash
node scripts/genesis-state.js init-project --project-id <id>
node scripts/genesis-state.js work-item create --id <wi> --type story --capture-issue-id <ISSUE>
node scripts/genesis-state.js backlog set --file backlog.json
node scripts/genesis-state.js approve-start <wi> [--mode interactive|autonomous]
node scripts/genesis-state.js start-story <wi> [--mode interactive|autonomous]
node scripts/genesis-state.js migrate --work-item-id <wi>
node scripts/genesis-state.js clear-halt <wi>
```

`phase_id` on a work item is an optional planning label (for example a product phase). It is not the nine-step workflow position (`workflow_position` on the work item tracks capture through postmortem).