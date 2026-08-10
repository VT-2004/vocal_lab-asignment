"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { nhost } from "../../lib/nhost";

const ACTION_HANDLER_URL = process.env.NEXT_PUBLIC_ACTION_HANDLER_URL || "http://localhost:4000";

export default function OrgsPage() {
  const router = useRouter();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    async function load() {
      try {
        await nhost.auth.isAuthenticatedAsync();
        const token = nhost.auth.getAccessToken();
        const res = await fetch(`${ACTION_HANDLER_URL}/me/organizations`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.message || "Failed to load organizations.");
        setRows(json.memberships);
      } catch (e) {
        setError(e.message);
      }
    }
    load();
  }, []);

  function enterOrg(orgId, role) {
    localStorage.setItem("current_org_id", orgId);
    localStorage.setItem("current_org_role", role);
    router.push("/workflows");
  }

  return (
    <div>
      <h1 style={{ fontSize: 22 }}>Your organizations</h1>
      {error && <p style={{ color: "#ff6b6b" }}>{error}</p>}
      {!rows && !error && <p>Loading…</p>}
      {rows?.length === 0 && (
        <p style={{ opacity: 0.7 }}>
          You're not a member of any organization yet. Ask an org owner to
          add you via <code>org_members</code>.
        </p>
      )}
      <div style={{ display: "grid", gap: 12, marginTop: 16 }}>
        {rows?.map((m) => (
          <button
            key={m.organization.id}
            onClick={() => enterOrg(m.organization.id, m.role)}
            style={{
              textAlign: "left",
              padding: 16,
              borderRadius: 10,
              border: "1px solid #2a2f3a",
              background: "#12151c",
              color: "#e6e8ec",
              cursor: "pointer",
            }}
          >
            <div style={{ fontWeight: 600 }}>{m.organization.name}</div>
            <div style={{ fontSize: 13, opacity: 0.7 }}>
              role: {m.role} · quota {m.organization.quota_used}/{m.organization.quota_allowed}
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}