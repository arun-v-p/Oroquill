-- FEATURE 18 / S1b ONLY. Fresh disposable Supabase staging project. Never production.
-- One-shot, fail closed. Use psql ON_ERROR_STOP and the session guard in README.md.
begin;
set local f18.target = 'disposable-staging';
do $guard$
begin
  if current_setting('f18.target', true) is distinct from 'disposable-staging'
     or current_user <> 'postgres' or session_user <> current_user then
    raise exception 'Requires explicit staging confirmation and a direct postgres session';
  end if;
end
$guard$;

do $preflight$
begin
  if exists (select from pg_roles where rolname in ('anon','authenticated')
             and (rolsuper or rolbypassrls or has_schema_privilege(oid,'public','CREATE')))
     or exists (select from pg_proc where pronamespace = 'public'::regnamespace
                and left(proname,4)='f18_') then
    raise exception 'Unsafe API roles or existing Feature 18 functions; use a fresh project';
  end if;
end
$preflight$;

create role f18_ddl nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
create role f18_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
grant f18_ddl, f18_writer to postgres;
alter default privileges for role f18_ddl revoke execute on functions from public;
alter default privileges for role f18_writer revoke execute on functions from public;

create schema f18_private;
revoke all on schema f18_private from public, anon, authenticated, service_role;
grant usage, create on schema f18_private to f18_writer, f18_ddl;
-- The writer needs EXECUTE on the bound UID function, without auth schema USAGE.
grant execute on function auth.uid() to f18_writer;
grant usage on schema public to f18_writer, f18_ddl;
grant create on schema public to f18_ddl;

-- The installer creates the FK to auth.users without granting access to Auth tables.
create table f18_private.enabled_accounts (
  user_id uuid primary key references auth.users(id),
  enabled boolean not null default false
);
create table public.f18_heads (
  user_id uuid primary key references f18_private.enabled_accounts(user_id),
  head bigint not null default 0 check (head >= 0),
  floor_rev bigint not null default 0 check (floor_rev between 0 and head)
);
create table public.f18_records (
  user_id uuid not null references public.f18_heads(user_id),
  scope text not null check (scope in (
    'tasks','deadlines','timetable','notes','planner','revision_plans',
    'calendar_events','semester_templates','study_resources','exam_timetable',
    'exam_notes','material_subjects','material_folders','material_files',
    'preference','calendar_breaks','focus_sessions')),
  item_id text not null check (length(btrim(item_id)) between 1 and 200),
  revision bigint not null check (revision > 0),
  payload jsonb,
  changed_at timestamptz not null default clock_timestamp(),
  deleted_at timestamptz,
  primary key (user_id,scope,item_id),
  unique (user_id,revision),
  check ((deleted_at is null and payload is not null and jsonb_typeof(payload)='object')
      or (deleted_at is not null and payload is null))
);
create table f18_private.operations (
  user_id uuid not null references public.f18_heads(user_id),
  op_id uuid not null,
  request_hash bytea not null check (octet_length(request_hash)=32),
  outcome text not null check (outcome in ('applied','conflict','deleted')),
  result_revision bigint not null check (result_revision >= 0),
  primary key (user_id,op_id)
);
create table f18_private.devices (
  user_id uuid not null references public.f18_heads(user_id),
  device_id uuid not null,
  ack_rev bigint not null default 0 check (ack_rev >= 0),
  seen_at timestamptz not null default clock_timestamp(),
  retired_at timestamptz,
  primary key (user_id,device_id)
);

revoke all on table f18_private.enabled_accounts, public.f18_heads, public.f18_records,
  f18_private.operations, f18_private.devices from public, anon, authenticated, service_role;
grant select on public.f18_heads, public.f18_records to authenticated;
grant select on f18_private.enabled_accounts, public.f18_heads, public.f18_records,
  f18_private.operations, f18_private.devices to f18_writer;
grant update (head) on public.f18_heads to f18_writer;
grant insert, update on public.f18_records, f18_private.devices to f18_writer;
grant insert on f18_private.operations to f18_writer;

alter table f18_private.enabled_accounts enable row level security;
alter table f18_private.enabled_accounts force row level security;
alter table public.f18_heads enable row level security;
alter table public.f18_heads force row level security;
alter table public.f18_records enable row level security;
alter table public.f18_records force row level security;
alter table f18_private.operations enable row level security;
alter table f18_private.operations force row level security;
alter table f18_private.devices enable row level security;
alter table f18_private.devices force row level security;

