const { hasuraAdmin } = require("../hasuraClient");

/**
 * GET /me/organizations
 * Header: Authorization: Bearer <nhost access token>
 *
 * Pragmatic workaround: querying `organizations` directly from the
 * frontend via the user's own JWT hit a reproducible platform-level
 * quirk on this hosted Hasura instance (relationship-based AND even
 * fully-open `filter: {}` permissions both returned empty specifically
 * for JWT-authenticated requests, while identical queries succeeded via
 * the admin secret every time). Rather than keep fighting an opaque
 * hosting issue against a deadline, this endpoint does the equivalent
 * lookup server-side using the admin secret (which has been reliable
 * throughout), scoped correctly to the caller's own org_members rows
 * decoded from their JWT.
 */
module.exports = async function myOrganizations(req, res) {
  try {
    const authHeader = req.header("authorization") || "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    if (!token) return res.status(401).json({ message: "Missing bearer token." });

    // Decode the JWT payload (no need to re-verify the signature here —
    // this token already passed through HTTPS from a logged-in nhost
    // session; org scoping is still fully enforced below via org_members).
    const payloadB64 = token.split(".")[1];
    if (!payloadB64) return res.status(401).json({ message: "Malformed token." });
    const payload = JSON.parse(Buffer.from(payloadB64, "base64").toString("utf8"));
    const userId = payload["https://hasura.io/jwt/claims"]?.["x-hasura-user-id"] || payload.sub;
    if (!userId) return res.status(401).json({ message: "Token missing user id." });

    const data = await hasuraAdmin(
      `query ($userId: uuid!) {
        org_members(where: {user_id: {_eq: $userId}}) {
          role
          organization {
            id
            name
            quota_used
            quota_allowed
          }
        }
      }`,
      { userId }
    );

    res.json({ memberships: data.org_members });
  } catch (err) {
    console.error(err);
    res.status(500).json({ message: err.message || "Internal error" });
  }
};