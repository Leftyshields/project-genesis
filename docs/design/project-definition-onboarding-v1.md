# Project Definition and onboarding (v1)

Slice implementing Brian's Dec 31, 2026 ratifications for D3, D7, D8, and D18. See `multiplayer-open-decisions.md` for decision text.

## Flow

1. **Enter Genesis Mode:** `node scripts/genesis-state.js enter` reports whether the repo is greenfield, in Project Definition, waiting on backlog approval, ready for the next story, or resuming an active story.
2. **Project Definition:** write `definition/*.md` artifacts and optional `planning/*.json`, or apply a combined spec with `planning apply`.
3. **Backlog:** `backlog set` or `planning apply` creates a versioned `backlog.json`. Creator runs `backlog approve --confirm human` (local record, not authenticated identity).
4. **Story Development:** unchanged nine-step workflow: `eligible`, `approve-start`, `start-story`, then `genesis-run` steps.
5. **Mode switch:** `mode switch <work_item_id> --mode interactive|autonomous` only at safe checkpoints.
6. **Day 2 requirement:** `requirement add --text "..."` appends requirements and may extend the backlog in a new revision without editing completed stories.

## Deferred

- Multiplayer concurrency (D13)
- Authenticated approvals (D14)
- Reconcile automation (D10 artifact contract)

## Tests

Behavior lives in `lib/genesis-project-mode.test.js` (backlog approval, mode switch refusal, add requirement, dependency cycles).