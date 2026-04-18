-- Add explicit bed-count to capacity_signals so multi-patient (mass-casualty)
-- triage can compare required beds against each center's actual headroom.
-- TinyFish + Retell already extract counts; this migration gives them a
-- typed column to land in.

alter table public.capacity_signals
  add column if not exists beds_available int null;

create index if not exists capacity_signals_beds_idx
  on public.capacity_signals (hospital_id, beds_available desc);
