const fetch = require("node-fetch");
const { hasuraAdmin } = require("./hasuraClient");
const { callLLM } = require("./llm");

const MAX_ATTEMPTS = 2; // "at least one retry" -> 1 retry = 2 attempts total

// ------------------------------------------------------------------
// Membership / quota helpers
// ------------------------------------------------------------------
async function getMembership(orgId, userId) {
  const data = await hasuraAdmin(
    `query ($orgId: uuid!, $userId: uuid!) {
      org_members(where: {org_id: {_eq: $orgId}, user_id: {_eq: $userId}}) {
        role
      }
    }`,
    { orgId, userId }
  );
  return data.org_members[0]?.role ?? null;
}

async function getOrgQuota(orgId) {
  const data = await hasuraAdmin(
    `query ($orgId: uuid!) {
      organizations_by_pk(id: $orgId) { quota_allowed quota_used }
    }`,
    { orgId }
  );
  return data.organizations_by_pk;
}

async function incrementQuota(orgId, amount = 1) {
  await hasuraAdmin(
    `mutation ($orgId: uuid!, $amount: Int!) {
      update_organizations_by_pk(
        pk_columns: {id: $orgId}
        _inc: {quota_used: $amount}
      ) { id }
    }`,
    { orgId, amount }
  );
}

// ------------------------------------------------------------------
// Workflow / step loading
// ------------------------------------------------------------------
async function getWorkflowWithSteps(workflowId) {
  const data = await hasuraAdmin(
    `query ($id: uuid!) {
      workflows_by_pk(id: $id) {
        id
        org_id
        is_active
        steps(order_by: {step_order: asc}) {
          id
          step_order
          type
          name
          config
        }
      }
    }`,
    { id: workflowId }
  );
  return data.workflows_by_pk;
}

// ------------------------------------------------------------------
// Run / step_run row helpers (all admin-secret writes)
// ------------------------------------------------------------------
async function createRun({ workflowId, orgId, userId, triggerType }) {
  const data = await hasuraAdmin(
    `mutation ($w: uuid!, $o: uuid!, $u: uuid, $t: trigger_type!) {
      insert_workflow_runs_one(object: {
        workflow_id: $w, org_id: $o, triggered_by_user_id: $u,
        trigger_type: $t, status: pending
      }) { id }
    }`,
    { w: workflowId, o: orgId, u: userId, t: triggerType }
  );
  return data.insert_workflow_runs_one.id;
}

async function setRunStatus(runId, status, extra = {}) {
  await hasuraAdmin(
    `mutation ($id: uuid!, $set: workflow_runs_set_input!) {
      update_workflow_runs_by_pk(pk_columns: {id: $id}, _set: $set) { id }
    }`,
    { id: runId, set: { status, ...extra } }
  );
}

async function createStepRun({ runId, stepId, stepOrder }) {
  const data = await hasuraAdmin(
    `mutation ($r: uuid!, $s: uuid!, $o: Int!) {
      insert_step_runs_one(object: {
        workflow_run_id: $r, workflow_step_id: $s, step_order: $o,
        status: pending, attempt_count: 0
      }) { id }
    }`,
    { r: runId, s: stepId, o: stepOrder }
  );
  return data.insert_step_runs_one.id;
}

async function updateStepRun(stepRunId, set) {
  await hasuraAdmin(
    `mutation ($id: uuid!, $set: step_runs_set_input!) {
      update_step_runs_by_pk(pk_columns: {id: $id}, _set: $set) { id }
    }`,
    { id: stepRunId, set }
  );
}

// ------------------------------------------------------------------
// Individual step executors
// ------------------------------------------------------------------
async function runLlmCall(config, context) {
  const prompt = interpolate(config.prompt || "", context);
  const { text, stubbed } = await callLLM(prompt);
  return { output: text, stubbed };
}

