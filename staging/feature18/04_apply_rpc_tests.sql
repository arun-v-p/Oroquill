-- FEATURE 18 / S1c. Disposable staging only. All fixtures roll back.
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

do $identity$
declare
  helper regprocedure := 'f18_private.current_uid()'::regprocedure;
begin
  if not exists (
    select from pg_proc
    where oid=helper and proowner='postgres'::regrole and not prosecdef
      and prorettype='uuid'::regtype and provolatile='s'
      and prosqlbody is not null and proconfig @> array['search_path=""']
  ) then raise exception 'Unexpected current_uid definition'; end if;

  if not has_function_privilege('f18_writer',helper,'EXECUTE')
     or has_function_privilege('anon',helper,'EXECUTE')
     or has_function_privilege('authenticated',helper,'EXECUTE')
     or has_function_privilege('service_role',helper,'EXECUTE')
  then raise exception 'Unexpected current_uid privileges'; end if;

  if not exists (select from pg_roles where rolname='f18_writer' and not rolbypassrls and not rolsuper)
     or has_schema_privilege('f18_writer','auth','USAGE')
  then raise exception 'Unexpected f18_writer privileges'; end if;
end
$identity$;

do $check$
declare
  rpc regprocedure := 'public.f18_apply_v1(uuid,text,text,text,text,jsonb)'::regprocedure;
begin
  if not has_function_privilege('authenticated',rpc,'EXECUTE')
     or has_function_privilege('anon',rpc,'EXECUTE')
     or has_function_privilege('service_role',rpc,'EXECUTE')
     or not exists (select from pg_proc where oid=rpc and prosecdef and proowner='f18_writer'::regrole)
  then raise exception 'Unexpected RPC permissions'; end if;
end
$check$;

-- Plain inserts fail closed on reused accounts, missing Auth users or duplicate UUIDs.
insert into f18_private.enabled_accounts(user_id,enabled) values
  (current_setting('f18.a')::uuid,true),
  (current_setting('f18.b')::uuid,true),
  (current_setting('f18.c')::uuid,false);
insert into public.f18_heads(user_id,head) values
  (current_setting('f18.a')::uuid,9007199254740991),
  (current_setting('f18.b')::uuid,0),
  (current_setting('f18.c')::uuid,0);

do $tests$
declare
  a uuid := current_setting('f18.a')::uuid;
  b uuid := current_setting('f18.b')::uuid;
  c uuid := current_setting('f18.c')::uuid;
  actor uuid;
  op1 uuid := '00000000-0000-4000-8000-000000000001';
  op2 uuid := '00000000-0000-4000-8000-000000000002';
  op3 uuid := '00000000-0000-4000-8000-000000000003';
  op4 uuid := '00000000-0000-4000-8000-000000000004';
  op5 uuid := '00000000-0000-4000-8000-000000000005';
  r1 text := '9007199254740992';
  r2 text := '9007199254740993';
  r3 text := '9007199254740994';
  original jsonb := '{"id":"n","title":"first","content":"","tags":[],"pinned":false,
    "createdAt":"2026-01-01T00:00:00Z","updatedAt":"2099-01-01T00:00:00Z"}';
  edited jsonb := original || '{"title":"second","updatedAt":"2026-01-02T00:00:00Z"}'::jsonb;
  first_receipt jsonb;
  stale jsonb;
  result jsonb;
  bad record;
