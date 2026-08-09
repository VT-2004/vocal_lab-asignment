-- ============================================================
-- AI Agent Workflow Builder — core schema
-- ============================================================
create extension if not exists "pgcrypto";

create type org_role as enum ('owner', 'editor', 'viewer');
create type workflow_run_status as enum ('pending', 'running', 'paused', 'succeeded', 'failed', 'cancelled');
create type step_run_status as enum ('pending', 'running', 'succeeded', 'failed', 'awaiting_approval', 'skipped');
create type step_type as enum ('llm_call', 'http_request', 'db_write', 'notify', 'conditional_branch', 'approval_gate');
create type trigger_type as enum ('manual', 'webhook', 'scheduled', 'database_event');

-- ------------------------------------------------------------
-- organizations
-- ------------------------------------------------------------
create table organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  quota_period_start timestamptz not null default date_trunc('month', now()),
  quota_allowed integer not null default 1000,
  quota_used integer not null default 0,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------
-- org_members — links nhost auth.users to an org with a role
-- ------------------------------------------------------------
create table org_members (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role org_role not null default 'viewer',
  created_at timestamptz not null default now(),
  unique (org_id, user_id)
);

create index idx_org_members_user on org_members(user_id);
create index idx_org_members_org on org_members(org_id);

-- ------------------------------------------------------------
-- workflows
-- ------------------------------------------------------------
create table workflows (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  description text,
  is_active boolean not null default true,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_workflows_org on workflows(org_id);

-- ------------------------------------------------------------
-- workflow_steps — ordered steps belonging to a workflow
-- ------------------------------------------------------------
create table workflow_steps (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references workflows(id) on delete cascade,
  step_order integer not null,
  type step_type not null,
  name text not null,
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (workflow_id, step_order)
);

create index idx_workflow_steps_workflow on workflow_steps(workflow_id);

-- ------------------------------------------------------------
-- workflow_triggers
-- ------------------------------------------------------------
create table workflow_triggers (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references workflows(id) on delete cascade,
  type trigger_type not null,
  -- e.g. {"cron": "*/15 * * * *"} or {"webhook_token": "..."} or {"table": "orders"}
  config jsonb not null default '{}'::jsonb,
  is_enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create index idx_workflow_triggers_workflow on workflow_triggers(workflow_id);

-- ------------------------------------------------------------
-- workflow_runs — one per execution
-- ------------------------------------------------------------
create table workflow_runs (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references workflows(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  status workflow_run_status not null default 'pending',
  triggered_by_user_id uuid references auth.users(id),
  trigger_type trigger_type not null default 'manual',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  error text
);

create index idx_workflow_runs_workflow on workflow_runs(workflow_id);
create index idx_workflow_runs_org on workflow_runs(org_id);

-- ------------------------------------------------------------
-- step_runs — one per step per run
-- ------------------------------------------------------------
create table step_runs (
  id uuid primary key default gen_random_uuid(),
  workflow_run_id uuid not null references workflow_runs(id) on delete cascade,
  workflow_step_id uuid not null references workflow_steps(id) on delete cascade,
  step_order integer not null,
  status step_run_status not null default 'pending',
  input jsonb,
  output jsonb,
  error text,
  attempt_count integer not null default 0,
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  started_at timestamptz,
  finished_at timestamptz
);

create index idx_step_runs_run on step_runs(workflow_run_id);

-- ============================================================
-- Aggregation: org-level usage-this-month view (required "one aggregation")
-- ============================================================
create view org_usage_this_month as
select
  o.id as org_id,
  o.quota_allowed,
  o.quota_used,
  count(distinct wr.id) filter (
    where wr.started_at >= date_trunc('month', now())
  ) as runs_this_month,
  avg(extract(epoch from (wr.finished_at - wr.started_at))) filter (
    where wr.finished_at is not null and wr.started_at >= date_trunc('month', now())
  ) as avg_run_duration_seconds
from organizations o
left join workflow_runs wr on wr.org_id = o.id
group by o.id, o.quota_allowed, o.quota_used;

-- ============================================================
-- Helper function: is caller a member of an org with >= required role
-- Used only for documentation / can be reused in triggers; Hasura permissions
-- themselves are expressed declaratively in metadata, not here.
-- ============================================================
create or replace function set_updated_at() returns trigger as $$
begin
  new.updated_at = now();
  return new;
end;
$$ language plpgsql;

create trigger trg_workflows_updated_at
before update on workflows
for each row execute function set_updated_at();

-- ============================================================
-- Demo business table used two ways in the Final Task scenario:
--  1) as the target of a db_write step (the workflow saves results here)
--  2) as the watched table for a "database_event" trigger — inserting a
--     row here (e.g. a new order) auto-starts a workflow run
-- ============================================================
create table orders (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  source_step_run_id uuid references step_runs(id) on delete set null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index idx_orders_org on orders(org_id);