-- Deliberately independent of allowed() to avoid recursive policy evaluation.
create policy own_membership on f18_private.enabled_accounts for select to f18_writer
  using (user_id = (select auth.uid()));

-- Bind auth.uid() as the installer. Keep the SQL-standard RETURN body.
create or replace function f18_private.current_uid()
returns uuid
language sql
stable
security invoker
set search_path = ''
return auth.uid();

revoke all on function f18_private.current_uid()
  from public, anon, authenticated, service_role;
grant execute on function f18_private.current_uid()
  to f18_writer;

create function f18_private.allowed() returns boolean
language sql stable security definer set search_path = ''
as $allowed$
  select auth.uid() is not null
    and (auth.jwt() ->> 'role') is not distinct from 'authenticated'
    and (auth.jwt() -> 'is_anonymous') is not distinct from 'false'::jsonb
    and exists (select 1 from f18_private.enabled_accounts
                where user_id = auth.uid() and enabled);
$allowed$;
revoke all on function f18_private.allowed() from public, anon, authenticated, service_role;
grant execute on function f18_private.allowed() to authenticated, f18_writer;
revoke create on schema f18_private from f18_writer;

-- Bound policy expressions can call the helper without client schema USAGE.
create policy own_read on public.f18_heads for select to authenticated, f18_writer
  using (user_id = (select auth.uid()) and (select f18_private.allowed()));
create policy own_update on public.f18_heads for update to f18_writer
  using (user_id = (select auth.uid()) and (select f18_private.allowed()))
  with check (user_id = (select auth.uid()) and (select f18_private.allowed()));

create policy own_read on public.f18_records for select to authenticated, f18_writer
  using (user_id = (select auth.uid()) and (select f18_private.allowed()));
create policy own_insert on public.f18_records for insert to f18_writer
  with check (user_id = (select auth.uid()) and (select f18_private.allowed()));
create policy own_update on public.f18_records for update to f18_writer
  using (user_id = (select auth.uid()) and (select f18_private.allowed()))
  with check (user_id = (select auth.uid()) and (select f18_private.allowed()));

create policy own_read on f18_private.operations for select to f18_writer
  using (user_id = (select auth.uid()) and (select f18_private.allowed()));
create policy own_insert on f18_private.operations for insert to f18_writer
  with check (user_id = (select auth.uid()) and (select f18_private.allowed()));

create policy own_read on f18_private.devices for select to f18_writer
  using (user_id = (select auth.uid()) and (select f18_private.allowed()));
create policy own_insert on f18_private.devices for insert to f18_writer
  with check (user_id = (select auth.uid()) and (select f18_private.allowed()));
create policy own_update on f18_private.devices for update to f18_writer
  using (user_id = (select auth.uid()) and (select f18_private.allowed()))
  with check (user_id = (select auth.uid()) and (select f18_private.allowed()));

-- Enforce single increments even for a future writer. Allocation and receipt
-- insertion must still share the S1c RPC transaction and account lock.
create function f18_private.check_increment() returns trigger
language plpgsql security invoker set search_path = ''
as $increment$
begin
  if new.head <> old.head + 1 then
    raise exception 'Invalid head increment' using errcode = '23514';
  end if;
  return new;
end
$increment$;
revoke all on function f18_private.check_increment() from public, anon, authenticated, service_role;
create trigger f18_increment before update of head on public.f18_heads
  for each row execute function f18_private.check_increment();

alter function f18_private.check_increment() owner to f18_ddl;
alter table public.f18_heads owner to f18_ddl;
alter table public.f18_records owner to f18_ddl;
alter table f18_private.operations owner to f18_ddl;
alter table f18_private.devices owner to f18_ddl;
alter table f18_private.enabled_accounts owner to f18_ddl;
revoke create on schema public from f18_ddl;
-- Transfer schema ownership requires database CREATE. Avoid granting it:
-- the locked private namespace stays with the installer, tables with f18_ddl.

do $audit$
begin
  if exists (
    select from pg_roles r where r.rolname in ('authenticated','anon','service_role')
      and (pg_has_role(r.oid,'f18_writer','MEMBER') or pg_has_role(r.oid,'f18_ddl','MEMBER')
           or has_schema_privilege(r.oid,'f18_private','USAGE'))
  ) or exists (
    select from pg_publication_tables where schemaname='f18_private'
       or (schemaname='public' and tablename in ('f18_heads','f18_records'))
  ) then
    raise exception 'Unexpected role, private schema access or publication';
  end if;
end
$audit$;
commit;
