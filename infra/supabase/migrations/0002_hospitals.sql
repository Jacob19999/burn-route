-- Hospital master registry, seeded from NIRD
create table if not exists public.hospitals (
  id uuid primary key default gen_random_uuid(),
  nird_id text unique,
  name text not null,
  address text,
  city text,
  state text,
  zip text,
  phone text,
  location geography(Point, 4326),
  beds_total int,
  beds_burn int,
  verified_source text,
  metadata jsonb default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists hospitals_location_gix on public.hospitals using gist (location);
create index if not exists hospitals_state_idx on public.hospitals (state);
create index if not exists hospitals_name_trgm on public.hospitals using gin (name gin_trgm_ops);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists hospitals_touch_updated_at on public.hospitals;
create trigger hospitals_touch_updated_at
  before update on public.hospitals
  for each row execute function public.touch_updated_at();
