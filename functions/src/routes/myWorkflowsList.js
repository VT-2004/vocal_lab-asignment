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
 * GET /me/orgs/:orgId/workflows
 * Lists workflows for an org (id, name, step/trigger counts, latest run
 * status) via the admin secret, same reliability pattern as the other
 * /me/* endpoints — avoids the nested-relationship query that proved
 * unreliable under real JWT auth on this hosted Hasura instance.
 */
async function listWorkflows(req, res) {
  try {
    const userId = decodeUserId(req);
    if (!userId) return res.status(401).json({ message: "Missing bearer token." });
    const { orgId } = req.params;

    const membership = await hasuraAdmin(
      `query ($orgId: uuid!, $userId: uuid!) {
        org_members(where: {org_id: {_eq: $orgId}, user_id: {_eq: $userId}}) { role }
      }`,
      { orgId, userId }
    );
    const role = membership.org_members[0]?.role;
    if (!role) return res.status(403).json({ message: "Not a member of this organization." });

    const data = await hasuraAdmin(
      `query ($orgId: uuid!) {
        workflows(where: {org_id: {_eq: $orgId}}, order_by: {created_at: desc}) {
          id
          name
          description
        }
      }`,
      { orgId }
    );

    // Fetch step/trigger counts + latest run status per workflow, flat
    // queries only (no nested relationship traversal).
    const enriched = await Promise.all(
      data.workflows.map(async (w) => {
        const extra = await hasuraAdmin(
          `query ($workflowId: uuid!) {
            workflow_steps_aggregate(where: {workflow_id: {_eq: $workflowId}}) {
              aggregate { count }
            }
            workflow_triggers(where: {workflow_id: {_eq: $workflowId}}) { type }
            workflow_runs(where: {workflow_id: {_eq: $workflowId}}, order_by: {started_at: desc}, limit: 1) {
              status
            }
          }`,
          { workflowId: w.id }
        );
        return {
          ...w,
          step_count: extra.workflow_steps_aggregate.aggregate.count,
          trigger_types: extra.workflow_triggers.map((t) => t.type),
          last_run_status: extra.workflow_runs[0]?.status ?? null,
        };
      })
    );

    res.json({ workflows: enriched, role });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message || "Internal error" });
  }
}

/**
 * POST /me/orgs/:orgId/workflows
 * Body: { name }
 */
async function createWorkflow(req, res) {
  try {
    const userId = decodeUserId(req);
    if (!userId) return res.status(401).json({ message: "Missing bearer token." });
    const { orgId } = req.params;
    const { name } = req.body;

    const membership = await hasuraAdmin(
      `query ($orgId: uuid!, $userId: uuid!) {
        org_members(where: {org_id: {_eq: $orgId}, user_id: {_eq: $userId}}) { role }
      }`,
      { orgId, userId }
    );
    const role = membership.org_members[0]?.role;
    if (!role || !["owner", "editor"].includes(role)) {
      return res.status(403).json({ message: "Only an owner or editor can create workflows." });
    }

    const inserted = await hasuraAdmin(
      `mutation ($orgId: uuid!, $name: String!, $createdBy: uuid!) {
        insert_workflows_one(object: {org_id: $orgId, name: $name, created_by: $createdBy}) { id }
      }`,
      { orgId, name, createdBy: userId }
    );

    res.json({ id: inserted.insert_workflows_one.id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message || "Internal error" });
  }
}

module.exports = { listWorkflows, createWorkflow };