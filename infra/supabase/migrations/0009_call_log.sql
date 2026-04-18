-- Retell AI outbound call audit, one row per placed call
create table if not exists public.call_log (
  id uuid primary key default gen_random_uuid(),
  case_id uuid references public.cases(id) on delete set null,
  hospital_id uuid references public.hospitals(id) on delete set null,
  retell_call_id text unique,
  direction text not null default 'outbound',
  script_version text,
  started_at timestamptz,
  ended_at timestamptz,
  duration_seconds int,
  outcome text,
  ai_disclosed boolean not null default true,
  transcript_url text,
  audio_url text,
  raw_webhook jsonb,
  created_at timestamptz not null default now(),
  constraint call_log_direction_chk check (direction in ('outbound','inbound')),
  constraint call_log_outcome_chk check (outcome is null or outcome in (
    'bed_available','no_bed','refused','voicemail','busy','error','abandoned'
  ))
);

create index if not exists call_log_case_idx on public.call_log (case_id);
create index if not exists call_log_hospital_started_idx
  on public.call_log (hospital_id, started_at desc);
