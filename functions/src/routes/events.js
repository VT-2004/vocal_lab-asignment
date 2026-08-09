const fetch = require("node-fetch");
const { hasuraAdmin } = require("../hasuraClient");
const { triggerRunInternal } = require("../engine");

/**
 * POST /events/notify — Hasura Event Trigger on step_runs (insert/update status)
 * Implements the `notify` step type as an Event Trigger rather than
 * inline code in the run engine, per the assignment.
 */
async function notifyHandler(req, res) {
  try {
    const { event, table } = req.body;
    if (table.name !== "step_runs") return res.status(200).json({ skipped: true });

    const row = event.data.new;
    if (!row || row.status !== "succeeded") return res.status(200).json({ skipped: true });

    const data = await hasuraAdmin(
      `query ($id: uuid!) {
        step_runs_by_pk(id: $id) {
          workflow_step { type config name }
          workflow_run { id org_id }
          output
        }
      }`,
      { id: row.id }
    );
    const sr = data.step_runs_by_pk;
    if (!sr || sr.workflow_step.type !== "notify") {
      return res.status(200).json({ skipped: true });
    }

    const message =
      sr.workflow_step.config.message_template ||
      `Workflow run ${sr.workflow_run.id} reached step "${sr.workflow_step.name}".`;

    if (process.env.SLACK_WEBHOOK_URL) {
      await fetch(process.env.SLACK_WEBHOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: message }),
      });
    } else {
      console.log(`[notify:stub] ${message}`);
    }

    res.json({ notified: true });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
}

/**
 * POST /events/database-event — Hasura Event Trigger on orders (insert)
 * Implements the "database event" trigger type: a row change in a
 * watched table auto-starts any workflow whose trigger config points
 * at that table, for that row's org.
 */
async function databaseEventHandler(req, res) {
  try {
    const { event, table } = req.body;
    const row = event.data.new;
    if (!row) return res.status(200).json({ skipped: true });

    const data = await hasuraAdmin(
      `query ($orgId: uuid!, $table: String!) {
        workflow_triggers(where: {
          type: {_eq: database_event},
          is_enabled: {_eq: true},
          config: {_contains: {table: $table}},
          workflow: {org_id: {_eq: $orgId}}
        }) {
          workflow_id
        }
      }`,
      { orgId: row.org_id, table: table.name }
    );

    const results = [];
    for (const t of data.workflow_triggers) {
      const runId = await triggerRunInternal(t.workflow_id, "database_event");
      results.push({ workflow_id: t.workflow_id, run_id: runId });
    }
    res.json({ triggered: results });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
}

module.exports = { notifyHandler, databaseEventHandler };
