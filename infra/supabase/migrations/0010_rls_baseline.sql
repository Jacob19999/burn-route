-- Minimal RLS baseline — lock down tables; service role bypasses RLS by default.
-- Full physician/org policies land in Hour 17-20 with Clerk auth.
alter table public.hospitals enable row level security;
alter table public.hospital_capabilities enable row level security;
alter table public.cases enable row level security;
alter table public.capacity_signals enable row level security;
alter table public.transport_routes enable row level security;
alter table public.transfer_documents enable row level security;
alter table public.audit_log enable row level security;
alter table public.call_log enable row level security;

-- Public read on hospital reference data (used by unauth intake preview).
drop policy if exists "hospitals public read" on public.hospitals;
create policy "hospitals public read"
  on public.hospitals for select
  using (true);

drop policy if exists "hospital_capabilities public read" on public.hospital_capabilities;
create policy "hospital_capabilities public read"
  on public.hospital_capabilities for select
  using (true);
