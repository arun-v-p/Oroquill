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

-- No physical objects. SQL probes cannot establish API/JWT isolation.
do $acl$
declare principal text;
begin
  foreach principal in array array['anon','authenticated','service_role'] loop
    if has_schema_privilege(principal,'b7_private','usage')
       or pg_has_role(principal,'b7_broker','member') or pg_has_role(principal,'b7_writer','member')
       or exists (select from pg_proc where pronamespace='b7_private'::regnamespace
                  and has_function_privilege(principal,oid,'execute')) then
      raise exception 'Unexpected privilege for %',principal;
    end if;
  end loop;
  if exists (select from pg_roles where rolname in ('b7_writer','b7_broker')
              and (rolcanlogin or rolbypassrls or rolsuper))
     or exists (select from pg_class where relnamespace='b7_private'::regnamespace
                and relkind='r' and (not relrowsecurity or not relforcerowsecurity))
     or (select count(*) from pg_policies where schemaname='storage'
         and (tablename,policyname) in (('objects','b7_no_direct_objects'),('buckets','b7_no_direct_bucket'))
         and permissive='RESTRICTIVE' and cmd='ALL')<>2 then
    raise exception 'Unexpected role or policy configuration';
  end if;
end
$acl$;
-- The caller supplies two different, unused disposable Auth UUIDs.
do $fixtures$
declare
  a uuid := current_setting('b7.a')::uuid;
  b uuid := current_setting('b7.b')::uuid;
begin
  if a=b or exists (select from b7_private.accounts where owner_id in (a,b)) then
    raise exception 'Two fresh identities required';
  end if;
  insert into b7_private.accounts(owner_id,enabled) values (a,true),(b,true);
end
$fixtures$;
select set_config('b7.verified_sub',current_setting('b7.a'),true);
set local role b7_broker;

do $quota$
declare
  a uuid := current_setting('b7.a')::uuid;
  b uuid := current_setting('b7.b')::uuid;
  f uuid := gen_random_uuid();
  g uuid := gen_random_uuid();
  digest text := repeat('a',64);
  path text;
begin
  begin
    perform 1 from b7_private.accounts;
    raise exception 'Broker read a base table';
  exception when insufficient_privilege then null; end;
  begin
    perform b7_private.reserve(f,g,0,'a.pdf','pdf',15000001,digest);
    raise exception 'Oversize file accepted';
  exception when invalid_parameter_value then null; end;
  path := b7_private.reserve(f,g,0,'a.pdf','pdf',15000000,digest);
  if path is distinct from (a::text||'/'||f::text||'/'||g::text)
     or b7_private.reserve(f,g,0,'a.pdf','pdf',15000000,digest) is distinct from path then
    raise exception 'Invalid reservation replay';
  end if;
  begin
    perform b7_private.reserve(f,g,0,'a.pdf','pdf',1,digest);
    raise exception 'Changed replay accepted';
  exception when invalid_parameter_value then null; end;
  perform b7_private.finish(f,g,0,'upload',15000000,digest);
  for i in 1..5 loop
    perform b7_private.reserve(gen_random_uuid(),gen_random_uuid(),0,'b.pdf','pdf',15000000,digest);
  end loop;
  perform b7_private.reserve(gen_random_uuid(),gen_random_uuid(),0,'c.pdf','pdf',10000000,digest);
  if not exists(select from b7_private.usage_bytes() where committed=15000000 and held=85000000) then
    raise exception 'Quota arithmetic failed';
  end if;
  begin
    perform b7_private.reserve(gen_random_uuid(),gen_random_uuid(),0,'d.pdf','pdf',1,digest);
    raise exception 'Exceeded user quota';
  exception when check_violation then null; end;
  perform set_config('b7.verified_sub',b::text,true);
  if exists(select from b7_private.catalog()) or
     not exists(select from b7_private.usage_bytes() where committed=0 and held=0) then
    raise exception 'Foreign file or usage visible';
  end if;
  begin
    perform b7_private.finish(f,g,1,'delete');
    raise exception 'Foreign deletion accepted';
  exception when invalid_parameter_value then null; end;
  if b7_private.reserve(f,g,0,'b.pdf','pdf',1,digest) is distinct from
     (b::text||'/'||f::text||'/'||g::text) then raise exception 'Owner path collision'; end if;
  perform set_config('b7.verified_sub','',true);
  begin
    perform b7_private.catalog();
    raise exception 'Missing identity accepted';
  exception when insufficient_privilege then null; end;
end
$quota$;
reset role;
update b7_private.accounts set enabled=false where owner_id=current_setting('b7.b')::uuid;
select set_config('b7.verified_sub',current_setting('b7.b'),true);
set local role b7_broker;
do $disabled$
begin
  begin
    perform b7_private.usage_bytes();
    raise exception 'Disabled identity accepted';
  exception when insufficient_privilege then null; end;
  raise notice 'PASS B7 isolation and quota';
end
$disabled$;
rollback;
