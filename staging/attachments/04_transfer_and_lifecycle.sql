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

-- Current catalog for the verified subject. Deleted rows expose no download path.
create function b7_private.catalog() returns table (
  attachment_id uuid, generation_id uuid, revision text, deleted_at timestamptz,
  display_name text, kind text, size_bytes bigint, sha256 text, download_path text
) language plpgsql security definer set search_path = '' as $$
declare actor uuid := b7_private.lock_owner();
begin
  return query select f.attachment_id,f.generation_id,f.revision::text,f.deleted_at,
    g.display_name,g.kind,g.size_bytes,g.sha256,
    case when f.deleted_at is null and g.state='verified' then g.object_path end
  from b7_private.files f join b7_private.generations g
    using (owner_id,attachment_id,generation_id)
  where f.owner_id=actor;
end
$$;

-- Only the trusted broker may attest measured bytes and SHA-256 after storage readback.
-- An upload, delete or restore is replayable by (owner, file, base, generation, action).
create function b7_private.finish(
  p_file uuid, p_generation uuid, p_base bigint, p_action text,
  p_measured bigint default null, p_sha256 text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := b7_private.lock_owner();
  g b7_private.generations%rowtype;
  f b7_private.files%rowtype;
  r b7_private.receipts%rowtype;
  stamp timestamptz := clock_timestamp();
  deleted timestamptz;
begin
  select * into g from b7_private.generations
    where owner_id=actor and attachment_id=p_file and generation_id=p_generation;
  if not found or p_action is null or p_action not in ('upload','delete','restore')
     or p_base is null or p_base<0 then
    raise invalid_parameter_value using message='Invalid transition';
  end if;
  if p_action='upload' then
    if g.size_bytes is distinct from p_measured or g.sha256 is distinct from p_sha256 then
      raise check_violation using message='Failed byte verification';
    end if;
  elsif p_measured is not null or p_sha256 is not null then
    raise invalid_parameter_value using message='Unexpected measurements';
  end if;

  select * into r from b7_private.receipts
    where owner_id=actor and attachment_id=p_file and base_revision=p_base;
  if found then
    if r.action<>p_action or r.generation_id<>p_generation then
      raise invalid_parameter_value using message='Conflicting replay';
    end if;
    deleted := r.deleted_at;
  else
    select * into f from b7_private.files where owner_id=actor and attachment_id=p_file;
    if coalesce(f.revision,0)<>p_base then
      raise invalid_parameter_value using message='Stale revision';
    end if;
    if p_action='upload' then
      if g.state<>'reserved' or g.base_revision<>p_base or g.expires_at<=stamp
         or f.deleted_at is not null then
        raise invalid_parameter_value using message='Reservation unavailable';
      end if;
      update b7_private.generations set retired_at=stamp
        where owner_id=actor and generation_id=f.generation_id;
      update b7_private.generations set state='verified', verified_at=stamp
        where owner_id=actor and generation_id=p_generation;
      insert into b7_private.files(owner_id,attachment_id,generation_id,revision)
        values(actor,p_file,p_generation,p_base+1)
        on conflict (owner_id,attachment_id) do update
          set generation_id=excluded.generation_id,revision=excluded.revision;
    else
      if g.state<>'verified' or f.generation_id is distinct from p_generation
         or (p_action='delete' and f.deleted_at is not null)
         or (p_action='restore' and (f.deleted_at is null or f.deleted_at+interval '30 days'<=stamp)) then
        raise invalid_parameter_value using message='File unavailable';
      end if;
      if p_action='delete' then deleted := stamp; end if;
      update b7_private.files set deleted_at=deleted,revision=p_base+1
        where owner_id=actor and attachment_id=p_file;
    end if;
    insert into b7_private.receipts(owner_id,attachment_id,base_revision,generation_id,action,deleted_at)
      values(actor,p_file,p_base,p_generation,p_action,deleted);
  end if;
  return jsonb_build_object('attachmentId',p_file,'generationId',p_generation,
    'revision',(p_base+1)::text,'sha256',g.sha256,'sizeBytes',g.size_bytes,
    'deletedAt',floor(extract(epoch from deleted)*1000)::bigint);
end
$$;

-- Freeze a path BEFORE physical deletion. Expiry alone never refunds bytes.
create function b7_private.begin_cleanup(p_generation uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := b7_private.lock_owner();
  path text;
  stamp timestamptz := clock_timestamp();
begin
  update b7_private.generations g set state='purging'
   where owner_id=actor and generation_id=p_generation and (
     state='purging' or (state='reserved' and expires_at<=stamp)
     or (state='verified' and (retired_at+interval '30 days'<=stamp or exists (
       select from b7_private.files f where f.owner_id=actor and f.generation_id=p_generation
          and f.deleted_at+interval '30 days'<=stamp))))
    returning object_path into path;
  if not found then raise invalid_parameter_value using message='Generation still protected'; end if;
  return path;
end
$$;

-- Broker only, after writers have drained and Storage API confirms absence.
create function b7_private.confirm_removed(p_generation uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := b7_private.lock_owner();
begin
  update b7_private.generations set state='purged'
    where owner_id=actor and generation_id=p_generation and state in ('purging','purged');
  if not found then raise invalid_parameter_value using message='Cleanup not authorized'; end if;
end
$$;

revoke all on function b7_private.catalog(),
  b7_private.finish(uuid,uuid,bigint,text,bigint,text),
  b7_private.begin_cleanup(uuid), b7_private.confirm_removed(uuid) from public;
grant execute on function b7_private.catalog(),
  b7_private.finish(uuid,uuid,bigint,text,bigint,text),
  b7_private.begin_cleanup(uuid), b7_private.confirm_removed(uuid) to b7_broker;
reset role;
revoke create on schema b7_private from b7_writer;
commit;
