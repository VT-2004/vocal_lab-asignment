/**
 * Seeds the two-org demo scenario described in the assignment's "Final
 * Task". Run with: node seed/seed.js
 *
 * Requires HASURA_GRAPHQL_URL + HASURA_GRAPHQL_ADMIN_SECRET in env, and
 * that you've already created the auth users below via nhost (sign up
 * through the app, or nhost's dashboard) — this script only wires up
 * organizations/org_members/workflows, since auth.users are managed by
 * nhost Auth, not by us directly.
 *
 * Edit the USER_IDS below with the real auth.users ids after signup.
 */
require("dotenv").config({ path: "../.env" });
const fetch = require("node-fetch");

const HASURA_URL = process.env.HASURA_GRAPHQL_URL;
const ADMIN_SECRET = process.env.HASURA_GRAPHQL_ADMIN_SECRET;

// --- EDIT THESE after creating the 3 demo accounts via sign-up ---
const USERS = {
  orgAOwner: "00000000-0000-0000-0000-000000000001",
  orgAEditor: "00000000-0000-0000-0000-000000000002",
  orgBOwner: "00000000-0000-0000-0000-000000000003",
};

async function gql(query, variables) {
  const res = await fetch(HASURA_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-hasura-admin-secret": ADMIN_SECRET },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (json.errors) throw new Error(JSON.stringify(json.errors));
  return json.data;
}

async function main() {
  const orgs = await gql(
    `mutation {
      a: insert_organizations_one(object: {name: "Org A", quota_allowed: 100}) { id }
      b: insert_organizations_one(object: {name: "Org B", quota_allowed: 100}) { id }
    }`
  );
  const orgAId = orgs.a.id;
  const orgBId = orgs.b.id;
  console.log("Org A:", orgAId, "Org B:", orgBId);

  await gql(
    `mutation ($rows: [org_members_insert_input!]!) {
      insert_org_members(objects: $rows) { affected_rows }
    }`,
    {
      rows: [
        { org_id: orgAId, user_id: USERS.orgAOwner, role: "owner" },
        { org_id: orgAId, user_id: USERS.orgAEditor, role: "editor" },
        { org_id: orgBId, user_id: USERS.orgBOwner, role: "owner" },
      ],
    }
  );

  const wf = await gql(
    `mutation ($orgId: uuid!, $createdBy: uuid!) {
      insert_workflows_one(object: {
        org_id: $orgId, name: "Support Ticket Triage", created_by: $createdBy,
        steps: { data: [
          { step_order: 1, type: "llm_call", name: "Classify ticket", config: {
            prompt: "Classify this support message as URGENT or NORMAL, respond with one word: {{ticket_text}}"
          }},
          { step_order: 2, type: "conditional_branch", name: "Is it urgent?", config: {
            field: "output", operator: "contains", value: "URGENT", on_false_skip_order: 4
          }},
          { step_order: 3, type: "approval_gate", name: "Manager approval for urgent escalation", config: {
            message: "Urgent ticket detected — approve escalation."
          }},
          { step_order: 4, type: "http_request", name: "Log to status page", config: {
            url: "https://httpbin.org/post", method: "POST", body: { note: "ticket processed" }
          }}
        ]},
        triggers: { data: [
          { type: "manual", config: {} },
          { type: "webhook", config: {} }
        ]}
      }) { id }
    }`,
    { orgId: orgAId, createdBy: USERS.orgAOwner }
  );

  console.log("Demo workflow (Org A):", wf.insert_workflows_one.id);
  console.log("\nDone. Log in as each user and confirm Org B cannot see/trigger/approve anything above.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
