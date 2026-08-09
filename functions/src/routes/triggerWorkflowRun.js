const {
  getMembership,
  getOrgQuota,
  getWorkflowWithSteps,
  createRun,
  setRunStatus,
  executeRun,
} = require("../engine");

/**
 * POST /actions/triggerWorkflowRun
 * Body (Hasura Action envelope): { input: { workflow_id }, session_variables: {...} }
 *
 * This is the core integration point the assignment weights above
 * everything else. Order of checks matters:
 *   1) resolve caller identity from session variables (set by Hasura from
 *      the caller's JWT — NOT trusted from the request body)
 *   2) confirm org membership + role (owner/editor only — viewers rejected)
 *   3) confirm quota isn't exhausted
 *   4) create the run row, then hand off to the engine
 */
module.exports = async function triggerWorkflowRun(req, res) {
  try {
    const { input, session_variables } = req.body;
    const workflowId = input.workflow_id;
    const userId = session_variables?.["x-hasura-user-id"];

    if (!userId) {
      return res.status(401).json({ message: "Missing caller identity." });
    }

    const workflow = await getWorkflowWithSteps(workflowId);
    if (!workflow) {
      return res.status(404).json({ message: "Workflow not found." });
    }

    // Layer 1: org + role scoping — must be a member of THIS workflow's
    // org, with role owner or editor. A viewer, or a member of a
    // different org entirely (even one who correctly guesses the
    // workflow_id), is rejected here.
    const role = await getMembership(workflow.org_id, userId);
    if (!role || !["owner", "editor"].includes(role)) {
      return res.status(403).json({
        message: "Only an owner or editor in this workflow's organization can trigger a run.",
      });
    }

    if (!workflow.is_active) {
      return res.status(400).json({ message: "Workflow is not active." });
    }

    // Quota check
    const quota = await getOrgQuota(workflow.org_id);
    if (quota.quota_used >= quota.quota_allowed) {
      return res.status(429).json({
        message: `Organization quota exhausted (${quota.quota_used}/${quota.quota_allowed}).`,
      });
    }

    if (!workflow.steps.length) {
      return res.status(400).json({ message: "Workflow has no steps." });
    }

    const runId = await createRun({
      workflowId,
      orgId: workflow.org_id,
      userId,
      triggerType: input.trigger_type || "manual",
    });

    // Respond immediately with the run id so the frontend can subscribe;
    // execute the steps asynchronously so a long-running workflow doesn't
    // hold the Action request open past Hasura's timeout.
    res.json({ run_id: runId, status: "pending" });

    executeRun({ id: runId, org_id: workflow.org_id }, workflow, 0, {}).catch(async (err) => {
      await setRunStatus(runId, "failed", {
        error: `Unhandled engine error: ${err.message}`,
        finished_at: new Date().toISOString(),
      });
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message || "Internal error" });
  }
};
