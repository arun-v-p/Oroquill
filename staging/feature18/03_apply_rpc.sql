-- FEATURE 18 / S1c. Disposable staging only. Run after 01 and 02, never production.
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

-- Closed object shapes. A trailing ? means optional, [] checks every element.
-- Only the fixed schemas below can recurse. No caller-supplied expressions.
create or replace function f18_private.matches_v1(doc jsonb, kind text) returns boolean
language plpgsql security invoker set search_path = ''
as $shape$
declare
  spec jsonb;
  field text;
  rule text;
  val text := doc #>> '{}';
  n numeric;
  parts text[];
  labels text[];
begin
  if doc is null then return false; end if;
  if right(kind,2) = '[]' then
    if jsonb_typeof(doc) <> 'array' then return false; end if;
    return not exists (
      select from jsonb_array_elements(doc) as e(v)
      where f18_private.matches_v1(e.v,left(kind,-2)) is not true
    );
  end if;
  if kind in ('natural','seconds','minutes','duration','weekday','weekStart') then
    if jsonb_typeof(doc) <> 'number' then return false; end if;
    n := val::numeric;
    return n = trunc(n) and n between 0 and 9007199254740991 and
      case kind when 'seconds' then n > 0 when 'minutes' then n <= 525600
        when 'duration' then n between 5 and 480 when 'weekday' then n <= 6
        when 'weekStart' then n <= 1 else true end;
  end if;
  if kind = 'bool' then return jsonb_typeof(doc) = 'boolean'; end if;
  if kind = 'nullableId' and doc = 'null'::jsonb then return true; end if;
  if jsonb_typeof(doc) = 'string' then
    case kind
      when 'string' then return true;
      when 'id','nullableId' then return length(val) <= 200 and length(btrim(val,U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')) > 0;
      when 'time','dueTime' then
        return (kind='dueTime' and val='') or val ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$';
      when 'date','instant','local' then
        if left(val,4)='0000' or left(val,10) !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then return false; end if;
        perform left(val,10)::date;
        return case kind
          when 'date' then length(val)=10
          when 'local' then substr(val,11) ~ '^T([01][0-9]|2[0-3]):[0-5][0-9]$'
          else substr(val,11) ~ '^T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]([.][0-9]+)?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$'
        end;
      when 'priority' then return val in ('low','medium','high');
      when 'category' then return val in ('personal','academic','work','health');
      when 'status' then return val in ('active','completed','archived');
      when 'fileKind' then return val in ('pdf','md','txt','docx');
      when 'theme' then return val in ('light','dark','system');
      when 'url' then
        if val collate "C" ~ '[^!-~]|\\' then return false; end if;
        parts := regexp_match(val collate "C",'^https?://([a-z0-9-]+(?:[.][a-z0-9-]+)*)(?::([0-9]{1,5}))?(?:[/?#].*)?$','i');
        if parts is null or parts[2]::integer > 65535 then return false; end if;
        labels := string_to_array(lower(parts[1] collate "C"),'.');
        if parts[1] ~ '^[0-9.]+$' then
          return cardinality(labels)=4 and not exists (
            select from unnest(labels) l where case when l ~ '^(0|[1-9][0-9]{0,2})$' then l::integer>255 else true end);
        end if;
        return labels[cardinality(labels)] !~ '^([0-9]+|0x[0-9a-f]*)$' and not exists (
          select from unnest(labels) l where l like 'xn--%' or l collate "C" !~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$');
      else return false;
    end case;
  end if;
  if jsonb_typeof(doc) <> 'object' then return false; end if;

  spec := (case kind
    when 'tasks' then '{"id":"id","title":"string","completed":"bool","createdAt":"instant",
      "estimatedMinutes":"minutes","subtasks":"subtask[]","dueDate":"date?",
      "completedAt":"instant?","actualFocusMinutes":"minutes?"}'
    when 'subtask' then '{"id":"id","title":"string","completed":"bool?"}'
    when 'deadlines' then '{"id":"id","title":"string","subject":"string","description":"string",
      "dueDate":"date","dueTime":"dueTime","priority":"priority","completed":"bool","createdAt":"instant"}'
    when 'timetable' then '{"day":"weekday","startTime":"time","endTime":"time",
      "subject":"string","room":"string","note":"string","id":"id"}'
    when 'course' then '{"day":"weekday","startTime":"time","endTime":"time",
      "subject":"string","room":"string","note":"string"}'
    when 'notes' then '{"id":"id","title":"string","content":"string","tags":"string[]","pinned":"bool"}'
    when 'planner' then '{"id":"id","date":"date","title":"string","description":"string","category":"category"}'
    when 'revision_plans' then '{"id":"id","title":"string","examAt":"local","subjectIds":"id[]",
      "materialIds":"id[]","targetSessionMinutes":"duration","status":"status","sessions":"session[]"}'
    when 'session' then '{"id":"id","subjectId":"id","materialIds":"id[]","scheduledDate":"date",
      "scheduledTime":"time","durationMinutes":"duration","completed":"bool","completedAt":"instant?"}'
    when 'calendar_events' then '{"id":"id","title":"string","description":"string","location":"string",
      "startDate":"date","endDate":"date","allDay":"bool","uid":"string?","startTime":"time?",
      "endTime":"time?","category":"string?"}'
    when 'semester_templates' then '{"id":"id","name":"string","timetable":"course[]"}'
    when 'study_resources' then '{"id":"id","title":"string","url":"url","description":"string",
      "subject":"string","category":"string","tags":"string[]"}'
    when 'exam_timetable' then '{"id":"id","subject":"string","date":"date","startTime":"time",
      "endTime":"time","room":"string","note":"string","validFrom":"date","validUntil":"date",
      "semester":"string?","courseCode":"string?","completed":"bool?"}'
    when 'exam_notes' then '{"id":"id","examId":"nullableId","text":"string"}'
    when 'material_subjects' then '{"id":"id","name":"string"}'
    when 'material_folders' then '{"id":"id","subjectId":"id","parentFolderId":"nullableId","name":"string"}'
    when 'material_files' then '{"id":"id","subjectId":"id","folderId":"nullableId","name":"string",
      "kind":"fileKind","mimeType":"string","sizeBytes":"natural","lastModified":"natural"}'
    when 'calendar_breaks' then '{"id":"id","title":"string","startDate":"date","endDate":"date"}'
    when 'focus_sessions' then '{"completedAt":"instant","localDay":"date","focusSeconds":"seconds"}'
    else null end)::jsonb;
  if spec is null then return false; end if;
  if kind in ('notes','revision_plans','session','calendar_events','semester_templates',
              'study_resources','exam_notes','material_subjects','material_folders','material_files') then
    spec := spec || '{"createdAt":"instant","updatedAt":"instant"}'::jsonb;
  end if;
  if exists (select from jsonb_object_keys(doc) as k(name) where not (spec ? k.name)) then
    return false;
  end if;
  for field, rule in select key,value from jsonb_each_text(spec) loop
    if right(rule,1)='?' and not (doc ? field) then continue; end if;
    if f18_private.matches_v1(doc -> field,rtrim(rule,'?')) is not true then return false; end if;
  end loop;
  return case kind
    when 'calendar_events' then (doc->>'startDate') <= (doc->>'endDate') and
      case when (doc->>'allDay')::boolean then not (doc ?| array['startTime','endTime'])
           else doc ? 'startTime' end
    when 'calendar_breaks' then (doc->>'startDate') <= (doc->>'endDate')
    when 'exam_timetable' then (doc->>'validFrom') <= (doc->>'validUntil')
    when 'material_folders' then (doc->>'parentFolderId') is distinct from (doc->>'id')
    when 'semester_templates' then doc->>'name' ~ '[^[:space:]]'
    else true end;
