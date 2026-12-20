-- B7 REVIEW ONLY. No self-authorization. See README for external session prerequisites.
begin;
do $guard$
begin
  if current_setting('b7.target', true) is distinct from 'disposable-staging'
     or session_user <> 'postgres' or current_user <> session_user then
    raise exception 'B7 requires a separately confirmed disposable staging session';
  end if;
end
$guard$;

-- Private, broker-only API. No role is granted to any existing API principal.
create role b7_broker nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
create role b7_writer nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;
grant b7_broker, b7_writer to postgres;
create schema b7_private;
revoke all on schema b7_private from public, anon, authenticated, service_role;
grant usage on schema b7_private to b7_broker, b7_writer;

-- Provision only disposable, verified Auth identities after separate approval.
create table b7_private.accounts (
  owner_id uuid primary key references auth.users(id),
  enabled boolean not null default false,
  fence bigint not null default 0
);
-- The generation ledger is also the reservation ledger. Keep purged identities.
create table b7_private.generations (
  owner_id uuid not null references b7_private.accounts,
  attachment_id uuid not null,
  generation_id uuid not null,
  base_revision bigint not null check (base_revision >= 0),
  display_name text not null check (length(btrim(display_name)) between 1 and 255),
  kind text not null check (kind in ('pdf','txt','md','docx')),
  size_bytes bigint not null check (size_bytes between 0 and 15000000),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  object_path text generated always as
    (owner_id::text || '/' || attachment_id::text || '/' || generation_id::text) stored,
  state text not null check (state in ('reserved','verified','purging','purged')),
  expires_at timestamptz not null,
  verified_at timestamptz,
  retired_at timestamptz,
  primary key (owner_id,generation_id),
  unique (owner_id,attachment_id,generation_id),
  check (attachment_id <> generation_id),
  check (state <> 'verified' or verified_at is not null),
  check (state <> 'reserved' or verified_at is null)
);
create unique index b7_one_upload on b7_private.generations(owner_id,attachment_id)
  where state = 'reserved';
create table b7_private.files (
  owner_id uuid not null,
  attachment_id uuid not null,
  generation_id uuid not null,
  revision bigint not null check (revision > 0),
  deleted_at timestamptz,
  primary key (owner_id,attachment_id),
  foreign key (owner_id,attachment_id,generation_id)
    references b7_private.generations(owner_id,attachment_id,generation_id)
);
-- A committed base revision can have exactly one successor. Replay returns its receipt.
create table b7_private.receipts (
  owner_id uuid not null,
  attachment_id uuid not null,
  base_revision bigint not null,
  generation_id uuid not null,
  action text not null check (action in ('upload','delete','restore')),
  deleted_at timestamptz,
  primary key (owner_id,attachment_id,base_revision),
  foreign key (owner_id,attachment_id,generation_id)
    references b7_private.generations(owner_id,attachment_id,generation_id)
);

-- Only a trusted broker can establish the transaction-local subject, from a verified JWT.
-- This setting alone is not a credential. No browser role has schema or RPC access.
grant create on schema b7_private to b7_writer;
set local role b7_writer;
create function b7_private.subject() returns uuid
language sql stable security invoker set search_path = ''
return nullif(current_setting('b7.verified_sub', true),'')::uuid;
revoke all on function b7_private.subject() from public;
reset role;
revoke create on schema b7_private from b7_writer;
revoke all on all tables in schema b7_private from public, anon, authenticated, service_role, b7_broker;
grant select, update(fence) on b7_private.accounts to b7_writer;
grant select, insert, update on b7_private.generations, b7_private.files to b7_writer;
grant select, insert on b7_private.receipts to b7_writer;
do $rls$
declare t text;
begin
  foreach t in array array['accounts','generations','files','receipts'] loop
    execute format('alter table b7_private.%I enable row level security', t);
    execute format('alter table b7_private.%I force row level security', t);
    execute format('create policy b7_owner on b7_private.%I to b7_writer
      using (owner_id = b7_private.subject()) with check (owner_id = b7_private.subject())', t);
  end loop;
end
$rls$;
commit;
