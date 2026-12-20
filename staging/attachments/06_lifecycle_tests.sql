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

do $life$
declare
  f uuid := gen_random_uuid();
  g uuid := gen_random_uuid();
  second_id uuid := gen_random_uuid();
  digest text := repeat('a',64);
  receipt jsonb;
begin
  perform b7_private.reserve(f,g,0,'a.txt','txt',20,digest);
  if exists(select from b7_private.catalog()) then raise exception 'Unverified file exposed'; end if;
  begin
    perform b7_private.finish(f,g,0,'upload',21,digest);
    raise exception 'Wrong length accepted';
  exception when check_violation then null; end;
  begin
    perform b7_private.finish(f,g,0,'upload',20,repeat('b',64));
    raise exception 'Wrong digest accepted';
  exception when check_violation then null; end;
  receipt := b7_private.finish(f,g,0,'upload',20,digest);
  if receipt->>'revision' is distinct from '1' or
     b7_private.finish(f,g,0,'upload',20,digest) is distinct from receipt then
    raise exception 'Upload replay changed result';
  end if;
  perform b7_private.reserve(f,second_id,1,'b.txt','txt',30,digest);
  perform b7_private.finish(f,second_id,1,'upload',30,digest);
  if not exists(select from b7_private.usage_bytes() where committed=50 and held=0) then
    raise exception 'Prior generation was refunded';
  end if;
  begin
    perform b7_private.finish(f,g,2,'delete');
    raise exception 'Stale generation deleted live file';
  exception when invalid_parameter_value then null; end;
  receipt := b7_private.finish(f,second_id,2,'delete');
  if receipt->>'deletedAt' is null or b7_private.finish(f,second_id,2,'delete') is distinct from receipt
     or not exists(select from b7_private.catalog() where revision='3' and download_path is null) then
    raise exception 'Tombstone or replay failed';
  end if;
  begin
    perform b7_private.reserve(f,gen_random_uuid(),3,'b.txt','txt',30,digest);
    raise exception 'Upload resurrected a tombstone';
  exception when invalid_parameter_value then null; end;
  begin
    perform b7_private.begin_cleanup(second_id);
    raise exception 'Premature removal';
  exception when invalid_parameter_value then null; end;
  perform b7_private.finish(f,second_id,3,'restore');
  if not exists(select from b7_private.catalog() where revision='4' and download_path is not null) then
    raise exception 'Explicit restore failed';
  end if;
  perform b7_private.finish(f,second_id,4,'delete');
  perform b7_private.reserve(gen_random_uuid(),gen_random_uuid(),0,'c.txt','txt',40,digest);
end
$life$;
reset role;
-- Simulate time on this transaction's fixtures only.
update b7_private.files set deleted_at=clock_timestamp()-interval '31 days'
  where owner_id=current_setting('b7.a')::uuid;
update b7_private.generations set expires_at=clock_timestamp()-interval '1 hour'
  where owner_id=current_setting('b7.a')::uuid and state='reserved';
select set_config('b7.expired',generation_id::text,true)
  from b7_private.generations where owner_id=current_setting('b7.a')::uuid and state='reserved';
set local role b7_broker;
do $expiry$
declare
  expired uuid := current_setting('b7.expired')::uuid;
  row_data record;
begin
  select * into strict row_data from b7_private.catalog();
  begin
    perform b7_private.finish(row_data.attachment_id,row_data.generation_id,5,'restore');
    raise exception 'Expired restore accepted';
  exception when invalid_parameter_value then null; end;
  begin
    perform b7_private.confirm_removed(expired);
    raise exception 'Unfenced removal accepted';
  exception when invalid_parameter_value then null; end;
  perform b7_private.begin_cleanup(expired);
  perform b7_private.begin_cleanup(row_data.generation_id);
  if not exists(select from b7_private.usage_bytes() where held=40 and committed=50) then
    raise exception 'Premature quota release';
  end if;
  -- Synthetic confirmation only. No objects are created in these tests.
  perform b7_private.confirm_removed(expired);
  perform b7_private.confirm_removed(row_data.generation_id);
  perform b7_private.confirm_removed(row_data.generation_id);
  if not exists(select from b7_private.usage_bytes() where held=0 and committed=20)
     or not exists(select from b7_private.catalog() where revision='5' and download_path is null) then
    raise exception 'Cleanup lost tombstone or double charged';
  end if;
  raise notice 'PASS B7 lifecycle';
end
$expiry$;
rollback;
