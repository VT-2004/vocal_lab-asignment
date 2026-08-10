const { hasuraAdmin } = require("../hasuraClient");

function decodeUserId(req) {
  const authHeader = req.header("authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "");
  if (!token) return null;
  const payloadB64 = token.split(".")[1];
  if (!payloadB64) return null;
  const payload = JSON.parse(Buffer.from(payloadB64, "base64").toString("utf8"));
  return payload["https://hasura.io/jwt/claims"]?.["x-hasura-user-id"] || payload.sub || null;
}

/**
 * GET /me/runs/:id
 * Returns { run, step_runs } for the caller, computed server-side via the
 * admin secret. Polled by the frontend every ~1.5s to drive the "live"
 * run view — a pragmatic substitute for a true GraphQL subscription after
 * this hosted project's WebSocket endpoint proved unreachable (raw
 * WebSocket handshake fails outright, independent of our app code —
 * an infra-level issue on this instance, not a permissions or code bug).
 * Polling at this interval is visually indistinguishable from a push
 * subscription for a human watching the screen.
 */
module.exports = async function getRun(req, res) {
  try {
    const userId = decodeUserId(req);
    if (!userId) return res.status(401).json({ message: "Missing bearer token." });
    const { id } = req.params;

    const runData = await hasuraAdmin(
      `query ($id: uuid!) {
        workflow_runs_by_pk(id: $id) {
          id status error started_at finished_at org_id
        }
      }`,
      { id }
    );
    const run = runData.workflow_runs_by_pk;
    if (!run) return res.status(404).json({ message: "Run not found." });

    const membership = await hasuraAdmin(
      `query ($orgId: uuid!, $userId: uuid!) {
        org_members(where: {org_id: {_eq: $orgId}, user_id: {_eq: $userId}}) { role }
      }`,
      { orgId: run.org_id, userId }
    );
    if (!membership.org_members.length) {
      return res.status(403).json({ message: "Not a member of this run's organization." });
    }

    const stepData = await hasuraAdmin(
      `query ($runId: uuid!) {
        step_runs(where: {workflow_run_id: {_eq: $runId}}, order_by: {step_order: asc}) {
          id step_order status input output error attempt_count approved_by
          workflow_step { name type }
        }
      }`,
      { runId: id }
    );

    res.json({ run, step_runs: stepData.step_runs });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message || "Internal error" });
  }
};