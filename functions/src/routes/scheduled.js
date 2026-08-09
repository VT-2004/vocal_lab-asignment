const cronParser = require("cron-parser");
const { hasuraAdmin } = require("../hasuraClient");
const { triggerRunInternal } = require("../engine");

/**
 * POST /triggers/webhook/:workflow_id
 * External systems hit this to start a run (the "Webhook" trigger type).
 * Auth is a shared secret, not a user session — this endpoint is
 * intentionally NOT behind Hasura permissions since the caller has no
 * nhost account at all.
 */
async function webhookTriggerHandler(req, res) {
  try {
    const providedSecret = req.header("x-webhook-secret");
    if (providedSecret !== process.env.WEBHOOK_TRIGGER_SECRET) {
      return res.status(401).json({ message: "Invalid webhook secret." });
    }

    const { workflow_id } = req.params;

    const data = await hasuraAdmin(
      `query ($wid: uuid!) {
        workflow_triggers(where: {workflow_id: {_eq: $wid}, type: {_eq: webhook}, is_enabled: {_eq: true}}) {
          id
        }
      }`,
      { wid: workflow_id }
    );
    if (!data.workflow_triggers.length) {
      return res.status(404).json({ message: "No enabled webhook trigger for this workflow." });
    }

    const runId = await triggerRunInternal(workflow_id, "webhook");
    if (!runId) return res.status(429).json({ message: "Could not start run (inactive workflow or quota exhausted)." });

    res.json({ run_id: runId, status: "pending" });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
}

/**
 * POST /scheduled/dispatch — hit every 5 min by the Hasura cron trigger.
 * Implements the "Scheduled — cron-based" trigger type: evaluates each
 * enabled scheduled trigger's cron expression against "has this fired
 * since it was last checked".
 */
async function scheduledDispatchHandler(req, res) {
  try {
    const providedSecret = req.header("x-scheduler-secret");
    if (providedSecret !== process.env.SCHEDULER_SECRET) {
      return res.status(401).json({ message: "Invalid scheduler secret." });
    }

    const data = await hasuraAdmin(
      `query {
        workflow_triggers(where: {type: {_eq: scheduled}, is_enabled: {_eq: true}}) {
          id workflow_id config
        }
      }`
    );

    const now = new Date();
    const fired = [];

    for (const trig of data.workflow_triggers) {
      const cron = trig.config?.cron;
      if (!cron) continue;
      try {
        const interval = cronParser.parseExpression(cron, { currentDate: new Date(now.getTime() - 5 * 60 * 1000) });
        const nextFromFiveMinAgo = interval.next().toDate();
        // If the cron's next fire time from 5 minutes ago falls within
        // this window, it's due now (simple poll-based scheduler —
        // good enough for a 5-minute-resolution cron dispatcher).
        if (nextFromFiveMinAgo <= now) {
          const runId = await triggerRunInternal(trig.workflow_id, "scheduled");
          fired.push({ workflow_id: trig.workflow_id, run_id: runId });
        }
      } catch (e) {
        console.warn(`Bad cron expression on trigger ${trig.id}: ${cron}`);
      }
    }

    res.json({ fired });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message });
  }
}

module.exports = { webhookTriggerHandler, scheduledDispatchHandler };
