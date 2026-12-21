-- FEATURE 18 / S1d. Disposable staging only. Install once after 01 through 04.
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

grant create on schema public, f18_private to f18_writer;
set local role f18_writer;

-- NULL is reserved for the initial pull. Both RPCs check their own nullability.
create function f18_private.cursor_v1(raw_cursor text) returns bigint
language plpgsql immutable strict security invoker set search_path = ''
as $cursor$
begin
  if raw_cursor !~ '^(0|[1-9][0-9]{0,18})$' then
    raise invalid_parameter_value using message = 'Invalid decimal cursor';
  end if;
  if raw_cursor::numeric > 9223372036854775807 then
    raise invalid_parameter_value using message = 'Cursor exceeds BIGINT';
  end if;
  return raw_cursor::bigint;
end
$cursor$;
revoke all on function f18_private.cursor_v1(text) from public, anon, authenticated, service_role;

-- STABLE uses the calling statement's snapshot for the gate, head and records.
create function public.f18_pull_v1(p_after text, p_limit integer) returns jsonb
language plpgsql stable security definer set search_path = '' set timezone = 'UTC'
as $pull$
declare
  actor uuid := f18_private.current_uid();
  after_rev bigint;
  snapshot boolean := p_after is null or left(p_after,9)='snapshot:';
  top_rev bigint;
  floor_rev_seen bigint;
  page_rows jsonb;
  last_rev bigint;
  has_more boolean;
begin
  if actor is null or f18_private.allowed() is not true then
    raise insufficient_privilege using message = 'Record sync unavailable';
  end if;
  if p_limit is null or p_limit not between 1 and 200 then
    raise invalid_parameter_value using message = 'Limit must be 1 through 200';
  end if;
  -- NULL starts a snapshot. A continuation below the retention floor still
  -- reads current versions, with no acknowledgement until reaching the floor.
  after_rev := case when p_after is null then 0 when snapshot then
    f18_private.cursor_v1(substr(p_after,10)) else f18_private.cursor_v1(p_after) end;
  select h.head,h.floor_rev into top_rev,floor_rev_seen
    from public.f18_heads h where h.user_id=actor;
  if not found then
    raise insufficient_privilege using message = 'Record sync unavailable';
  end if;
  if (not snapshot and after_rev < floor_rev_seen) or after_rev > top_rev then
    raise invalid_parameter_value using message = 'Cursor outside retained range, restart with NULL';
  end if;

  -- Current versions only. Preserve gaps and never advance past the last delivered row.
  with candidates as (
    select r.scope,r.item_id,r.revision,r.changed_at,r.deleted_at,r.payload
    from public.f18_records r
    where r.user_id=actor and r.revision > coalesce(after_rev,0) and r.revision <= top_rev
    order by r.revision limit (p_limit + 1)
  ), numbered as (
    select c.*,row_number() over (order by c.revision) as pos from candidates c
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'scope',scope,'item_id',item_id,'revision',revision::text,
           'changed_at',changed_at,'deleted_at',deleted_at,'payload',payload
         ) order by revision) filter (where pos <= p_limit),'[]'::jsonb),
         coalesce(max(revision) filter (where pos <= p_limit),top_rev),
         count(*) > p_limit
    into page_rows,last_rev,has_more from numbered;

  return jsonb_build_object('head',top_rev::text,'floor',floor_rev_seen::text,
                            'next',last_rev::text,'more',has_more,'rows',page_rows);
end
$pull$;

create function public.f18_ack_v1(p_device_id uuid, p_cursor text) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $ack$
declare
  actor uuid := f18_private.current_uid();
  requested bigint;
  top_rev bigint;
  floor_rev_seen bigint;
  previous_rev bigint;
  retired timestamptz;
begin
  if actor is null or f18_private.allowed() is not true then
    raise insufficient_privilege using message = 'Record sync unavailable';
  end if;
  if p_device_id is null or p_cursor is null then
    raise invalid_parameter_value using message = 'Device and cursor required';
  end if;
  requested := f18_private.cursor_v1(p_cursor);

  -- Same account lock order as apply. Serializes simultaneous first registrations.
  select h.head,h.floor_rev into top_rev,floor_rev_seen
    from public.f18_heads h where h.user_id=actor for update;
  if not found then
    raise insufficient_privilege using message = 'Record sync unavailable';
  end if;
  if requested < floor_rev_seen or requested > top_rev then
    raise invalid_parameter_value using message = 'Acknowledgment outside retained range';
  end if;

  select d.ack_rev,d.retired_at into previous_rev,retired from f18_private.devices d
    where d.user_id=actor and d.device_id=p_device_id for update;
  if not found then
    insert into f18_private.devices(user_id,device_id,ack_rev)
      values(actor,p_device_id,requested);
  elsif retired is not null then
    raise insufficient_privilege using message = 'Device retired';
  elsif requested >= previous_rev then
    update f18_private.devices d set ack_rev=requested,seen_at=clock_timestamp()
      where d.user_id=actor and d.device_id=p_device_id and d.retired_at is null;
    if not found then raise serialization_failure using message = 'Device changed'; end if;
  end if;

  -- An older prefix is already covered. Echo that prefix per S1a, without a write.
  return jsonb_build_object('ack_revision',requested::text);
end
$ack$;

revoke all on function public.f18_pull_v1(text,integer), public.f18_ack_v1(uuid,text)
  from public, anon, authenticated, service_role;
grant execute on function public.f18_pull_v1(text,integer), public.f18_ack_v1(uuid,text)
  to authenticated;
reset role;
revoke create on schema public, f18_private from f18_writer;

do $audit$
begin
  if exists (select from pg_publication_tables where schemaname='f18_private'
             or (schemaname='public' and tablename in ('f18_records','f18_heads'))) then
    raise exception 'Unexpected Feature 18 publication before Realtime review';
  end if;
end
$audit$;
commit;

-- OPTIONAL, SEPARATE staging review after 06. Leave disabled during installation.
-- Only the head is a wake-up signal. Never publish records, private tables or whole schemas.
-- alter publication supabase_realtime add table only public.f18_heads;
-- Undo before teardown if enabled:
-- alter publication supabase_realtime drop table only public.f18_heads;
