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

-- Two unused non-anonymous fixture accounts. No physical Storage operations.
do $fixtures$
declare a uuid := current_setting('b7.a')::uuid;
  b uuid := current_setting('b7.b')::uuid;
begin
  if a=b or exists (select from b7_private.accounts where owner_id in (a,b))
     or (select count(*) from auth.users where id in (a,b) and is_anonymous is false)<>2 then
    raise exception 'Two fresh non-anonymous accounts required';
  end if;
  if not exists (select from pg_roles where rolname='b7_runtime' and rolcanlogin
      and not (rolsuper or rolinherit or rolbypassrls or rolcreatedb or rolcreaterole or rolreplication))
    or not pg_has_role('b7_runtime','b7_broker','SET')
    or pg_has_role('b7_runtime','b7_writer','MEMBER')
    or has_schema_privilege('b7_runtime','b7_private','USAGE')
    or has_table_privilege('b7_broker','b7_private.generations','SELECT,INSERT,UPDATE,DELETE')
    or has_function_privilege('b7_broker','b7_private.begin_cleanup(uuid)','EXECUTE')
    or has_function_privilege('b7_broker','b7_private.finish(uuid,uuid,bigint,text,bigint,text)','EXECUTE')
    or exists (select from pg_proc p cross join
      (values ('anon'),('authenticated'),('service_role'),('b7_runtime')) as roles(principal)
      where p.pronamespace='b7_private'::regnamespace
        and has_function_privilege(principal,p.oid,'EXECUTE')) then
    raise exception 'Unexpected broker privileges';
  end if;
  insert into b7_private.accounts(owner_id,enabled) values (a,true),(b,true);
end
$fixtures$;

select set_config('b7.verified_sub',current_setting('b7.a'),true);
select set_config('b7.test_file',gen_random_uuid()::text,true);
select set_config('b7.test_gen',gen_random_uuid()::text,true);
set local role b7_broker;
do $claim$
declare f uuid := current_setting('b7.test_file')::uuid;
  g uuid := current_setting('b7.test_gen')::uuid;
  t uuid;
begin
  perform b7_private.reserve(f,g,0,'test.txt','txt',10,repeat('a',64));
  t := b7_private.claim_writer(g);
  perform set_config('b7.test_token',t::text,true);
  perform b7_private.renew_writer(g,t);
  begin
    perform b7_private.claim_writer(g);
    raise exception 'Duplicate writer';
  exception when lock_not_available then null; end;
  begin
    perform b7_private.start_write(g,gen_random_uuid());
    raise exception 'Wrong token accepted';
  exception when lock_not_available then null; end;
  begin
    perform b7_private.freeze_cleanup(f,g);
    raise exception 'Live writer bypassed';
  exception when lock_not_available then null; end;
  perform set_config('b7.verified_sub',current_setting('b7.b'),true);
  if b7_private.transfer_status(f,g) is not null then raise exception 'Foreign status'; end if;
  begin
    perform b7_private.start_write(g,t);
    raise exception 'Foreign writer';
  exception when lock_not_available then null; end;
  perform set_config('b7.verified_sub',current_setting('b7.a'),true);
end
$claim$;
reset role;
update b7_private.generations set writer_until=clock_timestamp()-interval '1 minute'
  where owner_id=current_setting('b7.a')::uuid and generation_id=current_setting('b7.test_gen')::uuid;
set local role b7_broker;
do $reclaim$
declare f uuid := current_setting('b7.test_file')::uuid;
  g uuid := current_setting('b7.test_gen')::uuid;
  old_token uuid := current_setting('b7.test_token')::uuid;
  t uuid := b7_private.claim_writer(g);
begin
  if t=old_token then raise exception 'Token reused'; end if;
  begin
    perform b7_private.finish_upload(f,g,0,10,repeat('a',64),old_token);
    raise exception 'Stale finalize';
  exception when lock_not_available then null; end;
  perform b7_private.start_write(g,t);
  perform set_config('b7.test_token',t::text,true);
  begin
    perform b7_private.finish_upload(f,g,0,10,repeat('a',64),t);
    raise exception 'Unsettled finalize';
  exception when lock_not_available then null; end;
  begin
    perform b7_private.settle_write(g,old_token);
    raise exception 'Stale acknowledgement';
  exception when lock_not_available then null; end;
end
$reclaim$;
reset role;
update b7_private.generations set writer_until=clock_timestamp()-interval '1 minute'
  where owner_id=current_setting('b7.a')::uuid and generation_id=current_setting('b7.test_gen')::uuid;
set local role b7_broker;
do $pending$
begin
  begin
    perform b7_private.claim_writer(current_setting('b7.test_gen')::uuid);
    raise exception 'Reclaimed unresolved write';
  exception when lock_not_available then null; end;
end
$pending$;
reset role;
update b7_private.generations set expires_at=clock_timestamp()-interval '1 minute'
  where owner_id=current_setting('b7.a')::uuid and generation_id=current_setting('b7.test_gen')::uuid;
set local role b7_broker;
do $cleanup$
declare f uuid := current_setting('b7.test_file')::uuid;
  g uuid := current_setting('b7.test_gen')::uuid;
  t uuid := current_setting('b7.test_token')::uuid;
begin
  begin
    perform b7_private.freeze_cleanup(f,g);
    raise exception 'Purged pending write';
  exception when lock_not_available then null; end;
  begin
    perform b7_private.confirm_removed(g);
    raise exception 'Premature release';
  exception when invalid_parameter_value then null; end;
  perform b7_private.settle_write(g,t);
  perform b7_private.freeze_cleanup(f,g);
  if (select held from b7_private.usage_bytes()) is distinct from 10 then
    raise exception 'Lost held bytes';
  end if;
  begin
    perform b7_private.start_write(g,t);
    raise exception 'Late write';
  exception when lock_not_available then null; end;
  perform b7_private.confirm_removed(g);
  if (select held from b7_private.usage_bytes()) is distinct from 0 then
    raise exception 'Held bytes not released';
  end if;
end
$cleanup$;
do $recovery$
declare f uuid := gen_random_uuid();
  g uuid := gen_random_uuid();
  t uuid;
  receipt jsonb;
  status jsonb;
begin
  perform b7_private.reserve(f,g,0,'file.txt','txt',3,repeat('b',64));
  t := b7_private.claim_writer(g);
  perform b7_private.start_write(g,t);
  perform b7_private.settle_write(g,t);
  begin
    perform b7_private.change_file(f,g,0,'upload');
    raise exception 'Upload bypass';
  exception when invalid_parameter_value then null; end;
  begin
    perform b7_private.finish_upload(f,g,0,3,repeat('c',64),t);
    raise exception 'Invalid digest';
  exception when check_violation then null; end;
  receipt := b7_private.finish_upload(f,g,0,3,repeat('b',64),t);
  status := b7_private.transfer_status(f,g);
  if status->>'state' is distinct from 'verified' or status->'receipt' is distinct from receipt
     or status->>'baseRevision' is distinct from '0' or status ?| array['writer_token','object_path'] then
    raise exception 'Incorrect recovery status';
  end if;
  perform b7_private.change_file(f,g,1,'delete');
  perform b7_private.change_file(f,g,2,'restore');
  raise notice 'PASS B7 writer fencing and recovery';
end
$recovery$;
reset role;
rollback;
