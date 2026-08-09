# AI Agent Workflow Builder

A mini n8n for chaining AI agent steps, with org/role scoping and step-level
permission gating. Built on nhost + Hasura + PostgreSQL + GraphQL.

## Architecture

```
/hasura     — SQL migrations + Hasura metadata (tables, relationships,
              permissions, Actions, Event Triggers, cron trigger)
/functions  — Node/Express service that backs the Hasura Actions
              (triggerWorkflowRun, approveStep), the Event Trigger
              webhooks (notify, database_event), the inbound webhook
              trigger endpoint, and the scheduled dispatcher
/web        — Next.js frontend (auth, org context, workflow builder,
              live run view with subscriptions + approval UI)
/seed       — seed script for the two-org Final Task demo scenario
```

## Prerequisites

- Node.js 18+
- Docker (for local nhost)
- `npm i -g nhost` — the nhost CLI
- An nhost project (free tier) — https://app.nhost.io
- An LLM API key — see "Getting API keys" below (or set `LLM_STUB_MODE=true`)

## Setup

1. **Clone and install**
   ```bash
   git clone <this-repo>
   cd agent-workflow-builder
   cp .env.example .env          # fill in real values, see below
   cp web/.env.local.example web/.env.local
   cd functions && npm install && cd ..
   cd web && npm install && cd ..
   ```

2. **Create your nhost project** at app.nhost.io, grab:
   - Subdomain + region → `NHOST_SUBDOMAIN` / `NHOST_REGION` (and the
     `NEXT_PUBLIC_` equivalents in `web/.env.local`)
   - Hasura GraphQL URL → `HASURA_GRAPHQL_URL`
   - Hasura admin secret (Settings → Environment Variables) →
     `HASURA_GRAPHQL_ADMIN_SECRET`

3. **Apply the schema + metadata**
   ```bash
   cd hasura
   hasura migrate apply --database-name default \
     --endpoint <your-hasura-url> --admin-secret <your-admin-secret>
   hasura metadata apply \
     --endpoint <your-hasura-url> --admin-secret <your-admin-secret>
   ```
   Metadata references `{{ACTION_HANDLER_URL}}` — set this as an env var
   in your Hasura Cloud/nhost project settings (Settings → Env Vars)
   pointing at wherever you deploy `/functions` (e.g. a Render/Railway URL,
   or `http://localhost:4000` while iterating locally with `hasura console`
   proxying, or an ngrok tunnel so nhost's cloud Hasura can reach your
   local machine).

4. **Run the Action handler**
   ```bash
   cd functions
   npm start   # listens on ACTION_HANDLER_PORT (default 4000)
   ```

5. **Run the frontend**
   ```bash
   cd web
   npm run dev   # http://localhost:3000
   ```

6. **Seed the demo scenario** (optional, for the Final Task walkthrough)
   - Sign up 3 users through the app's `/login` page (Org A owner, Org A
     editor, Org B owner)
   - Copy their `auth.users` ids (nhost dashboard → Auth → Users) into
     `seed/seed.js`
   - `cd seed && node seed.js`

## Getting API keys

| Key | Where to get it | Notes |
|---|---|---|
| nhost subdomain/region/admin secret | https://app.nhost.io → create project → Settings | free tier is enough |
| Groq API key | https://console.groq.com → API Keys | free tier, fast, OpenAI-compatible — default provider |
| OpenRouter API key (alt.) | https://openrouter.ai/keys | has free-tier models like `meta-llama/llama-3.1-8b-instruct:free` |
| Gemini API key (alt.) | https://aistudio.google.com/apikey | free tier available |
| Slack incoming webhook (optional) | https://api.slack.com/messaging/webhooks → create app → Incoming Webhooks | leave blank to just console-log notifications |

If you have none of the LLM keys yet, set `LLM_STUB_MODE=true` in `.env` —
`llm_call` steps will return a disclosed stubbed response after an
artificial delay, exactly as the assignment allows.

## Deploying

- **Frontend**: push `/web` to Vercel, set the `NEXT_PUBLIC_*` env vars
  from `web/.env.local.example` in the Vercel project settings.
- **Action handler**: deploy `/functions` anywhere that runs Node
  (Render, Railway, Fly.io, or an nhost Function if you port the routes
  into that format). Set all vars from `.env.example`. Update
  `ACTION_HANDLER_URL` in your Hasura project's env vars to match.

## How the two permission layers work (short version — see WRITEUP.md for the full page)

- **Layer 1 (org + role)** is enforced entirely in Hasura's declarative
  permissions (`hasura/metadata/databases/default/tables/*.yaml`), via
  `_exists` checks against `org_members` scoped to both
  `X-Hasura-User-Id` *and* the row's `org_id` — so role alone never
  grants cross-org access.
- **Layer 2 (step-level gating)** is split: creating a `db_write`/`notify`
  step or a `webhook` trigger requires `owner`, enforced declaratively in
  the same permission files (boolean checks on the row's own `type`
  column). Clearing an `approval_gate` is enforced in code, in
  `functions/src/routes/approveStep.js`, because it's a runtime decision
  ("is this the step that's currently paused, and is this specific
  approver's role sufficient right now") that a static row permission
  can't express.

## Known limitations / what's stubbed

- The scheduled dispatcher polls every 5 minutes (Hasura cron trigger) —
  fine for a demo, not sub-minute precision.
- `conditional_branch` supports a single if/else jump (`on_false_skip_order`)
  rather than a full branching DAG — enough to satisfy the Final Task
  scenario, documented as a simplification in WRITEUP.md.
- `orders` is a minimal demo table for `db_write` + the `database_event`
  trigger; a real deployment would let you point triggers at arbitrary
  existing tables.
