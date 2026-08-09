const { hasuraAdmin } = require("../hasuraClient");
const { getMembership, getWorkflowWithSteps, executeRun } = require("../engine");

/**
 * POST /actions/approveStep
 * Body: { input: { step_run_id, decision }, session_variables }
 *
 * This is the concrete example of "step-level gating enforced in the
 * Action handler, not just assumed" — approving/rejecting a paused
 * approval_gate is a mid-execution decision that a static Hasura row
 * permission cannot express (it would need to know "is this the exact
 * step that's currently paused, in this exact run, and is the approver's
 * CURRENT role sufficient" — all runtime facts, not row shape).
 */
module.exports = async function approveStep(req, res) {
  try {
    const { input, session_variables } = req.body;
    const { step_run_id, decision } = input;
    const userId = session_variables?.["x-hasura-user-id"];

    if (!userId) return res.status(401).json({ message: "Missing caller identity." });
    if (!["approve", "reject"].includes(decision)) {
      return res.status(400).json({ message: "decision must be 'approve' or 'reject'." });
    }

    const data = await hasuraAdmin(
      `query ($id: uuid!) {
        step_runs_by_pk(id: $id) {
          id
          status
          workflow_run_id
          workflow_run { id org_id workflow_id status }
        }
      }`,
      { id: step_run_id }
    );
    const stepRun = data.step_runs_by_pk;
    if (!stepRun) return res.status(404).json({ message: "step_run not found." });

    if (stepRun.status !== "awaiting_approval" || stepRun.workflow_run.status !== "paused") {
      return res.status(409).json({ message: "This step is not currently awaiting approval." });
    }

    // Layer 2 check, done here rather than as a DB permission: the
    // approver must be owner/editor in the SAME org as the run — this
    // also transitively blocks a member of a different org, even one
    // who obtained a valid step_run_id by guessing/enumeration, since
    // their membership row simply won't exist for this org_id.
    const role = await getMembership(stepRun.workflow_run.org_id, userId);
    if (!role || !["owner", "editor"].includes(role)) {
      return res.status(403).json({
        message: "Only an owner or editor in this run's organization can approve this step.",
      });
    }

    if (decision === "reject") {
      await hasuraAdmin(
        `mutation ($id: uuid!, $approver: uuid!) {
          update_step_runs_by_pk(pk_columns: {id: $id}, _set: {
            status: failed, error: "Rejected by approver", approved_by: $approver,
            approved_at: "now()", finished_at: "now()"
          }) { id }
        }`,
        { id: step_run_id, approver: userId }
      );
      await hasuraAdmin(
        `mutation ($id: uuid!) {
          update_workflow_runs_by_pk(pk_columns: {id: $id}, _set: {status: failed, error: "Approval gate rejected", finished_at: "now()"}) { id }
        }`,
        { id: stepRun.workflow_run.id }
      );
      return res.json({ step_run_id, status: "failed" });
    }

    // Approved: mark this step_run succeeded, then resume the run from
    // the NEXT step_order.
    await hasuraAdmin(
      `mutation ($id: uuid!, $approver: uuid!) {
        update_step_runs_by_pk(pk_columns: {id: $id}, _set: {
          status: succeeded, approved_by: $approver, approved_at: "now()", finished_at: "now()"
        }) { id step_order }
      }`,
      { id: step_run_id, approver: userId }
    );

    const stepOrderData = await hasuraAdmin(
      `query ($id: uuid!) { step_runs_by_pk(id: $id) { step_order } }`,
      { id: step_run_id }
    );
    const resumeFromOrder = stepOrderData.step_runs_by_pk.step_order + 1;

    const workflow = await getWorkflowWithSteps(stepRun.workflow_run.workflow_id);
    const resumeIndex = workflow.steps.findIndex((s) => s.step_order >= resumeFromOrder);

    res.json({ step_run_id, status: "succeeded" });

    if (resumeIndex === -1) {
      // approval_gate was the last step
      const { setRunStatus } = require("../engine");
      await setRunStatus(stepRun.workflow_run.id, "succeeded", { finished_at: new Date().toISOString() });
    } else {
      executeRun(
        { id: stepRun.workflow_run.id, org_id: stepRun.workflow_run.org_id },
        workflow,
        resumeIndex,
        {}
      ).catch((err) => console.error("resume error", err));
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message || "Internal error" });
  }
};
