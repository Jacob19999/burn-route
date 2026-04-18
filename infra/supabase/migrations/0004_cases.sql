-- Referral cases (patient intake + routing decision record)
create table if not exists public.cases (
  id uuid primary key default gen_random_uuid(),
  created_by uuid,
  patient_location geography(Point, 4326),
  age_years int,
  weight_kg numeric(5,1),
  tbsa_percent numeric(4,1),
  mechanism text,
  inhalation_injury boolean default false,
  comorbidities text[] default array[]::text[],
  notes text,
  degradation_tier text,
  recommended_hospital_id uuid references public.hospitals(id),
  status text not null default 'intake',
  payload jsonb default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint cases_status_chk check (status in ('intake','routed','transferred','closed','error')),
  constraint cases_mechanism_chk check (mechanism is null or mechanism in (
    'flame','scald','chemical','electrical','contact','inhalation','other'
  ))
);

create index if not exists cases_status_idx on public.cases (status);
create index if not exists cases_created_at_idx on public.cases (created_at desc);
create index if not exists cases_location_gix on public.cases using gist (patient_location);

drop trigger if exists cases_touch_updated_at on public.cases;
create trigger cases_touch_updated_at
  before update on public.cases
  for each row execute function public.touch_updated_at();
