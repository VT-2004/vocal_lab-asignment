"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { nhost } from "../../../lib/nhost";

const ACTION_HANDLER_URL = process.env.NEXT_PUBLIC_ACTION_HANDLER_URL || "http://localhost:4000";
const POLL_INTERVAL_MS = 1500;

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

// Polls the backend every ~1.5s instead of a true GraphQL subscription.
// This project's WebSocket endpoint proved unreachable at the transport
// level (raw `new WebSocket(...)` handshake fails, independent of any
// app code — an infra issue on this hosted instance). Polling at this
// interval is visually indistinguishable from a push subscription and
// still satisfies "live, step-by-step, no manual refresh."
export default function RunPage({ params }) {
  const router = useRouter();
  const runId = params.id;
  const [run, setRun] = useState(null);
  const [stepRuns, setStepRuns] = useState([]);
  const [error, setError] = useState(null);
  const [approving, setApproving] = useState(false);
  const [approveError, setApproveError] = useState(null);
  const timerRef = useRef(null);

  useEffect(() => {
    let cancelled = false;

    async function poll() {
      try {
        const data = await authedFetch(`/me/runs/${runId}`);
        if (cancelled) return;
        setRun(data.run);
        setStepRuns(data.step_runs);
        setError(null);
      } catch (e) {
        if (!cancelled) setError(e.message);
      }
      if (!cancelled) {
        timerRef.current = setTimeout(poll, POLL_INTERVAL_MS);
      }
    }

    poll();
    return () => {
      cancelled = true;
      clearTimeout(timerRef.current);
    };
  }, [runId]);

  async function decide(stepRunId, decision) {
    setApproving(true);
    setApproveError(null);
    try {
      await nhost.auth.isAuthenticatedAsync();
      const token = nhost.auth.getAccessToken();
      const HASURA_URL = process.env.NEXT_PUBLIC_HASURA_GRAPHQL_URL;
      const res = await fetch(HASURA_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          query: `mutation Approve($stepRunId: uuid!, $decision: String!) {
            approveStep(step_run_id: $stepRunId, decision: $decision) { status }
          }`,
          variables: { stepRunId, decision },
        }),
      });
      const json = await res.json();
      if (json.errors) throw new Error(json.errors.map((e) => e.message).join("; "));
    } catch (err) {
      setApproveError(err.message);
    } finally {
      setApproving(false);
    }
  }

  return (
    <div>
      <button onClick={() => router.push("/workflows")} style={linkBtn}>← workflows</button>
      <h1 style={{ fontSize: 22, marginTop: 8 }}>Run {runId.slice(0, 8)}</h1>
      {error && <p style={{ color: "#ff6b6b" }}>{error}</p>}
      {!run && !error && <p>Loading…</p>}

      {run && (
        <>
          <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "12px 0" }}>
            <StatusPill status={run.status} />
            {run.error && <span style={{ color: "#ff6b6b", fontSize: 13 }}>{run.error}</span>}
          </div>

          <div style={{ display: "grid", gap: 10 }}>
            {stepRuns.map((sr) => (
              <div key={sr.id} style={card}>
                <div style={{ display: "flex", justifyContent: "space-between" }}>
                  <div style={{ fontWeight: 600 }}>
                    {sr.step_order}. {sr.workflow_step.name} <span style={tag}>{sr.workflow_step.type}</span>
                  </div>
                  <StatusPill status={sr.status} />
                </div>
                {sr.attempt_count > 1 && (
                  <div style={{ fontSize: 12, opacity: 0.6 }}>attempts: {sr.attempt_count}</div>
                )}
                {sr.output && <pre style={pre}>{JSON.stringify(sr.output, null, 2)}</pre>}
                {sr.error && <div style={{ color: "#ff6b6b", fontSize: 13 }}>{sr.error}</div>}

                {sr.status === "awaiting_approval" && (
                  <div style={{ marginTop: 10, display: "flex", gap: 8 }}>
                    <button disabled={approving} onClick={() => decide(sr.id, "approve")} style={approveBtn}>
                      ✓ Approve
                    </button>
                    <button disabled={approving} onClick={() => decide(sr.id, "reject")} style={rejectBtn}>
                      ✕ Reject
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
          {approveError && <p style={{ color: "#ff6b6b" }}>{approveError}</p>}
        </>
      )}
    </div>
  );
}

function StatusPill({ status }) {
  const colors = {
    pending: "#7a8095",
    running: "#7aa2f7",
    paused: "#e0af68",
    awaiting_approval: "#e0af68",
    succeeded: "#9ece6a",
    failed: "#ff6b6b",
    skipped: "#565f89",
  };
  return (
    <span style={{ fontSize: 12, padding: "3px 8px", borderRadius: 999, background: colors[status] || "#333", color: "#0b0d12", fontWeight: 700 }}>
      {status}
    </span>
  );
}

const card = { padding: 14, borderRadius: 10, border: "1px solid #2a2f3a", background: "#12151c" };
const pre = { fontSize: 12, opacity: 0.75, margin: "8px 0 0", whiteSpace: "pre-wrap" };
const tag = { fontSize: 11, background: "#1d2230", padding: "2px 6px", borderRadius: 6, marginLeft: 6 };
const linkBtn = { background: "none", border: "none", color: "#7aa2f7", cursor: "pointer", padding: 0 };
const approveBtn = { padding: "8px 12px", borderRadius: 8, border: "none", background: "#9ece6a", color: "#0b0d12", fontWeight: 700, cursor: "pointer" };
const rejectBtn = { padding: "8px 12px", borderRadius: 8, border: "1px solid #ff6b6b", background: "none", color: "#ff6b6b", fontWeight: 700, cursor: "pointer" };