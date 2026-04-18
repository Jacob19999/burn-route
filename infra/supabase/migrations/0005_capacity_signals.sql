-- Capacity signals with 30-min TTL, from cache | tinyfish | retell | stale
create table if not exists public.capacity_signals (
  id uuid primary key default gen_random_uuid(),
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  available text not null,
  confidence numeric(3,2) not null,
  source text not null,
  observed_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes'),
  raw_payload jsonb default '{}'::jsonb,
  constraint capacity_signals_available_chk check (available in ('available','full','unknown')),
  constraint capacity_signals_source_chk check (source in ('cache','tinyfish','retell','manual','stale'))
);

create index if not exists capacity_signals_hospital_observed_idx
  on public.capacity_signals (hospital_id, observed_at desc);
create index if not exists capacity_signals_expires_idx on public.capacity_signals (expires_at);
