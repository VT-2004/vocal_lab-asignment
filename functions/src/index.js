require("dotenv").config({ path: "../.env" });
require("dotenv").config(); // also load local .env if present

const express = require("express");
const triggerWorkflowRun = require("./routes/triggerWorkflowRun");
const approveStep = require("./routes/approveStep");
const { notifyHandler, databaseEventHandler } = require("./routes/events");
const { webhookTriggerHandler, scheduledDispatchHandler } = require("./routes/scheduled");

const app = express();
app.use(express.json());

// Hasura Actions
app.post("/actions/triggerWorkflowRun", triggerWorkflowRun);
app.post("/actions/approveStep", approveStep);

// Hasura Event Triggers
app.post("/events/notify", notifyHandler);
app.post("/events/database-event", databaseEventHandler);

// External-facing webhook trigger + internal cron dispatcher
app.post("/triggers/webhook/:workflow_id", webhookTriggerHandler);
app.post("/scheduled/dispatch", scheduledDispatchHandler);

app.get("/health", (_req, res) => res.json({ ok: true }));

const port = process.env.ACTION_HANDLER_PORT || 4000;
app.listen(port, () => {
  console.log(`Action handler listening on :${port}`);
});
