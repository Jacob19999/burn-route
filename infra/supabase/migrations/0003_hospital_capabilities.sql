-- Many-to-many tagging of hospitals with capability flags
create table if not exists public.hospital_capabilities (
  hospital_id uuid not null references public.hospitals(id) on delete cascade,
  capability_tag text not null,
  verified_source text,
  verified_at timestamptz,
  metadata jsonb default '{}'::jsonb,
  primary key (hospital_id, capability_tag),
  constraint hospital_capabilities_tag_chk check (capability_tag in (
    'aba_verified_burn',
    'pediatric_burn',
    'level_1_trauma',
    'level_2_trauma',
    'comprehensive_stroke',
    'primary_stroke',
    'stemi_receiving',
    'hems_landing_zone'
  ))
);

create index if not exists hospital_capabilities_tag_idx on public.hospital_capabilities (capability_tag);
