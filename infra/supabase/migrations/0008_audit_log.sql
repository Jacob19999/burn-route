-- Append-only audit trail for every significant event
create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references public.cases(id) on delete set null,
  actor text not null,
  action text not null,
  payload jsonb default '{}'::jsonb,
  ip_address inet,
  user_agent text,
  created_at timestamptz not null default now()
);

create index if not exists audit_log_case_idx on public.audit_log (case_id, created_at desc);
create index if not exists audit_log_action_idx on public.audit_log (action);
