-- 042: when a person was created in the ATS.
-- Bounds outcome attribution: a recruiter who joined in July is not credited
-- with April hires on the reqs they inherited. Populated by the Greenhouse
-- users pass from /users.created_at; null for CSV tenants.
alter table public.users add column if not exists ats_created_at timestamptz;
