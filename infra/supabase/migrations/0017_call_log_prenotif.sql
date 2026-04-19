-- Adds pre-notification support to call_log. Pre-notifications are a separate
-- physician-triggered Retell call type that plays a deterministic TTS brief to
-- the receiving hospital; they run on a different agent from capacity checks,
-- so we discriminate via call_type in the webhook handler.
alter table public.call_log
  add column if not exists call_type text not null default 'capacity';

alter table public.call_log drop constraint if exists call_log_outcome_chk;
alter table public.call_log add constraint call_log_outcome_chk
  check (outcome is null or outcome in (
    'bed_available','no_bed','refused','voicemail','busy','error','abandoned',
    'prenotif_acknowledged','prenotif_voicemail','prenotif_no_answer','prenotif_deflected'
  ));

alter table public.call_log drop constraint if exists call_log_call_type_chk;
alter table public.call_log add constraint call_log_call_type_chk
  check (call_type in ('capacity','prenotification'));

-- Mirror the confirm-side markers on the case so the UI can render a "sent /
-- acknowledged" badge without joining call_log just for that.
alter table public.cases
  add column if not exists prenotif_sent_at timestamptz,
  add column if not exists prenotif_call_id text;

create index if not exists call_log_case_type_idx
  on public.call_log (case_id, call_type, started_at desc);
