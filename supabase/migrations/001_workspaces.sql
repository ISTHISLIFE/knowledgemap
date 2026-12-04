begin;

create table public.workspaces (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null unique default auth.uid() references auth.users(id) on delete cascade,
  data jsonb not null,
  revision integer not null check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 4000000)
);

alter table public.workspaces enable row level security;
revoke all on table public.workspaces from public, anon, authenticated;
grant select on table public.workspaces to authenticated;
grant insert (owner_id, data, revision, updated_at), update (data, revision, updated_at)
  on table public.workspaces to authenticated;

create policy workspace_read on public.workspaces for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy workspace_create on public.workspaces for insert to authenticated
  with check ((select auth.uid()) = owner_id and revision = 1);
create policy workspace_write on public.workspaces for update to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

commit;
