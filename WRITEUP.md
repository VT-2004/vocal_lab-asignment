# Write-up

## Schema reasoning

The schema follows the required chain `org → members → workflows →
steps/triggers`, `workflow → runs → step_runs`, with a few deliberate
choices:

- **`workflow_steps.config` and `workflow_triggers.config` are JSONB.**
  Six step types and four trigger types each want different shapes of
  configuration (a prompt string vs. a cron expression vs. an HTTP
  method+URL). A rigid column-per-type schema would mean constant
  migrations as step types evolve; JSONB keeps the table generic while
  the *application layer* (the run engine) owns the meaning of each
  shape. The trade-off — no DB-level validation of config contents — is
  acceptable here because the engine validates at execution time and
  fails that step_run with a clear error rather than corrupting state.
- **`step_runs` is a full audit log, not just a status flag.** It carries
  `input`, `output`, `error`, `attempt_count`, and `approved_by`/
  `approved_at` per row, so a run's entire history — including retries
  and who cleared a gate — is reconstructable from the table alone,
  which is also exactly what the live subscription streams from.
- **`workflow_runs`/`step_runs` have no user-writable permissions at
  all.** Every write goes through the Action handler using the Hasura
  admin secret. This isn't just tidiness — it's what makes "a user can't
  fabricate a fake `succeeded` run or tamper with another org's run by
  guessing an ID" trivially true: there is no GraphQL mutation path into
  those tables for the `user` role, so there's nothing to exploit.
- **`orders` exists as a small, concrete demo table** for `db_write`'s
  destination and the `database_event` trigger's source, since the
  assignment says step/trigger config is otherwise arbitrary — a real
  product would let `db_write`/`database_event` point at any table the
  org owns, but that needs a table registry + dynamic Hasura metadata
  reload, which is out of scope for the assignment's timebox.

## How the two permission layers are enforced differently

**Layer 1 (org + role scoping)** lives entirely in Hasura's declarative
permission system — no application code touches it. Every `select`/
`insert`/`update`/`delete` permission on `workflows`, `workflow_steps`,
`workflow_triggers`, `org_members`, etc. is a boolean expression built
from `_exists` against `org_members`, matching **both**
`X-Hasura-User-Id` **and** the row's own `org_id`. That "and" is the
whole point: checking role without also checking org_id would let an
editor in Org A act on Org B's rows just because the role name matches.
Because this is enforced by Hasura itself at the GraphQL layer, it's
airtight against ID guessing — a user querying `workflows(where: {id:
{_eq: "<guessed-uuid>"}})` for a workflow outside their org gets an
empty result, not a permission error that would leak "yes, that ID
exists."

**Layer 2 (step-level gating)** is split across two enforcement points
depending on *when* the decision can be made:

- **Creation-time gating** (only an owner may add a `db_write`, `notify`
  step, or `webhook` trigger) is still a static row-shape question — "is
  this specific insert, by this specific person, into this specific
  org, of this specific type, allowed?" — so it's expressed the same way
  as Layer 1: a Hasura permission `check` boolean, just with an extra
  `_or` branch keyed off the row's `type` column.
- **Execution-time gating** (clearing an `approval_gate`) cannot be a row
  permission at all, because the fact being checked — "is this the step
  that is *currently* paused, in *this* run, and does the approver hold
  a sufficient role *right now*" — depends on runtime state (which
  `step_run` is `awaiting_approval`, what `workflow_runs.status` is) that
  changes moment to moment and needs a resulting side effect (resuming
  the engine), not just a permit/deny on a write. This lives in
  `approveStep.js`: it loads the step_run and its run, confirms both are
  in the expected paused state, re-checks the caller's org+role via the
  same `org_members` lookup Layer 1 uses, and only then flips status and
  calls back into the engine to continue execution from the next step.

## How the approval-gate pause/resume is implemented

`executeRun()` in `engine.js` walks `workflow_steps` in order. When it
hits an `approval_gate` step, it writes that step_run's status as
`awaiting_approval`, sets the parent `workflow_runs.status` to `paused`,
and **returns** — the function call ends; nothing is left blocked or
polling. All state needed to resume (which run, which step_order) is
just sitting in the database rows, which is what the subscription is
already streaming to the frontend.

`approveStep` is a second, independent entry point. On approval, it
marks the gate's `step_run` `succeeded`, looks up the next `step_order`
in that workflow's steps, and calls `executeRun()` again — passing a
`fromIndex` that starts the loop partway through instead of at step 0.
This makes resume just "call the same engine function with a different
starting index," rather than a separate code path that could drift out
of sync with the main run logic. On rejection, it marks the gate step
`failed` and the run `failed` and does not resume.
