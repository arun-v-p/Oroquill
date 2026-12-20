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

grant create on schema b7_private to b7_writer;
set local role b7_writer;

-- Serialize every mutation per principal, including releases and finalization.
-- Updating a fence also forces stale snapshot transactions to abort rather than overspend.
create function b7_private.lock_owner() returns uuid
language plpgsql security invoker set search_path = '' as $$
declare actor uuid := b7_private.subject();
begin
  update b7_private.accounts set fence = fence + 1 where owner_id = actor and enabled;
  if not found then raise insufficient_privilege using message = 'Attachment access denied'; end if;
  return actor;
end
$$;
revoke all on function b7_private.lock_owner() from public;

create function b7_private.usage_bytes() returns table (committed bigint, held bigint)
language plpgsql security definer set search_path = '' as $$
declare actor uuid := b7_private.lock_owner();
begin
  return query select
    coalesce(sum(size_bytes) filter (where verified_at is not null),0)::bigint,
    coalesce(sum(size_bytes) filter (where verified_at is null),0)::bigint
    from b7_private.generations where owner_id=actor and state <> 'purged';
end
$$;

create function b7_private.reserve(
  p_file uuid, p_generation uuid, p_base bigint, p_name text, p_kind text,
  p_bytes bigint, p_digest text
) returns text language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := b7_private.lock_owner();
  prior b7_private.generations%rowtype;
  result text;
begin
  if p_bytes is null or p_bytes not between 0 and 15000000 or p_base is null
     or p_base < 0 or p_file is null or p_generation is null or p_file=p_generation then
    raise invalid_parameter_value using message='Invalid attachment request';
  end if;
  select * into prior from b7_private.generations
    where owner_id=actor and generation_id=p_generation;
  if found then
    if prior.state='reserved' and prior.expires_at > clock_timestamp()
       and (prior.attachment_id,prior.base_revision,prior.display_name,prior.kind,prior.size_bytes,prior.sha256)
         is not distinct from (p_file,p_base,p_name,p_kind,p_bytes,p_digest) then
      return prior.object_path;
    end if;
    raise invalid_parameter_value using message='Generation already used';
  end if;
  if exists (select from b7_private.files where owner_id=actor and attachment_id=p_file
              and (deleted_at is not null or revision<>p_base))
     or (p_base<>0 and not exists (select from b7_private.files
                                  where owner_id=actor and attachment_id=p_file)) then
    raise invalid_parameter_value using message='Stale or deleted attachment';
  end if;
  if (select coalesce(sum(size_bytes),0) from b7_private.generations
        where owner_id=actor and state<>'purged') + p_bytes > 100000000 then
    raise check_violation using message='Attachment quota exceeded';
  end if;
  insert into b7_private.generations
    (owner_id,attachment_id,generation_id,base_revision,display_name,kind,size_bytes,sha256,state,expires_at)
    values (actor,p_file,p_generation,p_base,p_name,p_kind,p_bytes,p_digest,
            'reserved',clock_timestamp()+interval '1 hour')
    returning object_path into result;
  return result;
end
$$;

revoke all on function b7_private.reserve(uuid,uuid,bigint,text,text,bigint,text),
  b7_private.usage_bytes() from public;
grant execute on function b7_private.reserve(uuid,uuid,bigint,text,text,bigint,text),
  b7_private.usage_bytes() to b7_broker;
reset role;
revoke create on schema b7_private from b7_writer;
commit;
