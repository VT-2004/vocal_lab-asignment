"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { nhost } from "../../../lib/nhost";
import { gql } from "../../../lib/graphql";

const ACTION_HANDLER_URL = process.env.NEXT_PUBLIC_ACTION_HANDLER_URL || "http://localhost:4000";

const TRIGGER_RUN = `
  mutation TriggerRun($workflowId: uuid!) {
    triggerWorkflowRun(workflow_id: $workflowId) { run_id status }
  }
`;

const STEP_TYPES = ["llm_call", "http_request", "db_write", "notify", "conditional_branch", "approval_gate"];
const TRIGGER_TYPES = ["manual", "webhook", "scheduled", "database_event"];

async function authedFetch(path, options = {}) {
  await nhost.auth.isAuthenticatedAsync();
  const token = nhost.auth.getAccessToken();
  const res = await fetch(`${ACTION_HANDLER_URL}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json.message || "Request failed.");
  return json;
}

export default function WorkflowBuilderPage({ params }) {
  const router = useRouter();
  const workflowId = params.id;
  const [role, setRole] = useState(null);
  const [wf, setWf] = useState(null);
  const [steps, setSteps] = useState([]);
  const [triggers, setTriggers] = useState([]);
  const [quota, setQuota] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const [newStepType, setNewStepType] = useState("llm_call");
  const [newStepName, setNewStepName] = useState("");
  const [newStepConfig, setNewStepConfig] = useState("{}");

  const [newTriggerType, setNewTriggerType] = useState("manual");
  const [newTriggerConfig, setNewTriggerConfig] = useState("{}");

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workflowId]);

  async function load() {
    try {
      const data = await authedFetch(`/me/workflows/${workflowId}`);
      setWf(data.workflow);
      setSteps(data.steps);
      setTriggers(data.triggers);
      setQuota(data.quota);
      setRole(data.role);
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }

  async function addStep(e) {
    e.preventDefault();
    setError(null);
    try {
      const config = JSON.parse(newStepConfig || "{}");
      await authedFetch(`/me/workflows/${workflowId}/steps`, {
        method: "POST",
        body: JSON.stringify({ type: newStepType, name: newStepName || newStepType, config }),
      });
      setNewStepName("");
      setNewStepConfig("{}");
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function addTrigger(e) {
    e.preventDefault();
    setError(null);
    try {
      const config = JSON.parse(newTriggerConfig || "{}");
      await authedFetch(`/me/workflows/${workflowId}/triggers`, {
        method: "POST",
        body: JSON.stringify({ type: newTriggerType, config }),
      });
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  async function runNow() {
    setBusy(true);
    setError(null);
    try {
      const d = await gql(TRIGGER_RUN, { workflowId });
      router.push(`/runs/${d.triggerWorkflowRun.run_id}`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!wf) return <p>{error || "Loading…"}</p>;

  const canEdit = role === "owner" || role === "editor";
  const canRun = role === "owner" || role === "editor";

  return (
    <div>
      <button onClick={() => router.push("/workflows")} style={linkBtn}>← workflows</button>
      <h1 style={{ fontSize: 22, marginTop: 8 }}>{wf.name}</h1>
      {quota && (
        <p style={{ fontSize: 13, opacity: 0.7 }}>
          quota: {quota.quota_used}/{quota.quota_allowed} · your role: {role}
        </p>
      )}
      {error && <p style={{ color: "#ff6b6b" }}>{error}</p>}

      {canRun && (
        <button onClick={runNow} disabled={busy} style={btnStyle}>
          {busy ? "Starting…" : "▶ Run now"}
        </button>
      )}

      <section style={{ marginTop: 24 }}>
        <h2 style={{ fontSize: 16 }}>Steps</h2>
        <div style={{ display: "grid", gap: 8 }}>
          {steps.map((s) => (
            <div key={s.id} style={card}>
              <div style={{ fontWeight: 600 }}>{s.step_order}. {s.name} <span style={tag}>{s.type}</span></div>
              <pre style={pre}>{JSON.stringify(s.config, null, 2)}</pre>
            </div>
          ))}
        </div>

        {canEdit && (
          <form onSubmit={addStep} style={{ display: "grid", gap: 8, marginTop: 12 }}>
            <select value={newStepType} onChange={(e) => setNewStepType(e.target.value)} style={input}>
              {STEP_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <input placeholder="Step name" value={newStepName} onChange={(e) => setNewStepName(e.target.value)} style={input} />
            <textarea
              placeholder='config JSON, e.g. {"prompt": "Summarize: {{previous_output}}"}'
              value={newStepConfig}
              onChange={(e) => setNewStepConfig(e.target.value)}
              rows={3}
              style={{ ...input, fontFamily: "monospace" }}
            />
            <button type="submit" style={btnStyle}>+ Add step</button>
          </form>
        )}
      </section>

      <section style={{ marginTop: 24 }}>
        <h2 style={{ fontSize: 16 }}>Triggers</h2>
        <div style={{ display: "grid", gap: 8 }}>
          {triggers.map((t) => (
            <div key={t.id} style={card}>
              <span style={tag}>{t.type}</span> {t.is_enabled ? "" : "(disabled)"}
              <pre style={pre}>{JSON.stringify(t.config, null, 2)}</pre>
              {t.type === "webhook" && (
                <p style={{ fontSize: 12, opacity: 0.7 }}>
                  POST to <code>{`${ACTION_HANDLER_URL}/triggers/webhook/${workflowId}`}</code> with header <code>x-webhook-secret</code>.
                </p>
              )}
            </div>
          ))}
        </div>

        {canEdit && (
          <form onSubmit={addTrigger} style={{ display: "grid", gap: 8, marginTop: 12 }}>
            <select value={newTriggerType} onChange={(e) => setNewTriggerType(e.target.value)} style={input}>
              {TRIGGER_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
            <textarea
              placeholder='config JSON, e.g. {"cron": "*/15 * * * *"} or {"table": "orders"}'
              value={newTriggerConfig}
              onChange={(e) => setNewTriggerConfig(e.target.value)}
              rows={2}
              style={{ ...input, fontFamily: "monospace" }}
            />
            <p style={{ fontSize: 12, opacity: 0.6 }}>
              Note: adding a <code>webhook</code> trigger requires the <b>owner</b> role (Layer 2).
            </p>
            <button type="submit" style={btnStyle}>+ Add trigger</button>
          </form>
        )}
      </section>
    </div>
  );
}

const card = { padding: 12, borderRadius: 10, border: "1px solid #2a2f3a", background: "#12151c" };
const pre = { fontSize: 12, opacity: 0.7, margin: "6px 0 0", whiteSpace: "pre-wrap" };
const tag = { fontSize: 11, background: "#1d2230", padding: "2px 6px", borderRadius: 6, marginLeft: 6 };
const input = { padding: 10, borderRadius: 8, border: "1px solid #2a2f3a", background: "#12151c", color: "#e6e8ec" };
const btnStyle = { padding: "10px 14px", borderRadius: 8, border: "none", background: "#7aa2f7", color: "#0b0d12", fontWeight: 600, cursor: "pointer", width: "fit-content" };
const linkBtn = { background: "none", border: "none", color: "#7aa2f7", cursor: "pointer", padding: 0 };