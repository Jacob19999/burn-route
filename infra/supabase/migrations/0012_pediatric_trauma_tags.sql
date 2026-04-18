-- Extend capability_tag whitelist to carry NIRD's pediatric trauma levels.
-- NIRD has PEDS_TRAUMA_L1 and PEDS_TRAUMA_L2 columns — we preserve level
-- fidelity so the trauma CriteriaPack (Hour 17-20 planning) can reason about
-- pediatric-vs-adult trauma tiers.

alter table public.hospital_capabilities
  drop constraint if exists hospital_capabilities_tag_chk;

alter table public.hospital_capabilities
  add constraint hospital_capabilities_tag_chk
  check (capability_tag in (
    'aba_verified_burn',
    'pediatric_burn',
    'level_1_trauma',
    'level_2_trauma',
    'pediatric_trauma_l1',
    'pediatric_trauma_l2',
    'comprehensive_stroke',
    'primary_stroke',
    'stemi_receiving',
    'hems_landing_zone'
  ));
