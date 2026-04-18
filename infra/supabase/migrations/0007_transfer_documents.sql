-- Generated transfer paperwork (S3-stored, SSE-KMS encrypted)
create table if not exists public.transfer_documents (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references public.cases(id) on delete cascade,
  document_type text not null,
  s3_bucket text not null,
  s3_key text not null,
  sse_kms_key_id text,
  generated_at timestamptz not null default now(),
  constraint transfer_documents_type_chk check (document_type in (
    'acceptance_packet','clinical_summary','transport_orders','voice_briefing_transcript'
  ))
);

create index if not exists transfer_documents_case_idx on public.transfer_documents (case_id);
