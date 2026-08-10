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

async function getRole(orgId, userId) {
  const data = await hasuraAdmin(
    `query ($orgId: uuid!, $userId: uuid!) {
      org_members(where: {org_id: {_eq: $orgId}, user_id: {_eq: $userId}}) { role }
    }`,
    { orgId, userId }
  );
  return data.org_members[0]?.role ?? null;
}

/**
 * GET /me/workflows/:id
 * Returns { workflow, steps, triggers, quota, role } for the caller,
 * computed server-side via the admin secret (see routes/myOrgs.js for
 * why: relationship-permission queries proved unreliable under real JWT
 * auth on this hosted Hasura instance; flat queries via admin secret
 * have been 100% reliable throughout testing).
 */
async function getWorkflow(req, res) {
  try {
    const userId = decodeUserId(req);
    if (!userId) return res.status(401).json({ message: "Missing bearer token." });
    const { id } = req.params;

    const wfData = await hasuraAdmin(
      `query ($id: uuid!) {
        workflows_by_pk(id: $id) { id name org_id }
      }`,
      { id }
    );
    const workflow = wfData.workflows_by_pk;
    if (!workflow) return res.status(404).json({ message: "Workflow not found." });

    const role = await getRole(workflow.org_id, userId);
    if (!role) return res.status(403).json({ message: "Not a member of this workflow's organization." });

    const data = await hasuraAdmin(
      `query ($workflowId: uuid!, $orgId: uuid!) {
        workflow_steps(where: {workflow_id: {_eq: $workflowId}}, order_by: {step_order: asc}) {
          id step_order type name config
        }
        workflow_triggers(where: {workflow_id: {_eq: $workflowId}}) {
          id type config is_enabled
        }
        organizations_by_pk(id: $orgId) { quota_used quota_allowed }
      }`,
      { workflowId: id, orgId: workflow.org_id }
    );

    res.json({
      workflow,
      steps: data.workflow_steps,
      triggers: data.workflow_triggers,
      quota: data.organizations_by_pk,
      role,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message || "Internal error" });
  }
}

/**
 * POST /me/workflows/:id/steps
 * Body: { type, name, config }
 * Enforces Layer 1 (owner/editor) and Layer 2 (db_write/notify need
 * owner) in code, then inserts via admin secret.
 */
async function addStep(req, res) {
  try {
    const userId = decodeUserId(req);
    if (!userId) return res.status(401).json({ message: "Missing bearer token." });
    const { id } = req.params;
    const { type, name, config } = req.body;

    const wfData = await hasuraAdmin(
      `query ($id: uuid!) { workflows_by_pk(id: $id) { id org_id } }`,
      { id }
    );
    const workflow = wfData.workflows_by_pk;
    if (!workflow) return res.status(404).json({ message: "Workflow not found." });

    const role = await getRole(workflow.org_id, userId);
    if (!role || !["owner", "editor"].includes(role)) {
      return res.status(403).json({ message: "Only an owner or editor can add steps." });
    }
    if (["db_write", "notify"].includes(type) && role !== "owner") {
      return res.status(403).json({ message: `Only an owner can add a '${type}' step.` });
    }

    const stepsData = await hasuraAdmin(
      `query ($workflowId: uuid!) {
        workflow_steps(where: {workflow_id: {_eq: $workflowId}}, order_by: {step_order: desc}, limit: 1) { step_order }
      }`,
      { workflowId: id }
    );
    const nextOrder = (stepsData.workflow_steps[0]?.step_order ?? 0) + 1;

    const inserted = await hasuraAdmin(
      `mutation ($workflowId: uuid!, $order: Int!, $type: step_type!, $name: String!, $config: jsonb!) {
        insert_workflow_steps_one(object: {workflow_id: $workflowId, step_order: $order, type: $type, name: $name, config: $config}) { id }
      }`,
      { workflowId: id, order: nextOrder, type, name, config }
    );

    res.json({ id: inserted.insert_workflow_steps_one.id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message || "Internal error" });
  }
}

/**
 * POST /me/workflows/:id/triggers
 * Body: { type, config }
 * Enforces Layer 1 (owner/editor) and Layer 2 (webhook needs owner).
 */
async function addTrigger(req, res) {
  try {
    const userId = decodeUserId(req);
    if (!userId) return res.status(401).json({ message: "Missing bearer token." });
    const { id } = req.params;
    const { type, config } = req.body;

    const wfData = await hasuraAdmin(
      `query ($id: uuid!) { workflows_by_pk(id: $id) { id org_id } }`,
      { id }
    );
    const workflow = wfData.workflows_by_pk;
    if (!workflow) return res.status(404).json({ message: "Workflow not found." });

    const role = await getRole(workflow.org_id, userId);
    if (!role || !["owner", "editor"].includes(role)) {
      return res.status(403).json({ message: "Only an owner or editor can add triggers." });
    }
    if (type === "webhook" && role !== "owner") {
      return res.status(403).json({ message: "Only an owner can add a webhook trigger." });
    }

    const inserted = await hasuraAdmin(
      `mutation ($workflowId: uuid!, $type: trigger_type!, $config: jsonb!) {
        insert_workflow_triggers_one(object: {workflow_id: $workflowId, type: $type, config: $config}) { id }
      }`,
      { workflowId: id, type, config }
    );

    res.json({ id: inserted.insert_workflow_triggers_one.id });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message || "Internal error" });
  }
}

module.exports = { getWorkflow, addStep, addTrigger };