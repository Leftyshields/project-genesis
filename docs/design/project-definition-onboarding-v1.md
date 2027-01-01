# Project Definition and onboarding (v1)

This first version follows Brian's Dec 31, 2026 ratifications of D3, D7, D8 and D18. See `multiplayer-open-decisions.md` for decision text.

## Flow

1. **Enter Genesis Mode:** `node scripts/genesis-state.js enter` reports whether the repo is new, in Project Definition, waiting on backlog approval, ready for the next story, all backlog stories complete, or resuming an active story.
2. **Project Definition:** write `definition/*.md` artifacts and optional `planning/*.json`, or apply a combined spec with `planning apply` (merge by default; use `--replace` only when you mean to drop backlog rows, and completed or started stories are never dropped).
3. **Backlog:** `backlog set` or `planning apply` creates a versioned `backlog.json`. The creator approves it with `backlog approve --confirm human`. This saves a local record and does not verify who ran it.
4. **Story Development:** unchanged nine-step workflow: `eligible`, `approve-start <wi> --confirm human`, `start-story <wi>` (no `--confirm`), then `genesis-run` steps.
5. **Mode switch:** `mode switch <work_item_id> --mode interactive|autonomous` only at safe checkpoints.
6. **Add a requirement later:** `requirement add --text "..."` appends requirements and may extend the backlog in a new revision without editing completed stories.

## Deferred

- Multiplayer concurrency (D13)
- Authenticated approvals (D14)
- Reconcile automation (D10 artifact contract)

## Tests

Behavior lives in `lib/genesis-project-mode.test.js` and `lib/genesis-pr38-review.test.js` (planning validation, backlog merge, resume, approval binding, backlog complete entry).