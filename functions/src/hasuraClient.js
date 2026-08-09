const fetch = require("node-fetch");

const HASURA_URL = process.env.HASURA_GRAPHQL_URL;
const ADMIN_SECRET = process.env.HASURA_GRAPHQL_ADMIN_SECRET;

/**
 * Runs a GraphQL query/mutation against Hasura using the ADMIN secret.
 * This file is the ONLY place in the codebase that should ever use the
 * admin secret — it never leaves this server-side service, and is never
 * sent to the frontend. All writes to workflow_runs / step_runs / orders
 * flow through here so the run engine has full control regardless of
 * the row-level permissions defined for the "user" role.
 */
async function hasuraAdmin(query, variables = {}) {
  const res = await fetch(HASURA_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-hasura-admin-secret": ADMIN_SECRET,
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (json.errors) {
    const msg = json.errors.map((e) => e.message).join("; ");
    throw new Error(`Hasura error: ${msg}`);
  }
  return json.data;
}

module.exports = { hasuraAdmin };