exception when datetime_field_overflow or invalid_datetime_format then
  return false;
end
$shape$;
revoke all on function f18_private.matches_v1(jsonb,text) from public, anon, authenticated, service_role;

create or replace function public.f18_apply_v1(
  p_op_id uuid, p_scope text, p_item_id text, p_base_revision text, p_action text, p_payload jsonb
) returns jsonb
language plpgsql volatile security definer set search_path = ''
as $apply$
declare
  actor uuid := f18_private.current_uid();
  base_rev bigint;
  observed bigint;
  removed timestamptz;
  stamped timestamptz;
  fingerprint bytea;
  receipt f18_private.operations%rowtype;
  pref_type text;
begin
  if actor is null or f18_private.allowed() is not true then
    raise insufficient_privilege using message = 'Record sync unavailable';
  end if;

  -- S1b provisions one head per enabled account. Serialize even first inserts and retries.
  if p_scope='focus_sessions' then p_item_id := lower(p_item_id); end if;
  perform h.head from public.f18_heads h where h.user_id = actor for update;
  if not found then
    raise insufficient_privilege using message = 'Record sync unavailable';
  end if;

  if p_op_id is null or p_scope is null or p_scope not in (
    'tasks','deadlines','timetable','notes','planner','revision_plans',
    'calendar_events','semester_templates','study_resources','exam_timetable',
    'exam_notes','material_subjects','material_folders','material_files',
    'preference','calendar_breaks','focus_sessions')
    or f18_private.matches_v1(to_jsonb(p_item_id),'id') is not true
    or p_action is null or p_action not in ('put','delete')
    or p_base_revision is null or p_base_revision !~ '^(0|[1-9][0-9]{0,18})$'
  then
    raise invalid_parameter_value using message = 'Invalid mutation envelope';
  end if;
  if p_base_revision::numeric > 9223372036854775807 then
    raise invalid_parameter_value using message = 'Revision exceeds BIGINT';
  end if;
  base_rev := p_base_revision::bigint;

  if p_scope='preference' then
    pref_type := case p_item_id
      when 'displayName' then 'string' when 'theme' then 'theme'
      when 'weekStartsOn' then 'weekStart' when 'secondFourthSaturdayOff' then 'bool' end;
    if pref_type is null then
      raise invalid_parameter_value using message = 'Invalid preference';
    end if;
  elsif p_scope='focus_sessions' and (
    p_item_id !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    or (p_action='put' and base_rev<>0)
  ) then
    raise invalid_parameter_value using message = 'Invalid focus session identity or base';
  end if;

  if p_action='delete' then
    if p_payload is not null then
      raise invalid_parameter_value using message = 'Delete requires SQL NULL';
    end if;
  elsif jsonb_typeof(p_payload) is distinct from 'object' then
    raise invalid_parameter_value using message = 'Put requires an object';
  elsif p_scope='preference' then
    if p_payload - 'value' <> '{}'::jsonb
       or f18_private.matches_v1(p_payload->'value',pref_type) is not true then
      raise invalid_parameter_value using message = 'Invalid preference value';
    end if;
  elsif (p_scope <> 'focus_sessions' and (p_payload->>'id') is distinct from p_item_id)
     or f18_private.matches_v1(p_payload,p_scope) is not true then
    raise invalid_parameter_value using message = 'Invalid record payload';
  end if;

  fingerprint := sha256(convert_to(jsonb_build_array(
    'f18_apply_v1',p_scope,p_item_id,base_rev::text,p_action,p_payload
  )::text,'UTF8'));
  select o.* into receipt from f18_private.operations o
    where o.user_id=actor and o.op_id=p_op_id;
  if found then
    if receipt.request_hash <> fingerprint then
      raise invalid_parameter_value using message = 'Operation ID reused with a different request';
    end if;
  else
    select r.revision,r.deleted_at into observed,removed from public.f18_records r
      where r.user_id=actor and r.scope=p_scope and r.item_id=p_item_id;
    receipt.result_revision := coalesce(observed,0);
    if removed is not null then
      receipt.outcome := 'deleted';
    elsif base_rev <> receipt.result_revision or (observed is null and p_action='delete') then
      receipt.outcome := 'conflict';
    else
      receipt.outcome := 'applied';
      update public.f18_heads h set head=h.head+1 where h.user_id=actor
        returning h.head into strict receipt.result_revision;
      stamped := clock_timestamp();
      if observed is null then
        insert into public.f18_records(user_id,scope,item_id,revision,payload,changed_at)
          values(actor,p_scope,p_item_id,receipt.result_revision,p_payload,stamped);
      else
        update public.f18_records r set revision=receipt.result_revision, payload=p_payload,
          changed_at=stamped, deleted_at=case when p_action='delete' then stamped end
          where r.user_id=actor and r.scope=p_scope and r.item_id=p_item_id
            and r.revision=observed and r.deleted_at is null;
        if not found then raise serialization_failure using message = 'Record changed'; end if;
      end if;
    end if;
    insert into f18_private.operations(user_id,op_id,request_hash,outcome,result_revision)
      values(actor,p_op_id,fingerprint,receipt.outcome,receipt.result_revision);
  end if;

  return jsonb_build_object('op_id',p_op_id,'outcome',receipt.outcome,
                            'revision',receipt.result_revision::text);
end
$apply$;

revoke all on function public.f18_apply_v1(uuid,text,text,text,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.f18_apply_v1(uuid,text,text,text,text,jsonb) to authenticated;
reset role;
revoke create on schema public, f18_private from f18_writer;
commit;