async function runHttpRequest(config, context) {
  const url = interpolate(config.url, context);
  const method = config.method || "GET";
  const body = config.body ? interpolate(JSON.stringify(config.body), context) : undefined;
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json", ...(config.headers || {}) },
    body: method === "GET" ? undefined : body,
  });
  const text = await res.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }
  if (!res.ok) throw new Error(`http_request failed: ${res.status} ${text}`);
  return { status: res.status, body: json };
}

async function runDbWrite(config, context, orgId, stepRunId) {
  const payload = { ...config.payload_template, context };
  const data = await hasuraAdmin(
    `mutation ($org: uuid!, $step: uuid!, $payload: jsonb!) {
      insert_orders_one(object: {org_id: $org, source_step_run_id: $step, payload: $payload}) { id }
    }`,
    { org: orgId, step: stepRunId, payload }
  );
  return { saved_id: data.insert_orders_one.id };
}

function runConditionalBranch(config, context) {
  const prevOutput = context.previous_output;
  const fieldValue = getPath(prevOutput, config.field);
  let matched;
  switch (config.operator) {
    case "contains":
      matched = String(fieldValue ?? "").includes(config.value);
      break;
    case "equals":
      matched = fieldValue === config.value;
      break;
    case "gt":
      matched = Number(fieldValue) > Number(config.value);
      break;
    default:
      matched = Boolean(fieldValue);
  }
  return { branch: matched ? "true" : "false", evaluated_field: fieldValue };
}

// ------------------------------------------------------------------
// Templating helpers
// ------------------------------------------------------------------
function interpolate(str, context) {
  return str.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, path) => {
    const val = getPath(context, path);
    return val === undefined ? "" : typeof val === "string" ? val : JSON.stringify(val);
  });
}

function getPath(obj, path) {
  if (!path) return obj;
  return path.split(".").reduce((acc, key) => (acc == null ? undefined : acc[key]), obj);
}

// ------------------------------------------------------------------
// Main engine: execute steps in order starting at `fromIndex`
// (fromIndex > 0 is used when resuming after an approval_gate).
// ------------------------------------------------------------------
async function executeRun(run, workflow, fromIndex = 0, seedContext = {}) {
  const steps = workflow.steps;
  const context = { ...seedContext };
  let skipUntilOrder = null; // used by conditional_branch to skip steps

  await setRunStatus(run.id, "running");

  for (let i = fromIndex; i < steps.length; i++) {
    const step = steps[i];

    if (skipUntilOrder !== null) {
      if (step.step_order < skipUntilOrder) {
        await createSkippedStepRun(run.id, step);
        continue;
      }
      skipUntilOrder = null;
    }

    const stepRunId = await createStepRun({
      runId: run.id,
      stepId: step.id,
      stepOrder: step.step_order,
    });

    let attempt = 0;
    let lastError;
    let result;

    // llm_call / http_request get at least one retry on failure.
    // Deterministic local steps (db_write, conditional_branch, approval_gate,
    // notify) don't need retry since they don't hit flaky external systems.
    const retryable = step.type === "llm_call" || step.type === "http_request";
    const attempts = retryable ? MAX_ATTEMPTS : 1;

    await updateStepRun(stepRunId, {
      status: "running",
      started_at: new Date().toISOString(),
      input: context,
    });

    while (attempt < attempts) {
      attempt++;
      try {
        result = await executeStep(step, context, run.org_id, stepRunId);
        lastError = null;
        break;
      } catch (err) {
        lastError = err.message || String(err);
        if (attempt < attempts) {
          await new Promise((r) => setTimeout(r, 500 * attempt)); // simple backoff
        }
      }
    }

    if (lastError) {
      await updateStepRun(stepRunId, {
        status: "failed",
        error: lastError,
        attempt_count: attempt,
        finished_at: new Date().toISOString(),
      });
      await setRunStatus(run.id, "failed", {
        error: `Step "${step.name}" failed: ${lastError}`,
        finished_at: new Date().toISOString(),
      });
      return;
    }

    // --- special control-flow outcomes ---
    if (step.type === "approval_gate") {
      await updateStepRun(stepRunId, {
        status: "awaiting_approval",
        output: result,
        attempt_count: attempt,
      });
      await setRunStatus(run.id, "paused");
      return; // stop here; approveStep() resumes from i+1
    }

    await updateStepRun(stepRunId, {
      status: "succeeded",
      output: result,
      attempt_count: attempt,
      finished_at: new Date().toISOString(),
    });

    context.previous_output = result;
    context[`step_${step.step_order}_output`] = result;

    if (step.type === "conditional_branch") {
      const branchSteps = result.branch === "true" ? step.config.on_false_skip_to : step.config.on_true_skip_to;
      // Simplified model: config carries `on_false_skip_order` — the
      // step_order to jump to when the branch is false, letting one
      // conditional_branch express a simple if/else without a full DAG.
      if (result.branch === "false" && step.config.on_false_skip_order) {
        skipUntilOrder = step.config.on_false_skip_order;
      }
    }
  }

  await setRunStatus(run.id, "succeeded", { finished_at: new Date().toISOString() });
  await incrementQuota(run.org_id, 1);
}

