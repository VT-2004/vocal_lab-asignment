"use client";
import { nhost } from "./nhost";

const HASURA_URL = process.env.NEXT_PUBLIC_HASURA_GRAPHQL_URL;

/**
 * All frontend GraphQL calls go through the user's own nhost access
 * token — never an admin secret. Hasura resolves the "user" role +
 * X-Hasura-User-Id from that token, which is what the Layer 1
 * permissions in hasura/metadata key off of.
 */
export async function gql(query, variables = {}) {
  // nhost restores the session from storage asynchronously on client
  // init. Without this await, the very first query fired by a page
  // (e.g. /orgs on load) can race ahead of that restoration and go out
  // with no Authorization header — Hasura then evaluates it as the
  // `public` role, which has no permissions on any of our tables, and
  // reports fields as simply not existing rather than "access denied".
  await nhost.auth.isAuthenticatedAsync();
  const token = nhost.auth.getAccessToken();
  const res = await fetch(HASURA_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ query, variables }),
  });
  const json = await res.json();
  if (json.errors) {
    throw new Error(json.errors.map((e) => e.message).join("; "));
  }
  return json.data;
}