"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { nhost } from "../../lib/nhost";

const ACTION_HANDLER_URL = process.env.NEXT_PUBLIC_ACTION_HANDLER_URL || "http://localhost:4000";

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

export default function WorkflowsPage() {
  const router = useRouter();
  const [orgId, setOrgId] = useState(null);
  const [role, setRole] = useState(null);
  const [workflows, setWorkflows] = useState(null);
  const [newName, setNewName] = useState("");
  const [error, setError] = useState(null);

  useEffect(() => {
    const id = localStorage.getItem("current_org_id");
    if (!id) {
      router.replace("/orgs");
      return;
    }
    setOrgId(id);
    load(id);
  }, [router]);

  function load(id) {
    authedFetch(`/me/orgs/${id}/workflows`)
      .then((d) => {
        setWorkflows(d.workflows);
        setRole(d.role);
        localStorage.setItem("current_org_role", d.role);
      })
      .catch((e) => setError(e.message));
  }

  async function createWorkflow(e) {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      const d = await authedFetch(`/me/orgs/${orgId}/workflows`, {
        method: "POST",
        body: JSON.stringify({ name: newName }),
      });
      setNewName("");
      router.push(`/workflows/${d.id}`);
    } catch (err) {
      setError(err.message);
    }
  }

  const canCreate = role === "owner" || role === "editor";

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 style={{ fontSize: 22 }}>Workflows</h1>
        <button onClick={() => router.push("/orgs")} style={linkBtn}>
          switch org
        </button>
      </div>
      {error && <p style={{ color: "#ff6b6b" }}>{error}</p>}

      {canCreate && (
        <form onSubmit={createWorkflow} style={{ display: "flex", gap: 8, margin: "16px 0" }}>
          <input
            placeholder="New workflow name"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            style={{ flex: 1, padding: 10, borderRadius: 8, border: "1px solid #2a2f3a", background: "#12151c", color: "#e6e8ec" }}
          />
          <button type="submit" style={btnStyle}>Create</button>
        </form>
      )}

      <div style={{ display: "grid", gap: 12 }}>
        {workflows?.map((w) => (
          <div
            key={w.id}
            onClick={() => router.push(`/workflows/${w.id}`)}
            style={{ padding: 16, borderRadius: 10, border: "1px solid #2a2f3a", background: "#12151c", cursor: "pointer" }}
          >
            <div style={{ fontWeight: 600 }}>{w.name}</div>
            <div style={{ fontSize: 13, opacity: 0.7 }}>
              {w.step_count} steps · {w.trigger_types.join(", ") || "no triggers"} ·
              {" "}last run: {w.last_run_status ?? "never"}
            </div>
          </div>
        ))}
        {workflows?.length === 0 && <p style={{ opacity: 0.7 }}>No workflows yet.</p>}
      </div>
    </div>
  );
}

const btnStyle = { padding: "10px 14px", borderRadius: 8, border: "none", background: "#7aa2f7", color: "#0b0d12", fontWeight: 600, cursor: "pointer" };
const linkBtn = { background: "none", border: "1px solid #2a2f3a", color: "#e6e8ec", borderRadius: 8, padding: "6px 10px", cursor: "pointer" };