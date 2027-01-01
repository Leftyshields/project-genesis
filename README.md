# Project Genesis

**A structured engineering workflow for AI coding agents, with UX and interaction design principles built in.**

Project Genesis helps you turn a software idea into a defined project and then build it, one story at a time. Each story goes through the same nine steps: requirements, exploration, design, planning, readiness, implementation, code review, QA, and a postmortem. You work through [Cursor](https://www.cursor.com/) slash commands and a local command line tool.

Coding agents can generate code quickly. Genesis focuses on the decisions around that code: capturing intent, shaping usable interactions, recording approvals, reviewing changes, and verifying the result.

**You define what to build. Genesis gives the agent a disciplined process for engineering it and principles for how people should experience it.**

## What ships today

Today, Project Genesis supports a **single creator working locally in one checkout**.

* Enter Genesis Mode tells you where the project stands and what to do next.
* Project Definition records your vision, requirements, architecture, and roadmap, then organizes the work into epics, phases, and stories.
* You approve a versioned backlog and approve each story before it starts.
* One story runs at a time. You can pause, resume, switch modes at safe checkpoints, and add requirements after launch.
* The original workflow for a single issue still works without setting up a whole project.
* Local state is protected by a lock that prevents overlapping writes to governed project state.

The conversational guided wizard is not included yet. Project Definition works through the commands below, and you can ask your Cursor agent to help you use them. Collaboration between several creators is [planned](#planned).

## Quick start

### Requirements

* [Cursor](https://www.cursor.com/) with support for project slash commands
* Git
* Node.js and npm (for the included scripts and verification)

### 1. Create a project from Genesis

Run these commands in a **terminal** from the directory where you want your project to live:

```bash
git clone https://github.com/Leftyshields/project-genesis.git
./project-genesis/instantiate.sh ./project-genesis ./my-project
cd my-project
```

The installer creates `my-project`, copies the Genesis framework and Cursor commands into it, and verifies the copy by default. Use a new folder, or an existing empty folder, outside the Genesis source directory. The destination must not already contain files unless you explicitly use `--force`.

If the script is not executable in your environment, run `sh ./project-genesis/instantiate.sh ./project-genesis ./my-project` instead.

### 2. Capture an idea

Open `my-project` in **Cursor**. In the Cursor agent chat, invoke:

```text
/capture_issue
I want a dashboard that tracks weekly sales by region and exports CSV.
```

Discuss the idea and refine the captured requirements before proceeding. This is particularly useful when you are starting with a rough concept.

### 3. Choose how to proceed

To work through the next steps yourself, invoke `/explore` in **Cursor** and continue interactively. For an explicitly interactive full run, use `/genesis_run --interactive`.

To continue without stopping for approval at every stage, invoke:

```text
/explore --autonomous
```

This continues from exploration through design, planning, implementation, review, QA, and postmortem.

**Already know exactly what you want?** Start a new full run directly in Cursor:

```text
/genesis_run --autonomous
Build a dashboard that shows weekly sales by region with CSV export.
```

Autonomous mode is best for familiar, clearly scoped work. For new or ambiguous ideas, start with interactive capture.

**Planning a whole product?** Use [Enter Genesis Mode](#enter-genesis-mode) to define the project and approve a backlog of stories.

### 4. Review the results

Inspect the implementation, review findings, test output, and remaining manual QA items before shipping. Workflow artifacts and run state live under `.ai/context/`; the agent records decisions and results as it advances.

Autonomous does **not** mean unattended production approval. Changes that affect security, business logic, UX in a real browser, and deployment decisions still need appropriate human review.

## Enter Genesis Mode

Run this command, and all the other `genesis-state` commands below, in a terminal from the root of your project. Run `node scripts/genesis-state.js` with no arguments to see every available command.

```bash
node scripts/genesis-state.js enter
```

`enter` is the single entry point for Enter Genesis Mode (D3). It reports one of these situations and suggests the next commands:

| Situation | What Genesis suggests |
| --- | --- |
| No project yet | Initialize the project |
| Project Definition underway | Continue defining the project and its backlog |
| Backlog waiting for approval | Review and approve the current backlog |
| Approved backlog | Pick the next eligible story |
| Active story | Resume that story where it stopped |
| Every backlog story complete | Add the next requirement |

All existing commands and scripts keep working. The only exception is that `backlog approve` and `approve-start` now require `--confirm human`.

## Project Definition

Project Definition comes before story development (D18). It turns an idea into an approved backlog.

### 1. Initialize and define the project

```bash
node scripts/genesis-state.js init-project --project-id my_app
node scripts/genesis-state.js definition set --artifact vision --text "Track weekly sales by region and export the results as CSV."
```

`definition set` saves four artifacts under `.genesis/project/definition/`: `vision`, `requirements`, `architecture`, and `roadmap`. Use `--file <path>` instead of `--text` to save the contents of a file in your project. For example:

```bash
node scripts/genesis-state.js definition set --artifact requirements --file docs/requirements.md
```

### 2. Organize epics, phases, and stories

Epics group related work. Phases organize that work into stages. A story is a work item that you can execute. Epics and phases only organize stories; each story tracks its own progress through the nine steps.

Save a planning file as `planning-spec.json` in your project root:

```json
{
  "epics": [
    { "epic_id": "ep_sales", "title": "Sales reporting" }
  ],
  "phases": [
    { "phase_id": "ph_first", "epic_id": "ep_sales", "title": "First release" }
  ],
  "stories": [
    {
      "work_item_id": "wi_login",
      "epic_id": "ep_sales",
      "phase_id": "ph_first",
      "capture_issue_id": "EPH-LOGIN",
      "priority": 1,
      "acceptance_criteria": ["Users can sign in and see only their own regions."]
    },
    {
      "work_item_id": "wi_reports",
      "epic_id": "ep_sales",
      "phase_id": "ph_first",
      "capture_issue_id": "EPH-REPORTS",
      "depends_on": ["wi_login"],
      "priority": 2,
      "acceptance_criteria": ["Users can view weekly sales and export CSV."]
    }
  ]
}
```

Apply it to create the stories and save the backlog:

```bash
node scripts/genesis-state.js planning apply --file planning-spec.json
```

Epics and phases are saved under `.genesis/project/planning/`. Later calls to `planning apply` merge changes into the backlog by default. Add `--replace` only when you want to remove backlog rows that are missing from the new file. Genesis keeps started and completed stories even with `--replace`. Completed stories cannot be changed; add a new story instead. Genesis checks a planning change before writing it. Some rejected changes can still save part of the change, such as a new epic or work item, and a fix is in progress in [PR #40](https://github.com/Leftyshields/project-genesis/pull/40). After a rejected change, run `status` and check what was saved.

### Create stories individually

You can also create work items one at a time:

```bash
node scripts/genesis-state.js work-item create --id wi_login --type story --capture-issue-id EPH-LOGIN
node scripts/genesis-state.js work-item create --id wi_reports --type story --capture-issue-id EPH-REPORTS --depends-on wi_login
```

`work-item create` also accepts `--epic-id` and `--phase-id`. Separate several dependencies with commas in `--depends-on`. Give each story its own capture issue ID.

Then save the backlog for existing work items as `backlog.json`:

```json
{
  "stories": [
    { "work_item_id": "wi_login", "priority": 1 },
    { "work_item_id": "wi_reports", "priority": 2 }
  ]
}
```

```bash
node scripts/genesis-state.js backlog set --file backlog.json
```

Each backlog row refers to a work item by `work_item_id` and can include `priority` and `acceptance_criteria`. Lower priority numbers come first. `backlog set` saves the list you give it and rejects duplicate stories, unknown fields, and changes to completed stories.

### 3. Approve the backlog

```bash
node scripts/genesis-state.js backlog approve --confirm human
```

The approval is tied to the exact backlog revision and its contents. Changing the backlog or the project requirements invalidates the previous approval. Review the new revision and approve it again before stories become eligible.

## Story development

### Start one story

```bash
node scripts/genesis-state.js eligible
node scripts/genesis-state.js approve-start wi_login --mode interactive --confirm human
node scripts/genesis-state.js start-story wi_login --mode interactive
```

A story is eligible when its backlog is approved and every story it depends on is complete and passed QA. An eligible story does not start on its own.

1. `eligible` lists the stories you can start.
2. `approve-start <work_item_id> --confirm human` records your approval to start a story.
3. `start-story <work_item_id>` starts it using that recorded approval. `start-story` ignores `--confirm`, because the approval comes from `approve-start`.

Only one story runs at a time. Take it through the same nine steps, using the Cursor commands in [How Genesis works](#how-genesis-works). When it is complete, run `eligible` again and approve the next story.

Each story keeps its files under `.ai/context/genesis/runs/<work_item_id>/`. Use `artifact-path <step>` to find the file for a step:

```bash
node scripts/genesis-state.js status
node scripts/genesis-state.js artifact-path capture
```

The work item record is the source of truth, and Genesis rebuilds `run_config.json` from it. See [Genesis State v1](docs/GENESIS_STATE_V1.md) for the full project and story state reference.

### What human approval means

`backlog approve` and `approve-start` both require `--confirm human`. If the flag is missing or has any other value, the command fails and writes nothing.

**The flag is an explicit human approval convention, not authentication.** Use it only when you, the creator, approve the decision. It saves a local record and does not verify who ran the command. Anything that can run the CLI, including an agent, can pass it. Authenticated approvals are planned (D14).

### Resume

When you return to a project, run `enter` to see where you stopped. Then resume the story:

```bash
node scripts/genesis-state.js start-story wi_login
```

A started story resumes with its progress intact, including after a mode switch, and usually needs no new start approval. If the backlog approval is no longer current, approve the backlog first. If the story's scope changed, run `approve-start` again with `--confirm human`. If the story is halted, clear the halt before resuming:

```bash
node scripts/genesis-state.js clear-halt wi_login
```

### Switch between interactive and autonomous modes

```bash
node scripts/genesis-state.js mode switch wi_login --mode autonomous
node scripts/genesis-state.js mode switch wi_login --mode interactive
```

You can switch only at a safe checkpoint. Genesis refuses the switch while the story is halted, while it is in `execute_plan`, while a QA test run is in progress, or after the story is complete. The same rule applies when you pass a different mode to `start-story`. Switching keeps the story's progress.

### Other work

Use `start-one-off` to start or resume a `bug`, `design_investigation`, or `adhoc` item. These items do not require backlog approval.

```bash
node scripts/genesis-state.js start-one-off wi_bug --mode interactive
```

## After launch

A project starts as `greenfield` and moves to `initial_development` when the first story starts. It becomes `operational` only when you record evidence that it is running:

```bash
node scripts/genesis-state.js baseline record --evidence docs/operational_baseline.md
```

The evidence file needs a Markdown heading and at least 40 characters.

To add a requirement after launch, or at any point later in the project, keep the existing project definition and run:

```bash
node scripts/genesis-state.js requirement add --text "Add a monthly sales summary."
```

This appends the requirement to `.genesis/project/definition/requirements.md`. To add new stories at the same time, save a file such as `new-stories.json` with a `stories` list in the same planning format used above, then pass it with `--file`. If the file lists an existing unfinished story, include its full acceptance criteria, because a story listed without them has its criteria cleared:

```bash
node scripts/genesis-state.js requirement add --text "Add a sales chart." --file new-stories.json
```

Adding a requirement creates a new backlog revision and invalidates the previous backlog approval. Completed stories stay unchanged. Approve the new revision, then choose the next story:

```bash
node scripts/genesis-state.js backlog approve --confirm human
node scripts/genesis-state.js eligible
```

**Known limitation:** `step-complete` does not yet check approvals again, so a story that is already running can continue to advance after a requirement changes, and a story migrated from an older version can advance through `step-complete` before it is approved. A fix is in progress in [PR #40](https://github.com/Leftyshields/project-genesis/pull/40). Until then, reapprove the backlog and check the active story yourself before letting it continue.

## How Genesis works

Each story follows nine steps in a fixed order, organized into three groups:

| Group | Step | Cursor command | Purpose |
| --- | --- | --- | --- |
| **Plan** | 1. Capture | `/capture_issue` | Define the problem and intended outcome |
| | 2. Explore | `/explore` | Examine requirements, constraints, and risks |
| | 3. Design | `/design_decisions` | Record the important technical and UX choices |
| | 4. Plan | `/create_plan` | Break the work into implementation steps |
| | 5. Check readiness | `/pre_implementation_checklist` | Verify the plan before coding |
| **Build** | 6. Execute | `/execute_plan` | Implement the approved approach |
| **Validate** | 7. Review | `/code_review` | Check correctness, security, and code quality |
| | 8. QA | `/qa_checklist` | Run automated checks and identify manual tests |
| | 9. Postmortem | `/postmortem` | Capture outcomes and opportunities to improve |

Genesis keeps artifacts between steps so the next stage works from documented decisions rather than reconstructing intent from chat history. These artifacts include captured requirements, exploration notes, design decisions, the implementation plan, readiness checks, review findings, test results, manual QA items, and the postmortem.

### Interactive or autonomous

| | Interactive | Autonomous |
| --- | --- | --- |
| Start a single run | `/genesis_run --interactive` | `/genesis_run --autonomous` |
| Progress | One stage at a time with confirmation | Continues through remaining stages without confirmation prompts |
| Best for | Unclear requirements, major design decisions, riskier work | Familiar, clear tasks |
| Human responsibility | Review each handoff | Review results, deferred QA, and decisions with high risk |

You can also run individual step commands. In the original workflow for a single issue, switch an interactive run to autonomous by adding `--autonomous` to the next step, for example `/execute_plan --autonomous`. For a story under project governance, use `mode switch`.

The orchestrator tracks step completion and validates required artifacts. Autonomous runs can fix straightforward review findings and retry certain tests, but they cannot reliably validate all business logic or security assumptions. For a completed issue, start a fresh run rather than carrying over its completed step state.

During QA, each test run saves its own evidence, and only the newest result counts. Do not delete QA history. See [Genesis State v1](docs/GENESIS_STATE_V1.md#qa-test-runs-with-run-ids).

For more detail, see the [full workflow reference](.cursor/commands/workflow.md), the [run orchestrator reference](.cursor/commands/genesis_run.md), and [Workflow Course](docs/WORKFLOW_COURSE.md).

## Upgrading and migrating

**After an upgrade, a story that was already in progress needs one `approve-start --confirm human` before it resumes.** This includes a legacy run that is still on its first step or halted partway through. If migration created no backlog, create one with `backlog set` first. Then approve the backlog:

```bash
node scripts/genesis-state.js backlog approve --confirm human
node scripts/genesis-state.js approve-start wi_login --confirm human
node scripts/genesis-state.js start-story wi_login
```

A backlog saved by an earlier version has no approval record, so none of its stories are eligible until you approve it once. Newer versions also check input more strictly, so a file an older version accepted may now be rejected.

### The original workflow

The original `genesis-run` workflow keeps working, even after `init-project`, until you migrate a run or start a story. Slash commands follow the governed and legacy rules described in [genesis_run.md](.cursor/commands/genesis_run.md).

To import an existing run into project state:

```bash
node scripts/genesis-state.js init-project --project-id my_app
node scripts/genesis-state.js migrate --work-item-id wi_legacy
```

Run `init-project` only if the project has not been initialized yet. To undo a migration:

```bash
node scripts/genesis-state.js migrate rollback
```

If the work item changed after migration, rollback is refused unless you add `--force`. With `--force`, rollback can remove files that migration created. A legacy run that already reached postmortem stays as it is and cannot be resumed for new work.

`status` can also repair derived state when governance is engaged. It rebuilds the scoped `run_config.json` from the work item and fills in missing `decisions.tsv` rows. If another command holds the store lock, `status` only reads and changes nothing. It exits with code 1 if it finds state it cannot repair.

## Planned

**None of the multiplayer features in this section are available today.** Genesis is designed so that one internal architecture can eventually support one or more creators, while preserving the familiar workflow for a single creator (D4).

| Planned feature | Purpose |
| --- | --- |
| Guided Project Definition wizard | Give creators simpler conversational guidance during ideation and planning. The core Project Definition flow already works through the commands above. |
| Authenticated approvals (D14) | Verify which creator approved a decision and prevent agents from granting themselves authority. |
| Reconcile automation | Bring together individual ideas and resolve differences in vision, scope, priorities, and roadmap into shared intent. It is planned to be available during Project Definition and during any of the nine steps. |
| Pilot with two creators | Test collaboration with two people working toward the same approved project definition. |
| Concurrent development (D13) | Let several creators develop independent work items at the same time, with versioned shared state. Ownership and conflict handling are still open decisions. |
| Collective learning | Keep lessons about friction local to the project and share validated improvements back to the main Genesis repository through pull requests. How those submissions are approved is still open. |

The planned order is:

1. Check approvals at every step, not only when a story starts.
2. Run a solo pilot on a real product, from the first idea to an operational project and at least one requirement added after launch.
3. Add authenticated governance and Reconcile, then run the pilot with two creators.
4. Add concurrent development.
5. Add collective learning that improves Genesis for everyone.

### Intended multiplayer process (planned, not available)

The following describes the intended experience. Several details are proposals, and some decisions are still open.

1. **Capture ideas separately.** Each creator works through their own coding agent. Using Capture Issues as the starting point for collaboration is the working direction, but it has not been finally decided.
2. **Reconcile differences.** Genesis brings the creators' ideas together and helps them resolve differences about the product vision, epics, priorities, and roadmap.
3. **Agree on a shared definition.** The creators approve shared project intent. Shared project context lives in the repository, separate from conversation history and private local context.
4. **Confirm approvals with verified identity.** Authenticated approvals replace today's local confirmation flag, so Genesis can tell a creator's approval from an agent's action.
5. **Develop stories.** Initially, the pilot with two creators will build on the existing workflow. Later, creators will be able to work on independent stories concurrently.
6. **Onboard and reconcile changes.** New collaborators are intended to join through their own agent. Reconcile can be used again when shared decisions change, to identify the affected epics, stories, and active plans.
7. **Learn together.** Genesis reflects on friction in how people use it. Learnings stay local, improve the project, and flow back to the originating Genesis repository as pull requests.

See the [multiplayer design intake](https://github.com/Leftyshields/project-genesis/blob/main/docs/design/multiplayer-intake.md) and the [decision register](https://github.com/Leftyshields/project-genesis/blob/main/docs/design/multiplayer-open-decisions.md) for what has been agreed and what remains open.

## The architecture: Genesis, Genome, and Organism

The development workflow is one part of the project. Genesis also includes an experimental runtime driven by a blueprint.

```text
Creator's intent
      |
      v
Genesis (workflow of nine steps)
      |
      v
Genome (.genome/ blueprint files)
      |
      v
Organism (guarded runtime)
```

| Term | Meaning |
| --- | --- |
| **Genesis** | The planning and development workflow operated through Cursor commands |
| **Genome** | Structured blueprint files stored in `.genome/` |
| **Organism** | The runtime that loads a genome, checks guardrails, and executes a path |
| **Blueprint document** | The framework design explanation in [docs/BLUEPRINT.md](docs/BLUEPRINT.md), not the runtime's input |

The runtime consumes the **Genome**, not the original prompt. This lets the runtime operate from an explicit specification that you can inspect.

### Running the included runtime

From a Genesis project directory, use these **terminal** commands:

```bash
node scripts/run-path.js .genome/mission.md
node scripts/build.js
```

The runtime loads `.genome/`, applies guardrails, and decomposes the work into a hierarchy: organs, then tissues, then cells, then molecules. Only the leaf molecules execute code. Each invocation follows one path rather than executing the entire hierarchy at once.

Genome files include `mission.md`, `constraints.md`, `decomposition_rules.md`, `role_library/`, and `contracts/handoffs.md`. Optional policies include `guardrails.md` and `repair_policy.md`.

**Important:** The runtime's `.genome/mission.md` is framework configuration, not a substitute for your application's product requirements. See [Product vs. Genome Mission](docs/PRODUCT_VS_GENOME_MISSION.md) and the [runtime API reference](lib/README.md).

## UX and interaction principles

Genesis treats the user experience as part of engineering, not a visual polish step added after coding. For changes that involve a user interface, its [UX laws skill](.cursor/skills/ux-laws/SKILL.md) informs design, planning, implementation, and QA.

The principles help the agent reason about:

* **Choices and cognitive load:** keep choices understandable and organize complex options.
* **Interaction and input:** make targets usable, rely on familiar patterns, accept imperfect input, and provide validation.
* **Information hierarchy:** use grouping, spacing, emphasis, and order to make interfaces easier to scan.
* **Feedback and flow:** communicate progress, status, and outcomes so users know what happened and what comes next.
* **Scope and complexity:** favor the essential experience, while recognizing complexity that cannot simply be removed.

Rather than applying every guideline mechanically, Genesis identifies the decision, reads the matching part of its [decision context map](.cursor/skills/ux-laws/references/decision-context-map.md), and records the relevant tradeoff. If principles conflict, the agent should name the tension and resolve it explicitly.

In **interactive mode**, you can participate in that decision. In **autonomous mode**, the agent applies the documented default and logs its reasoning without pausing. QA then revisits UX decisions, but real browser and user testing remain important.

The goal is **intentional interaction design** alongside maintainable code, so the software makes sense to the people using it.

## Working in an instantiated project

The installer does not copy `.github/`, so your project does not inherit Genesis CI or have its workflows overwritten. It also does not copy `docs/design/` or existing project state under `.genesis/project/`. After installation, add your own CI and enable GitHub secret scanning and push protection, or use a tool like GitGuardian.

1. Copy [the architecture template](docs/ARCHITECTURE_TEMPLATE.md) to `docs/ARCHITECTURE.md` and document your actual entry points.
2. Copy [the development runbook template](docs/DEV_RUNBOOK_TEMPLATE.md) to `docs/DEV_RUNBOOK.md` and update it as your project evolves.
3. Read [Product vs. Genome Mission](docs/PRODUCT_VS_GENOME_MISSION.md) to keep application requirements separate from runtime configuration.

Installer options:

* `--force`: allow copying into a destination that already contains files, overwriting matching files.
* `--no-verify`: skip the verification script that runs after copying.

To diagnose a verification failure inside an instantiated project, run:

```bash
sh scripts/verify-genesis.sh
```

## Troubleshooting

### Store lock errors (`.store.lock`)

Genesis fails closed when its store lock is busy. If `.genesis/project/.store.lock` already exists, Genesis refuses any command that changes state. It never takes over or deletes an existing lock automatically, even if the lock looks old or its process appears to have stopped.

Read only inspection such as `status`, `eligible`, and `artifact-path` still works while the lock is busy. Wait for the running command to finish and retry. If the lock was left behind, recover it manually by following [Store lock recovery](docs/GENESIS_STATE_V1.md#store-lock-recovery). That procedure requires stopping every Genesis process on every host that uses the repository before you delete the lock. After recovering, run `status` and review the command that was interrupted.

## Documentation

| Resource | What you'll find |
| --- | --- |
| [Workflow reference](.cursor/commands/workflow.md) | Commands, gates, and common mistakes for each step |
| [Run orchestrator](.cursor/commands/genesis_run.md) | Interactive and autonomous execution behavior |
| [Genesis State v1](docs/GENESIS_STATE_V1.md) | Project and story state, upgrades, QA runs, and lock recovery |
| [Project Definition onboarding](https://github.com/Leftyshields/project-genesis/blob/main/docs/design/project-definition-onboarding-v1.md) | The Project Definition flow and its commands |
| [Multiplayer design intake](https://github.com/Leftyshields/project-genesis/blob/main/docs/design/multiplayer-intake.md) | Planned collaboration and open questions |
| [Workflow Course](docs/WORKFLOW_COURSE.md) | Examples and common mistakes |
| [Framework blueprint](docs/BLUEPRINT.md) | Architecture and design model |
| [Runtime API](lib/README.md) | Genome loading and execution |
| [UX laws skill](.cursor/skills/ux-laws/SKILL.md) | Contextual UX guidance |
| [Validation checklist](docs/VALIDATION_STORY_12.md) | Acceptance and verification story |
| [Roadmap](docs/backlog.md) | Planned work |

## License

MIT
