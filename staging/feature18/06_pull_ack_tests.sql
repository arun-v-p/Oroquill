-- FEATURE 18 / S1d. Disposable staging only. All fixtures roll back.
begin;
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

do $permissions$
declare
  rpc regprocedure;
begin
  foreach rpc in array array['public.f18_pull_v1(text,integer)'::regprocedure,
                             'public.f18_ack_v1(uuid,text)'::regprocedure] loop
    if not has_function_privilege('authenticated',rpc,'EXECUTE')
       or has_function_privilege('anon',rpc,'EXECUTE')
       or has_function_privilege('service_role',rpc,'EXECUTE')
       or not exists (select from pg_proc where oid=rpc and prosecdef and proowner='f18_writer'::regrole)
    then raise exception 'Unexpected privileges for %',rpc; end if;
  end loop;
end
$permissions$;

insert into f18_private.enabled_accounts(user_id,enabled) values
  (current_setting('f18.a')::uuid,true),
  (current_setting('f18.b')::uuid,true),
  (current_setting('f18.c')::uuid,false);
-- Synthetic nonzero floor for A tests snapshot recovery without pruning anything.
insert into public.f18_heads(user_id,head,floor_rev) values
  (current_setting('f18.a')::uuid,9007199254740991,1),
  (current_setting('f18.b')::uuid,0,0),
  (current_setting('f18.c')::uuid,0,0);

do $tests$
declare
  a uuid := current_setting('f18.a')::uuid;
  b uuid := current_setting('f18.b')::uuid;
  c uuid := current_setting('f18.c')::uuid;
  actor uuid;
  device uuid := '00000000-0000-4000-8000-000000000099';
  r1 text := '9007199254740992';
  r2 text := '9007199254740993';
  r3 text := '9007199254740994';
  r4 text := '9007199254740995';
  r5 text := '9007199254740996';
  first_page jsonb;
  second_page jsonb;
  marker jsonb;
  bad text;
  page_size integer;
  ack text;