async function createSkippedStepRun(runId, step) {
  const id = await createStepRun({ runId, stepId: step.id, stepOrder: step.step_order });
  await updateStepRun(id, {
    status: "skipped",
    started_at: new Date().toISOString(),
    finished_at: new Date().toISOString(),
  });
}

async function executeStep(step, context, orgId, stepRunId) {
  switch (step.type) {
    case "llm_call":
      return runLlmCall(step.config, context);
    case "http_request":
      return runHttpRequest(step.config, context);
    case "db_write":
      return runDbWrite(step.config, context, orgId, stepRunId);
    case "conditional_branch":
      return runConditionalBranch(step.config, context);
    case "approval_gate":
      return { message: step.config.message || "Awaiting approval" };
    case "notify":
      // Actual sending happens in the step_runs_notify_dispatch Event
      // Trigger once this step_run flips to 'succeeded' — here we just
      // record intent so the event handler has something to act on.
      return { queued: true, channel: step.config.channel || "slack" };
    default:
      throw new Error(`Unknown step type: ${step.type}`);
  }
}

/**
 * System-initiated trigger path (webhook / scheduled / database_event).
 * There's no human "session" here, so Layer 1's owner/editor check
 * doesn't apply the same way — instead, legitimacy comes from the
 * caller already having proven membership implicitly: the trigger row
 * itself only exists because an owner (webhook) or owner/editor
 * (scheduled/database_event) created it earlier, under normal Layer 1 +
 * Layer 2 rules. Quota is still enforced identically either way.
 */
async function triggerRunInternal(workflowId, triggerType) {
  const workflow = await getWorkflowWithSteps(workflowId);
  if (!workflow || !workflow.is_active) return null;

  const quota = await getOrgQuota(workflow.org_id);
  if (quota.quota_used >= quota.quota_allowed) {
    console.warn(`Quota exhausted for org ${workflow.org_id}; skipping ${triggerType} trigger.`);
    return null;
  }
  if (!workflow.steps.length) return null;

  const runId = await createRun({
    workflowId,
    orgId: workflow.org_id,
    userId: null,
    triggerType,
  });

  executeRun({ id: runId, org_id: workflow.org_id }, workflow, 0, {}).catch(async (err) => {
    await setRunStatus(runId, "failed", {
      error: `Unhandled engine error: ${err.message}`,
      finished_at: new Date().toISOString(),
    });
  });

  return runId;
}

module.exports = {
  getMembership,
  getOrgQuota,
  incrementQuota,
  getWorkflowWithSteps,
  createRun,
  setRunStatus,
  executeRun,
  triggerRunInternal,
};