begin
  foreach actor in array array[a,b,c] loop
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object(
      'sub',actor,'role','authenticated','is_anonymous',false)::text,true);
    set local role authenticated;
    if actor=a then
      first_receipt := public.f18_apply_v1(op1,'notes','n','0','put',original);
      if first_receipt is distinct from jsonb_build_object('op_id',op1,'outcome','applied','revision',r1)
         or not exists (select from public.f18_records where user_id=a and item_id='n'
                        and revision=r1::bigint and payload=original and deleted_at is null)
      then raise exception 'Insert failed'; end if;

      result := public.f18_apply_v1(op2,'notes','n',r1,'put',edited);
      if result is distinct from jsonb_build_object('op_id',op2,'outcome','applied','revision',r2)
      then raise exception 'Update failed'; end if;

      stale := public.f18_apply_v1(op3,'notes','n',r1,'put',original);
      if stale is distinct from jsonb_build_object('op_id',op3,'outcome','conflict','revision',r2)
         or not exists (select from public.f18_records where user_id=a and item_id='n'
                        and revision=r2::bigint and payload=edited and deleted_at is null)
      then raise exception 'Stale write or timestamp override'; end if;

      -- Leave A live while B tries to delete it. Wrong hashes and malformed input must fail.
      for bad in select * from (values
        (op1,'notes','n','0','put',edited),
        (null,'notes','n','0','put',original),
        (op4,'materials','n','0','put',original),
        (op4,'notes',' ','0','delete',null),
        (op4,'notes','n','01','put',original),
        (op4,'notes','n','9223372036854775808','put',original),
        (op4,'notes','x','0','put',original),
        (op4,'notes','n','0','put',original - 'title'),
        (op4,'notes','n','0','delete','null'::jsonb),
        (op4,'preference','theme','0','put','{"value":true}'::jsonb)
      ) as v(op,scope,item,base,action,body) loop
        begin
          perform public.f18_apply_v1(bad.op,bad.scope,bad.item,bad.base,bad.action,bad.body);
          raise exception 'Invalid request accepted';
        exception when invalid_parameter_value then null;
        end;
      end loop;
    elsif actor=b then
      if exists (select from public.f18_records where user_id=a) then
        raise exception 'B saw A';
      end if;
      -- Same op and item as A. B has no such record and must learn no A revision.
      result := public.f18_apply_v1(op1,'notes','n',r2,'delete',null);
      if result is distinct from jsonb_build_object('op_id',op1,'outcome','conflict','revision','0')
      then raise exception 'Foreign delete or receipt disclosure'; end if;
      begin
        execute 'select public.f18_apply_v1($1,$2,$3,$4,$5,$6,p_user_id => $7)'
          using op4,'notes'::text,'n'::text,r2,'delete'::text,null::jsonb,a;
        raise exception 'Owner override accepted';
      exception when undefined_function then null;
      end;
    else
      begin
        perform public.f18_apply_v1(op1,'notes','n','0','put',original);
        raise exception 'Disabled account accepted';
      exception when insufficient_privilege then null;
      end;
    end if;
    reset role;
  end loop;

  perform set_config('request.jwt.claim.sub',a::text,true);
  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',a,'role','authenticated','is_anonymous',false)::text,true);
  set local role anon;
  begin
    perform public.f18_apply_v1(op4,'notes','n',r2,'delete',null);
    raise exception 'Anon executed apply';
  exception when insufficient_privilege then null;
  end;
  reset role;
  set local role authenticated;
  result := public.f18_apply_v1(op4,'notes','n',r2,'delete',null);
  if result is distinct from jsonb_build_object('op_id',op4,'outcome','applied','revision',r3)
  then raise exception 'Owner delete failed'; end if;
  result := public.f18_apply_v1(op5,'notes','n','0','put',original);
  if result is distinct from jsonb_build_object('op_id',op5,'outcome','deleted','revision',r3)
  then raise exception 'Recreation accepted'; end if;
  if public.f18_apply_v1(op1,'notes','n','0','put',original) is distinct from first_receipt
     or public.f18_apply_v1(op3,'notes','n',r1,'put',original) is distinct from stale
     or public.f18_apply_v1(op5,'notes','n','0','put',original) is distinct from result
  then raise exception 'Replay changed receipt'; end if;
  reset role;

  if not exists (select from public.f18_records where user_id=a and scope='notes' and item_id='n'
                 and revision=r3::bigint and deleted_at=changed_at and payload is null)
     or (select count(*) from public.f18_records where user_id in (a,b,c)) <> 1
     or (select head from public.f18_heads where user_id=a) is distinct from r3::bigint
     or (select count(*) from public.f18_heads where user_id in (b,c) and head=0) <> 2
     or (select count(*) from f18_private.operations where user_id=a) <> 5
     or (select count(*) from f18_private.operations where user_id=b) <> 1
     or exists (select from f18_private.operations where user_id=c)
  then raise exception 'Unexpected final state'; end if;
  raise notice 'PASS S1c mutation, replay, conflict, tombstone and account isolation';
end
$tests$;
rollback;
