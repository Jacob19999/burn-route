-- Mass-casualty per-patient cohort persistence.
--
-- Before this migration, cases stored a single clinical profile (age_years,
-- tbsa_percent, mechanism, inhalation_injury, comorbidities) + a scalar
-- patient_count. That shape lost the per-patient inputs and per-patient
-- hospital assignments when the cohort was heterogeneous (one 40% flame +
-- inhalation alongside one 5% scald).
--
-- patients_json is additive + nullable: NULL on legacy single-profile rows
-- (the top-level columns remain the source of truth). Populated on cohort
-- rows with the shape { patients: PatientProfile[], assignments: PatientAssignment[] }.
-- Keeping it as JSONB means no join required to re-render a case and no data
-- migration for existing rows.

ALTER TABLE cases
  ADD COLUMN IF NOT EXISTS patients_json JSONB;

COMMENT ON COLUMN cases.patients_json IS
  'Mass-casualty per-patient profiles + hospital assignments. NULL for single-profile cases (top-level age_years/tbsa_percent/mechanism fields remain the source of truth).';
