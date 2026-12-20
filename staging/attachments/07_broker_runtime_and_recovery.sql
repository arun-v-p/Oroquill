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

-- PostgreSQL 16+. Provision authentication separately after review.
create role b7_runtime login noinherit nosuperuser nobypassrls nocreatedb nocreaterole noreplication;
grant b7_broker to b7_runtime with inherit false, set true;

alter table b7_private.generations
  add column writer_token uuid,
  add column writer_until timestamptz,
  add column write_pending boolean not null default false,
  add constraint b7_claim_pair check ((writer_token is null) = (writer_until is null)),
  add constraint b7_write_fenced check (not write_pending or
    (writer_token is not null and state='reserved'));

grant create on schema b7_private to b7_writer;
set local role b7_writer;
revoke execute on function b7_private.finish(uuid,uuid,bigint,text,bigint,text),
  b7_private.begin_cleanup(uuid) from b7_broker;

-- Recovery exposes immutable metadata and the original upload receipt only.
create function b7_private.transfer_status(p_file uuid,p_generation uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor uuid := b7_private.lock_owner();
  g b7_private.generations%rowtype;
  receipt jsonb;
begin
  select * into g from b7_private.generations
    where owner_id=actor and attachment_id=p_file and generation_id=p_generation;
  if not found then return null; end if;
  if exists (select from b7_private.receipts where owner_id=actor and attachment_id=p_file
      and generation_id=p_generation and base_revision=g.base_revision and action='upload') then
    receipt := jsonb_build_object('attachmentId',p_file,'generationId',p_generation,
      'revision',(g.base_revision+1)::text,'sha256',g.sha256,'sizeBytes',g.size_bytes,
      'deletedAt',null);
  end if;
  return jsonb_build_object('attachmentId',p_file,'generationId',p_generation,
    'displayName',g.display_name,'kind',g.kind,'sizeBytes',g.size_bytes,'sha256',g.sha256,
    'baseRevision',g.base_revision::text,'expiresAt',g.expires_at,'receipt',receipt,
    'state',case when g.state='reserved' and g.expires_at<=clock_timestamp()
      then 'expired' else g.state end);
end
$$;

create function b7_private.claim_writer(p_generation uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare actor uuid := b7_private.lock_owner();
  token uuid := gen_random_uuid();
  stamp timestamptz := clock_timestamp();
begin
  update b7_private.generations set writer_token=token,writer_until=stamp+interval '60 seconds'
    where owner_id=actor and generation_id=p_generation and state='reserved'
      and expires_at>stamp and not write_pending and (writer_until is null or writer_until<=stamp);
  if not found then
    if exists (select from b7_private.generations where owner_id=actor and generation_id=p_generation
        and state='reserved' and expires_at>stamp) then
      raise lock_not_available using message='Generation busy';
    end if;
    raise sqlstate 'B7001' using message='Reservation unavailable';
  end if;
  return token;
end
$$;

create function b7_private.renew_writer(p_generation uuid,p_token uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := b7_private.lock_owner();
  stamp timestamptz := clock_timestamp();
begin
  update b7_private.generations set writer_until=stamp+interval '60 seconds'
    where owner_id=actor and generation_id=p_generation and state='reserved'
      and expires_at>stamp and writer_token=p_token and writer_until>stamp;
  if not found then raise lock_not_available using message='Stale writer'; end if;
end
$$;

-- Commit before issuing a Storage POST. Expiry cannot drain an in-flight request.
create function b7_private.start_write(p_generation uuid,p_token uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := b7_private.lock_owner();
  stamp timestamptz := clock_timestamp();
begin
  update b7_private.generations set write_pending=true
    where owner_id=actor and generation_id=p_generation and state='reserved'
      and expires_at>stamp and writer_token=p_token and writer_until>stamp and not write_pending;
  if not found then raise lock_not_available using message='Write denied'; end if;
end
$$;

-- A delayed acknowledgement can settle its own write but never renew a stale lease.
create function b7_private.settle_write(p_generation uuid,p_token uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare actor uuid := b7_private.lock_owner();
begin
  update b7_private.generations set write_pending=false
    where owner_id=actor and generation_id=p_generation and state='reserved'
      and writer_token=p_token and write_pending;
  if not found then raise lock_not_available using message='Unknown write'; end if;
end
$$;

create function b7_private.finish_upload(p_file uuid,p_generation uuid,p_base bigint,
  p_size bigint,p_digest text,p_token uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor uuid := b7_private.lock_owner();
begin
  update b7_private.generations set writer_token=null,writer_until=null
    where owner_id=actor and generation_id=p_generation and attachment_id=p_file
      and state='reserved' and not write_pending and writer_token=p_token
      and writer_until>clock_timestamp();
  if not found then raise lock_not_available using message='Cannot finalize'; end if;
  -- The original transition also checks expiry, revision, measured size and hash.
  return b7_private.finish(p_file,p_generation,p_base,'upload',p_size,p_digest);
end
$$;

create function b7_private.change_file(p_file uuid,p_generation uuid,p_base bigint,p_action text)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if p_action is null or p_action not in ('delete','restore') then
    raise invalid_parameter_value using message='Invalid file action';
  end if;
  return b7_private.finish(p_file,p_generation,p_base,p_action);
end
$$;

create function b7_private.freeze_cleanup(p_file uuid,p_generation uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare actor uuid := b7_private.lock_owner();
begin
  update b7_private.generations set writer_token=null,writer_until=null
    where owner_id=actor and generation_id=p_generation and attachment_id=p_file
      and not write_pending and (writer_until is null or writer_until<=clock_timestamp());
  if not found then raise lock_not_available using message='Cleanup blocked'; end if;
  return b7_private.begin_cleanup(p_generation);
end
$$;

revoke all on function b7_private.transfer_status(uuid,uuid),
  b7_private.claim_writer(uuid), b7_private.renew_writer(uuid,uuid),
  b7_private.start_write(uuid,uuid), b7_private.settle_write(uuid,uuid),
  b7_private.finish_upload(uuid,uuid,bigint,bigint,text,uuid),
  b7_private.change_file(uuid,uuid,bigint,text), b7_private.freeze_cleanup(uuid,uuid) from public, anon, authenticated, service_role, b7_runtime;
grant execute on function b7_private.transfer_status(uuid,uuid),
  b7_private.claim_writer(uuid), b7_private.renew_writer(uuid,uuid),
  b7_private.start_write(uuid,uuid), b7_private.settle_write(uuid,uuid),
  b7_private.finish_upload(uuid,uuid,bigint,bigint,text,uuid),
  b7_private.change_file(uuid,uuid,bigint,text), b7_private.freeze_cleanup(uuid,uuid) to b7_broker;
reset role;
revoke create on schema b7_private from b7_writer;
commit;
