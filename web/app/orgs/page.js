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
        // Right after signup (as opposed to signin), there can be a brief
        // window where isAuthenticatedAsync() resolves true but the access
        // token itself hasn't been issued/stored yet. Retry a few times
        // rather than sending "Bearer null" and getting a false 401.
        let token = nhost.auth.getAccessToken();
        let attempts = 0;
        while (!token && attempts < 10) {
          await new Promise((r) => setTimeout(r, 300));
          token = nhost.auth.getAccessToken();
          attempts++;
        }
        if (!token) throw new Error("Could not establish a session. Try refreshing.");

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

  async function signOut() {
    await nhost.auth.signOut();
    router.push("/login");
  }

  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h1 style={{ fontSize: 22 }}>Your organizations</h1>
        <button onClick={signOut} style={linkBtn}>sign out</button>
      </div>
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

const linkBtn = { background: "none", border: "1px solid #2a2f3a", color: "#e6e8ec", borderRadius: 8, padding: "6px 10px", cursor: "pointer" };