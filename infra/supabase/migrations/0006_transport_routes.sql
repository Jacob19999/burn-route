-- Cached transport route estimates (OSRM ground + HEMS air)
create table if not exists public.transport_routes (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references public.cases(id) on delete set null,
  origin geography(Point, 4326) not null,
  destination geography(Point, 4326) not null,
  ground_minutes int,
  air_minutes int,
  recommended_mode text,
  weather_gated boolean default false,
  metar_snapshot jsonb,
  computed_at timestamptz not null default now(),
  constraint transport_routes_mode_chk check (recommended_mode is null or recommended_mode in ('ground','air'))
);

create index if not exists transport_routes_case_idx on public.transport_routes (case_id);
create index if not exists transport_routes_origin_gix on public.transport_routes using gist (origin);
create index if not exists transport_routes_dest_gix on public.transport_routes using gist (destination);
