"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { nhost } from "../../lib/nhost";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState("signin"); // 'signin' | 'signup'
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const result =
        mode === "signin"
          ? await nhost.auth.signIn({ email, password })
          : await nhost.auth.signUp({ email, password });
      if (result.error) throw new Error(result.error.message);
      router.push("/orgs");
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ maxWidth: 360, margin: "80px auto" }}>
      <h1 style={{ fontSize: 22 }}>AI Agent Workflow Builder</h1>
      <p style={{ opacity: 0.7, fontSize: 14 }}>
        {mode === "signin" ? "Sign in" : "Create an account"} to continue.
      </p>
      <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <input
          type="email"
          placeholder="Email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          style={inputStyle}
        />
        <input
          type="password"
          placeholder="Password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={8}
          style={inputStyle}
        />
        {error && <p style={{ color: "#ff6b6b", fontSize: 13 }}>{error}</p>}
        <button type="submit" disabled={loading} style={btnStyle}>
          {loading ? "…" : mode === "signin" ? "Sign in" : "Sign up"}
        </button>
      </form>
      <button
        onClick={() => setMode(mode === "signin" ? "signup" : "signin")}
        style={{ background: "none", border: "none", color: "#7aa2f7", marginTop: 12, cursor: "pointer" }}
      >
        {mode === "signin" ? "Need an account? Sign up" : "Have an account? Sign in"}
      </button>
      <p style={{ opacity: 0.5, fontSize: 12, marginTop: 24 }}>
        After signing up, an org admin needs to add you to an organization
        via <code>org_members</code> (owner-only) before you'll see any
        workflows — this app doesn't self-provision orgs, on purpose.
      </p>
    </div>
  );
}

const inputStyle = {
  padding: "10px 12px",
  borderRadius: 8,
  border: "1px solid #2a2f3a",
  background: "#12151c",
  color: "#e6e8ec",
};
const btnStyle = {
  padding: "10px 12px",
  borderRadius: 8,
  border: "none",
  background: "#7aa2f7",
  color: "#0b0d12",
  fontWeight: 600,
  cursor: "pointer",
};
