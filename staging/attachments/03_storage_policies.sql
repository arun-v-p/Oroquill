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

-- Requires a separately provisioned bucket via Storage API, never SQL object DML.
do $bucket$
begin
  if not exists (select from storage.buckets where id='studydesk-private-attachments'
     and public is false and file_size_limit=15000000)
     or exists (select from pg_class where oid in ('storage.objects'::regclass,'storage.buckets'::regclass)
                and not relrowsecurity) then
    raise exception 'Expected private 15000000-byte bucket and Storage RLS';
  end if;
end
$bucket$;

-- No client bypass of reservation, integrity or tombstone checks, even if another
-- permissive Storage policy exists. The trusted byte broker uses server credentials.
create policy b7_no_direct_objects on storage.objects as restrictive
  for all to public
  using (bucket_id <> 'studydesk-private-attachments')
  with check (bucket_id <> 'studydesk-private-attachments');
create policy b7_no_direct_bucket on storage.buckets as restrictive
  for all to public
  using (id <> 'studydesk-private-attachments')
  with check (id <> 'studydesk-private-attachments');
commit;
