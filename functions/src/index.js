require("dotenv").config({ path: "../.env" });
require("dotenv").config(); // also load local .env if present

const express = require("express");
const triggerWorkflowRun = require("./routes/triggerWorkflowRun");
const approveStep = require("./routes/approveStep");
const { notifyHandler, databaseEventHandler } = require("./routes/events");
const { webhookTriggerHandler, scheduledDispatchHandler } = require("./routes/scheduled");
const myOrganizations = require("./routes/myOrgs");
const { getWorkflow, addStep, addTrigger } = require("./routes/myWorkflow");
const getRun = require("./routes/myRun");
const { listWorkflows, createWorkflow } = require("./routes/myWorkflowsList");

const app = express();
app.use(express.json());

// Minimal CORS so the browser (localhost:3000) can call this service
// (localhost:4000) directly for the /me/* endpoints. Hasura Actions and
// Event Triggers are server-to-server and don't need this, but this is
// simplest applied globally for local dev.
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", "*");
  res.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
  res.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

// Hasura Actions
app.post("/actions/triggerWorkflowRun", triggerWorkflowRun);
app.post("/actions/approveStep", approveStep);

// Hasura Event Triggers
app.post("/events/notify", notifyHandler);
app.post("/events/database-event", databaseEventHandler);

// External-facing webhook trigger + internal cron dispatcher
app.post("/triggers/webhook/:workflow_id", webhookTriggerHandler);
app.post("/scheduled/dispatch", scheduledDispatchHandler);

// Pragmatic workaround endpoint (see routes/myOrgs.js) — fetches the
// caller's org memberships via the admin secret server-side, working
// around a platform quirk with JWT-authenticated relationship queries.
app.get("/me/organizations", myOrganizations);
app.get("/me/workflows/:id", getWorkflow);
app.post("/me/workflows/:id/steps", addStep);
app.post("/me/workflows/:id/triggers", addTrigger);
app.get("/me/runs/:id", getRun);
app.get("/me/orgs/:orgId/workflows", listWorkflows);
app.post("/me/orgs/:orgId/workflows", createWorkflow);

app.get("/health", (_req, res) => res.json({ ok: true }));

const port = process.env.ACTION_HANDLER_PORT || 4000;
app.listen(port, () => {
  console.log(`Action handler listening on :${port}`);
});