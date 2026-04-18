-- Clerk userIds are strings like `user_2abc...`, not UUIDs. Migrate
-- cases.created_by to text so we can stamp Clerk identity directly
-- without a separate physicians mapping table.

alter table public.cases
  alter column created_by type text
  using created_by::text;
