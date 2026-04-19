-- Regional-manager admin view (Minnesota tab). Adds the physicians directory
-- and the additional case state that the /admin Minnesota tab needs to
-- distinguish "ranked" (top ML pick) from "plan confirmed by physician"
-- from "patient transferred to destination". All additions are nullable and
-- additive so existing intake / rank / cases-log flows are unaffected.

create table if not exists public.physicians (
  id uuid primary key default gen_random_uuid(),
  clerk_user_id text unique,
  display_name text not null,
  home_hospital_id uuid references public.hospitals(id),
  location geography(Point, 4326) not null,
  state text not null default 'MN',
  metadata jsonb default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists physicians_location_gix on public.physicians using gist (location);
create index if not exists physicians_state_idx on public.physicians (state);

alter table public.physicians enable row level security;

drop policy if exists "physicians public read" on public.physicians;
create policy "physicians public read"
  on public.physicians for select
  using (true);

-- Cases: physician-confirmed plan + transfer lifecycle.
-- recommended_hospital_id remains the ranker's top pick. selected_hospital_id
-- is what the physician actually chose and confirms the Case-centric flow
-- used by the regional-manager Minnesota map (dotted line from patient to
-- selected hospital when status='routed', hidden when 'transferred').
alter table public.cases
  add column if not exists selected_hospital_id uuid references public.hospitals(id),
  add column if not exists confirmed_transport_mode text,
  add column if not exists confirmed_at timestamptz,
  add column if not exists transferred_at timestamptz,
  add column if not exists physician_id uuid references public.physicians(id);

alter table public.cases drop constraint if exists cases_transport_mode_chk;
alter table public.cases add constraint cases_transport_mode_chk
  check (confirmed_transport_mode is null or confirmed_transport_mode in ('ground','air'));

create index if not exists cases_selected_hospital_idx on public.cases (selected_hospital_id);
create index if not exists cases_physician_idx on public.cases (physician_id);

-- Enable Supabase realtime broadcast on the tables the admin map subscribes
-- to. The publication is created automatically by Supabase; we just add
-- missing tables to it idempotently.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      execute 'alter publication supabase_realtime add table public.cases';
    exception when duplicate_object then null;
    end;
    begin
      execute 'alter publication supabase_realtime add table public.physicians';
    exception when duplicate_object then null;
    end;
  end if;
end $$;

-- RPCs for the Minnesota admin tab. Separated so geo extraction stays in SQL
-- and the TS route handlers remain dumb JSON glue (matches the pattern set by
-- find_hospitals_within_radius in 0011).

create or replace function public.mn_live_facilities()
returns table (
  hospital_id uuid,
  name text,
  city text,
  state text,
  lat double precision,
  lng double precision,
  verified_source text,
  beds_total int,
  beds_burn int,
  beds_available int,
  capacity_source text,
  signal_at timestamptz
)
language sql stable security definer set search_path = public, extensions as $$
  select
    h.id,
    h.name,
    h.city,
    h.state,
    st_y(h.location::geometry)::double precision as lat,
    st_x(h.location::geometry)::double precision as lng,
    h.verified_source,
    h.beds_total,
    h.beds_burn,
    latest.beds_available,
    latest.source as capacity_source,
    latest.observed_at
  from public.hospitals h
  left join lateral (
    select cs.beds_available, cs.source, cs.observed_at
    from public.capacity_signals cs
    where cs.hospital_id = h.id
      and cs.expires_at > now()
    order by cs.observed_at desc
    limit 1
  ) latest on true
  where h.state = 'MN' and h.location is not null;
$$;

grant execute on function public.mn_live_facilities() to anon, authenticated, service_role;

create or replace function public.mn_live_patients()
returns table (
  case_id uuid,
  lat double precision,
  lng double precision,
  status text,
  recommended_hospital_id uuid,
  selected_hospital_id uuid,
  confirmed_transport_mode text,
  physician_id uuid,
  tbsa_percent numeric,
  mechanism text,
  age_years int,
  created_at timestamptz
)
language sql stable security definer set search_path = public, extensions as $$
  select
    c.id,
    st_y(c.patient_location::geometry)::double precision as lat,
    st_x(c.patient_location::geometry)::double precision as lng,
    c.status,
    c.recommended_hospital_id,
    c.selected_hospital_id,
    c.confirmed_transport_mode,
    c.physician_id,
    c.tbsa_percent,
    c.mechanism,
    c.age_years,
    c.created_at
  from public.cases c
  where c.status in ('intake','routed')
    and c.patient_location is not null
    -- Minnesota bounding box (loose): lat 43.4..49.4, lng -97.3..-89.4
    and st_y(c.patient_location::geometry) between 43.4 and 49.4
    and st_x(c.patient_location::geometry) between -97.5 and -89.2;
$$;

grant execute on function public.mn_live_patients() to anon, authenticated, service_role;

create or replace function public.mn_physicians()
returns table (
  id uuid,
  display_name text,
  lat double precision,
  lng double precision,
  home_hospital_id uuid,
  active_count bigint
)
language sql stable security definer set search_path = public, extensions as $$
  select
    p.id,
    p.display_name,
    st_y(p.location::geometry)::double precision as lat,
    st_x(p.location::geometry)::double precision as lng,
    p.home_hospital_id,
    (select count(*) from public.cases c
       where c.physician_id = p.id and c.status in ('intake','routed')) as active_count
  from public.physicians p
  where p.state = 'MN' and p.location is not null;
$$;

grant execute on function public.mn_physicians() to anon, authenticated, service_role;

create or replace function public.mn_past_cases(p_limit int default 100)
returns table (
  case_id uuid,
  status text,
  created_at timestamptz,
  confirmed_at timestamptz,
  transferred_at timestamptz,
  tbsa_percent numeric,
  mechanism text,
  age_years int,
  tier text,
  physician_name text,
  selected_hospital_id uuid,
  selected_hospital_name text,
  confirmed_transport_mode text
)
language sql stable security definer set search_path = public, extensions as $$
  select
    c.id,
    c.status,
    c.created_at,
    c.confirmed_at,
    c.transferred_at,
    c.tbsa_percent,
    c.mechanism,
    c.age_years,
    c.degradation_tier,
    p.display_name,
    c.selected_hospital_id,
    h.name,
    c.confirmed_transport_mode
  from public.cases c
  left join public.physicians p on p.id = c.physician_id
  left join public.hospitals h on h.id = c.selected_hospital_id
  where c.status in ('transferred','closed')
    and c.patient_location is not null
    and st_y(c.patient_location::geometry) between 43.4 and 49.4
    and st_x(c.patient_location::geometry) between -97.5 and -89.2
  order by coalesce(c.transferred_at, c.updated_at, c.created_at) desc
  limit p_limit;
$$;

grant execute on function public.mn_past_cases(int) to anon, authenticated, service_role;

create or replace function public.mn_past_case_detail(p_case_id uuid)
returns table (
  case_id uuid,
  status text,
  created_at timestamptz,
  confirmed_at timestamptz,
  transferred_at timestamptz,
  tbsa_percent numeric,
  mechanism text,
  age_years int,
  tier text,
  physician_name text,
  selected_hospital_id uuid,
  selected_hospital_name text,
  selected_hospital_lat double precision,
  selected_hospital_lng double precision,
  recommended_hospital_name text,
  confirmed_transport_mode text,
  patient_lat double precision,
  patient_lng double precision
)
language sql stable security definer set search_path = public, extensions as $$
  select
    c.id,
    c.status,
    c.created_at,
    c.confirmed_at,
    c.transferred_at,
    c.tbsa_percent,
    c.mechanism,
    c.age_years,
    c.degradation_tier,
    p.display_name,
    c.selected_hospital_id,
    h.name,
    case when h.location is not null then st_y(h.location::geometry)::double precision end,
    case when h.location is not null then st_x(h.location::geometry)::double precision end,
    hr.name,
    c.confirmed_transport_mode,
    st_y(c.patient_location::geometry)::double precision,
    st_x(c.patient_location::geometry)::double precision
  from public.cases c
  left join public.physicians p on p.id = c.physician_id
  left join public.hospitals h on h.id = c.selected_hospital_id
  left join public.hospitals hr on hr.id = c.recommended_hospital_id
  where c.id = p_case_id;
$$;

grant execute on function public.mn_past_case_detail(uuid) to anon, authenticated, service_role;
