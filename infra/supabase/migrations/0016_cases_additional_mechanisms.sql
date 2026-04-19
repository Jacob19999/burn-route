-- Multi-mechanism support. Keeps `cases.mechanism` as the primary/headline
-- mechanism (unchanged column + check) and introduces a new text[] column
-- for zero-to-many additional mechanisms. Default '{}' so every existing
-- row is immediately valid and all existing readers keep working.

alter table public.cases
  add column if not exists additional_mechanisms text[] not null default '{}'::text[];

-- Each element must be one of the approved mechanism literals, and the
-- primary must not also appear in the additional list (primary owns that
-- slot). Null primary is tolerated for back-compat, in which case any
-- allowed value may appear in additional.
alter table public.cases drop constraint if exists cases_additional_mechanisms_chk;
alter table public.cases add constraint cases_additional_mechanisms_chk check (
  additional_mechanisms <@ array['flame','scald','chemical','electrical','contact','inhalation','other']::text[]
  and (mechanism is null or not (mechanism = any(additional_mechanisms)))
);

-- Refresh the Minnesota RPCs so the admin dashboard can read the new
-- column. Signatures change (new column in returns table), so drop first
-- to avoid Postgres "cannot change return type" errors on replace.

drop function if exists public.mn_live_patients();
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
  additional_mechanisms text[],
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
    coalesce(c.additional_mechanisms, '{}'::text[]),
    c.age_years,
    c.created_at
  from public.cases c
  where c.status in ('intake','routed')
    and c.patient_location is not null
    and st_y(c.patient_location::geometry) between 43.4 and 49.4
    and st_x(c.patient_location::geometry) between -97.5 and -89.2;
$$;

grant execute on function public.mn_live_patients() to anon, authenticated, service_role;

drop function if exists public.mn_past_cases(int);
create or replace function public.mn_past_cases(p_limit int default 100)
returns table (
  case_id uuid,
  status text,
  created_at timestamptz,
  confirmed_at timestamptz,
  transferred_at timestamptz,
  tbsa_percent numeric,
  mechanism text,
  additional_mechanisms text[],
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
    coalesce(c.additional_mechanisms, '{}'::text[]),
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

drop function if exists public.mn_past_case_detail(uuid);
create or replace function public.mn_past_case_detail(p_case_id uuid)
returns table (
  case_id uuid,
  status text,
  created_at timestamptz,
  confirmed_at timestamptz,
  transferred_at timestamptz,
  tbsa_percent numeric,
  mechanism text,
  additional_mechanisms text[],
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
    coalesce(c.additional_mechanisms, '{}'::text[]),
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
