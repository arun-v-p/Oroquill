-- FEATURE 18 / S1b ONLY. Disposable staging. All fixtures and the probe RPC roll back.
-- Requires three distinct existing synthetic Auth user IDs, supplied as session settings.
begin;
set local f18.target = 'disposable-staging';
set local f18.a = '93cfc07f-ccd2-4b6e-83ab-1b56953afe8b';
set local f18.b = '712d2dee-bbce-4d77-a339-7c5760b4728d';
set local f18.c = '22394a35-bfee-4e5b-9380-4a1c68b5c6b9';

do $guard$
begin
  if current_setting('f18.target', true) is distinct from 'disposable-staging'
     or current_user <> 'postgres' or session_user <> current_user then
    raise exception 'Requires explicit staging confirmation and a direct postgres session';
  end if;
end
$guard$;

do $audit$
declare
  t regclass;
  r text;
  visible boolean;
begin
  if not (select rolbypassrls or rolsuper from pg_roles where rolname=current_user) then
    raise exception 'Fixture setup requires staging administrator BYPASSRLS';
  end if;
  -- Skipped because 03_apply_rpc.sql and 05_pull_and_ack_rpc.sql are already installed:
  -- if exists (select from pg_proc where pronamespace='public'::regnamespace
  --            and left(proname,4)='f18_') then
  --   raise exception 'S1b expects no public Feature 18 RPCs, including overloads';
  -- end if;
  foreach t in array array['public.f18_heads'::regclass,'public.f18_records'::regclass,
    'f18_private.operations'::regclass,'f18_private.devices'::regclass,
    'f18_private.enabled_accounts'::regclass] loop
    if not exists (select from pg_class where oid=t and relrowsecurity and relforcerowsecurity
                   and relowner='f18_ddl'::regrole) then
      raise exception 'Unsafe owner/RLS on %', t;
    end if;
    foreach r in array array['anon','authenticated'] loop
      visible := r='authenticated' and t in ('public.f18_heads'::regclass,'public.f18_records'::regclass);
      if has_table_privilege(r,t,'SELECT') <> visible
         or has_any_column_privilege(r,t,'SELECT') <> visible
         or has_table_privilege(r,t,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
         or has_any_column_privilege(r,t,'INSERT,UPDATE,REFERENCES') then
        raise exception 'Unexpected effective permissions for % on %',r,t;
      end if;
    end loop;
    if has_table_privilege('f18_writer',t,'DELETE,TRUNCATE')
       or not has_table_privilege('f18_writer',t,'SELECT') then
      raise exception 'Writer ACL failure on %',t;
    end if;
  end loop;
  if has_function_privilege('anon','f18_private.allowed()','EXECUTE')
     or not has_function_privilege('authenticated','f18_private.allowed()','EXECUTE')
     or has_column_privilege('f18_writer','public.f18_heads','floor_rev','UPDATE')
     or not has_column_privilege('f18_writer','public.f18_heads','head','UPDATE')
     or exists (select from pg_roles where rolname in ('f18_writer','f18_ddl','anon','authenticated')
                and (rolsuper or rolbypassrls or rolcreaterole))
     or exists (select from pg_roles where rolname in ('f18_writer','f18_ddl') and rolcanlogin)
  then raise exception 'Unsafe role or helper privileges'; end if;
end
$audit$;

-- Duplicate IDs, existing memberships or missing Auth users abort the transaction.
insert into f18_private.enabled_accounts(user_id,enabled) values
  (current_setting('f18.a')::uuid,true),
  (current_setting('f18.b')::uuid,true),
  (current_setting('f18.c')::uuid,false);
insert into public.f18_heads(user_id,head)
  select user_id,1 from f18_private.enabled_accounts
  where user_id in (current_setting('f18.a')::uuid,current_setting('f18.b')::uuid,current_setting('f18.c')::uuid);
insert into public.f18_records(user_id,scope,item_id,revision,payload)
  select user_id,'notes','s1b',1,jsonb_build_object('id','s1b','title',user_id::text)
  from public.f18_heads
  where user_id in (current_setting('f18.a')::uuid,current_setting('f18.b')::uuid,current_setting('f18.c')::uuid);

-- Transaction-local test double, invisible to other sessions. No owner argument.
-- The unfiltered UPDATE must run with writer RLS and return exactly one row.
grant create on schema public to f18_writer;
set local role f18_writer;
create function public.f18_s1b_probe() returns uuid
language plpgsql security definer set search_path = ''
as $rpc$
declare
  touched uuid;
begin
  if f18_private.allowed() is not true then
    raise exception 'Ineligible' using errcode='42501';
  end if;
  update public.f18_records set payload=payload where item_id='s1b'
    returning user_id into strict touched;
  return touched;
end
$rpc$;
reset role;
revoke create on schema public from f18_writer;
revoke all on function public.f18_s1b_probe() from public, anon, authenticated, service_role;
grant execute on function public.f18_s1b_probe() to authenticated, f18_writer;

-- DO runs as invoker. Change effective role before every access assertion.
do $test$
declare
  actor text;
  uid uuid;
  victim uuid;
  expected integer;
  stmt text;
begin
  foreach actor in array array['a','b','c','anonymous_auth','anon'] loop
    uid := case actor when 'anon' then null when 'anonymous_auth' then current_setting('f18.a')::uuid
           else current_setting('f18.'||actor)::uuid end;
    victim := current_setting(case when actor='a' then 'f18.b' else 'f18.a' end)::uuid;
    expected := case when actor in ('a','b') then 1 else 0 end;
    perform set_config('request.jwt.claim.sub',coalesce(uid::text,''),true);
    perform set_config('request.jwt.claims',jsonb_build_object(
      'sub',uid,'role',case when actor='anon' then 'anon' else 'authenticated' end,
      'is_anonymous',actor='anonymous_auth')::text,true);
    if actor='anon' then
      set local role anon;
    else
      set local role authenticated;
    end if;

    if actor<>'anon' then
      if current_user<>'authenticated' or auth.uid() is distinct from uid
         or (select count(*) from public.f18_heads)<>expected
         or (select count(*) from public.f18_records)<>expected
         or exists(select from public.f18_heads where user_id<>uid)
         or exists(select from public.f18_records where user_id<>uid)
      then raise exception 'Read isolation failed for %',actor; end if;
    else
      if current_user<>'anon' then raise exception 'Wrong role'; end if;
      begin
        perform 1 from public.f18_records;
        raise exception 'Anon read succeeded';
      exception when insufficient_privilege then null; end;
    end if;

    foreach stmt in array array[
      'select * from f18_private.enabled_accounts',
      'select * from f18_private.operations',
      'select * from f18_private.devices',
      'update f18_private.enabled_accounts set enabled=true',
      'update public.f18_heads set head=head+1',
      'update public.f18_records set payload=payload',
      'delete from public.f18_records',
      format('insert into public.f18_records(user_id,scope,item_id,revision,payload)
              values (%L,''notes'',''probe'',2,''{}'')',victim),
      format('update public.f18_records set payload=payload where user_id=%L',victim),
      format('delete from public.f18_records where user_id=%L',victim)
    ] loop
      begin
        execute stmt;
        raise exception 'Unexpected direct access by %',actor;
      exception when insufficient_privilege then null; end;
    end loop;

    if expected=1 then
      if public.f18_s1b_probe() is distinct from uid then
        raise exception 'Wrong RPC owner for %',actor;
      end if;
      begin
        execute format('select public.f18_s1b_probe(p_user_id => %L::uuid)',victim);
        raise exception 'Forged owner argument accepted';
      exception when undefined_function then null; end;
    else
      begin
        perform public.f18_s1b_probe();
        raise exception 'Unexpected RPC access by %',actor;
      exception when insufficient_privilege then null; end;
    end if;
    reset role;
    raise notice 'PASS %',actor;
  end loop;

  -- Exercise RLS independently of the API role's blanket write denial.
  perform set_config('request.jwt.claim.sub',current_setting('f18.a'),true);
  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',current_setting('f18.a'),'role','authenticated','is_anonymous',false)::text,true);
  set local role f18_writer;
  update public.f18_heads set head=head+1 where user_id=current_setting('f18.a')::uuid;
  if not found then raise exception 'Writer positive control failed'; end if;
  begin
    update public.f18_heads set head=head+2 where user_id=current_setting('f18.a')::uuid;
    raise exception 'Non-monotonic step accepted';
  exception when check_violation then null; end;
  insert into public.f18_records(user_id,scope,item_id,revision,payload)
    values (current_setting('f18.a')::uuid,'notes','writer-control',2,'{}');
  begin
    update public.f18_records set user_id=current_setting('f18.b')::uuid
      where item_id='writer-control';
    raise exception 'Writer reassigned ownership';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.f18_records(user_id,scope,item_id,revision,payload)
      values (current_setting('f18.b')::uuid,'notes','foreign',3,'{}');
    raise exception 'Foreign writer insert succeeded';
  exception when insufficient_privilege then null; end;
  reset role;
  raise notice 'PASS writer';
end
$test$;
rollback;