begin
  foreach actor in array array[a,b,c] loop
    perform set_config('request.jwt.claim.sub',actor::text,true);
    perform set_config('request.jwt.claims',jsonb_build_object(
      'sub',actor,'role','authenticated','is_anonymous',false)::text,true);
    set local role authenticated;
    if actor=a then
      perform public.f18_apply_v1(gen_random_uuid(),'preference','theme','0','put','{"value":"dark"}');
      perform public.f18_apply_v1(gen_random_uuid(),'preference','displayName','0','put','{"value":"A"}');
      perform public.f18_apply_v1(gen_random_uuid(),'preference','weekStartsOn','0','put','{"value":1}');
      perform public.f18_apply_v1(gen_random_uuid(),'preference','theme',r1,'delete',null);

      first_page := public.f18_pull_v1(null,2);
      second_page := public.f18_pull_v1(first_page->>'next',2);
      if first_page - 'rows' is distinct from jsonb_build_object('head',r4,'floor','1','next',r3,'more',true)
         or second_page - 'rows' is distinct from jsonb_build_object('head',r4,'floor','1','next',r4,'more',false)
         or jsonb_array_length(first_page->'rows') is distinct from 2
         or jsonb_array_length(second_page->'rows') is distinct from 1
         or first_page#>'{rows,0,revision}' is distinct from to_jsonb(r2)
         or first_page#>'{rows,1,revision}' is distinct from to_jsonb(r3)
         or first_page#>>'{rows,0,item_id}' is distinct from 'displayName'
         or first_page#>>'{rows,1,item_id}' is distinct from 'weekStartsOn'
         or first_page#>'{rows,0,payload}' is distinct from '{"value":"A"}'::jsonb
         or public.f18_pull_v1('1',2) is distinct from first_page
      then raise exception 'Page order, retry or boundary mismatch'; end if;

      marker := second_page#>'{rows,0}';
      if marker->>'changed_at' is null or marker is distinct from jsonb_build_object(
          'scope','preference','item_id','theme','revision',r4,'payload',null,
          'changed_at',marker->>'changed_at','deleted_at',marker->>'changed_at')
         or public.f18_pull_v1(r3,1) is distinct from second_page
         or public.f18_pull_v1(r4,200) is distinct from jsonb_build_object(
              'head',r4,'floor','1','next',r4,'more',false,'rows','[]'::jsonb)
      then raise exception 'Missing tombstone or incorrect final page'; end if;

      -- A write after page one moves a previously seen identity to a new revision.
      perform public.f18_apply_v1(gen_random_uuid(),'preference','displayName',r2,'put','{"value":"new"}');
      second_page := public.f18_pull_v1(first_page->>'next',2);
      if second_page - 'rows' is distinct from jsonb_build_object('head',r5,'floor','1','next',r5,'more',false)
         or jsonb_array_length(second_page->'rows') is distinct from 2
         or second_page#>'{rows,0}' is distinct from marker
         or second_page#>'{rows,1,revision}' is distinct from to_jsonb(r5)
         or second_page#>'{rows,1,payload}' is distinct from '{"value":"new"}'::jsonb
      then raise exception 'Lost change between pages'; end if;

      foreach ack in array array[r3,r5,r5,r3] loop
        if public.f18_ack_v1(device,ack) is distinct from jsonb_build_object('ack_revision',ack)
        then raise exception 'Invalid ack response'; end if;
      end loop;
      foreach bad in array array['','0','01','-1','1.5','9223372036854775808','9007199254740997'] loop
        begin
          perform public.f18_pull_v1(bad,1);
          raise exception 'Invalid pull cursor accepted';
        exception when invalid_parameter_value then null;
        end;
        begin
          perform public.f18_ack_v1(device,bad);
          raise exception 'Invalid ack cursor accepted';
        exception when invalid_parameter_value then null;
        end;
      end loop;
      foreach page_size in array array[0,201,null] loop
        begin
          perform public.f18_pull_v1(null,page_size);
          raise exception 'Invalid limit accepted';
        exception when invalid_parameter_value then null;
        end;
      end loop;

      reset role;
      if not exists (select from f18_private.devices where user_id=a and device_id=device
                     and ack_rev=r5::bigint and retired_at is null)
      then raise exception 'Ack regressed'; end if;
      update f18_private.devices set retired_at=clock_timestamp() where user_id=a and device_id=device;
      set local role authenticated;
      begin
        perform public.f18_ack_v1(device,r5);
        raise exception 'Retired device accepted';
      exception when insufficient_privilege then null;
      end;
    elsif actor=b then
      if public.f18_pull_v1(null,200) is distinct from
         '{"head":"0","floor":"0","next":"0","more":false,"rows":[]}'::jsonb
      then raise exception 'B saw foreign data'; end if;
      begin
        perform public.f18_pull_v1(r5,1);
        raise exception 'B used A head';
      exception when invalid_parameter_value then null;
      end;
      begin
        perform public.f18_ack_v1(device,r5);
        raise exception 'B acknowledged A head';
      exception when invalid_parameter_value then null;
      end;
      if public.f18_ack_v1(device,'0') is distinct from '{"ack_revision":"0"}'::jsonb
      then raise exception 'B cannot register independently'; end if;
    else
      begin
        perform public.f18_pull_v1(null,1);
        raise exception 'Disabled pull accepted';
      exception when insufficient_privilege then null;
      end;
      begin
        perform public.f18_ack_v1(device,'0');
        raise exception 'Disabled ack accepted';
      exception when insufficient_privilege then null;
      end;
    end if;
    reset role;
  end loop;

  if not exists (select from f18_private.devices where user_id=a and device_id=device
                 and ack_rev=r5::bigint and retired_at is not null)
     or not exists (select from f18_private.devices where user_id=b and device_id=device
                    and ack_rev=0 and retired_at is null)
     or exists (select from f18_private.devices where user_id=c)
  then raise exception 'Account isolation failed'; end if;
  raise notice 'PASS S1d pagination, tombstones, acknowledgments and isolation';
end
$tests$;
rollback;
