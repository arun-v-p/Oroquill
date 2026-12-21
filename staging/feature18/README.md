# Feature 18 S1b–S1d · disposable Supabase staging only

**Manual review package. Never apply to production or a shared database.** S1b creates an empty allowlist. S1c installs apply and S1d installs pull and ack. All three verification scripts roll back their fixtures. Application sync stays dormant.

## Before running

1. Use a brand-new, disposable Supabase project with a separate project reference, database and Auth user pool. Record its approved reference independently. Keep `VITE_ENABLE_RECORD_SYNC=false`. Do not use application environment files, API keys, the production project or a transaction pooler.
2. Use three distinct synthetic, non-anonymous staging Auth users A, B and C. Copy only their UUIDs. No production records. The test transaction enables A and B and explicitly disables C. No membership survives the test.
3. Check that only intended API schemas are exposed, that `f18_private` is excluded and that no pre-existing views, functions, triggers, event hooks, default grants or broad publications could expose new objects. Stop on unexpected grants. The package assumes Supabase roles, auth.uid(), auth.jwt(), postgres with CREATEROLE and BYPASSRLS, and no public-schema CREATE for anon or authenticated. Use a clean project if prerequisites fail. Do not relax the guards.
4. In PowerShell from the repository root, use a trusted PostgreSQL client and the staging CA certificate obtained through the project dashboard. Replace the placeholders below locally. Use an interactive password prompt. Do not paste credentials into commands or logs.

```powershell
$stageRef = '<approved-staging-project-ref>'
$stageCa = 'C:/certs/staging-ca.crt'
$stageDb = "host=db.$stageRef.supabase.co port=5432 dbname=postgres user=postgres sslmode=verify-full sslrootcert='$stageCa'"
psql -X -W -v ON_ERROR_STOP=1 -d $stageDb
```

## Manual application and verification

In that same direct psql session, run the following first.

```sql
\conninfo
select current_database(), session_user, current_user;
```

Compare the exact host against the independently approved staging reference and verify TLS, database and postgres identity. The session marker below is a human confirmation, not automatic project detection. Stop on any mismatch. Apply once, then run the isolated tests with actual staging UUIDs replacing the placeholders.

```sql
set f18.target = 'disposable-staging';
\i staging/feature18/01_schema_and_rls.sql
set f18.a = '<A UUID>';
set f18.b = '<B UUID>';
set f18.c = '<C UUID>';
\i staging/feature18/02_negative_isolation_tests.sql
select count(*) as memberships_after_rollback from f18_private.enabled_accounts;
select to_regprocedure('public.f18_s1b_probe()') is null as probe_removed;
```

Require COMMIT for 01, PASS notices for a, b, c, anonymous_auth, anon and writer, then ROLLBACK for 02, zero memberships and probe_removed true. Run 02 before 03 because 02 requires the absence of public Feature 18 functions. On any failure issue `ROLLBACK;` or disconnect. Earlier committed installations remain in place.

### S1c mutation verification

Continue in the same verified session with the same three UUIDs. Install 03 once. Repeat 04 only with clean fixture accounts.

```sql
\i staging/feature18/03_apply_rpc.sql
\i staging/feature18/04_apply_rpc_tests.sql
select count(*) as memberships_after_rollback from f18_private.enabled_accounts;
```

Require COMMIT for 03, a PASS S1c notice followed by ROLLBACK for 04 and zero memberships. The probes expect A to advance three times above the JavaScript safe integer limit, retain one compact tombstone and store five receipts. B gets an absent-record conflict for the same item and operation UUID. C and anon cannot apply. Neither retries nor invalid inputs advance any head.

The installer temporarily grants schema creation to S1b's restricted writer. Only authenticated callers can invoke the RPC through the API. An enabled membership and a pre-provisioned head are both required. Send canonical lowercase operation UUIDs and reuse the identical request on retry. A changed request under the same UUID raises 22023.

S1a receipts contain only `op_id`, `outcome` and decimal-string `revision`. An applied receipt identifies the new revision. A conflict at "0" means absent, a positive conflict identifies a live record, and `deleted` identifies a terminal tombstone. These describe state at the original attempt. Retrieve the current payload via the planned pull RPC before resolving with a fresh operation ID. Client timestamps never choose the winner.

### S1d pagination and device verification

After 04 rolls back, continue in the same verified session with the same UUIDs. Install 05 once. Repeat 06 only with clean fixture accounts.

```sql
\i staging/feature18/05_pull_and_ack_rpc.sql
\i staging/feature18/06_pull_ack_tests.sql
select count(*) as memberships_after_rollback from f18_private.enabled_accounts;
```

Require COMMIT for 05, a PASS S1d notice followed by ROLLBACK for 06 and zero memberships. The first two pages contain two live preferences then one tombstone. A later edit appears after that tombstone on a repeated pull. A's cursor stays at 9007199254740996 after a backward ack. Retirement blocks further acks. B registers the same device UUID independently at zero. C cannot pull or ack.

- Use SQL NULL for the initial snapshot and limits of 1–200. Each page reads one statement snapshot. S1a maps wire `next`, `more` and `rows` to `next_cursor`, `has_more` and `records`. Revisions are decimal strings. Reject out-of-range numeric cursors with 22023. Restart below-floor clients with NULL. Only 06 gives A a synthetic nonzero floor.
- Persist each page and its cursor atomically before acknowledging it. Merge by identity and revision because a record edited between pages can reappear at a higher revision. Retain tombstones. Never advance from a push receipt or notification.
- S1d ignores in-range backward acks instead of raising S0's regression error. The S1a response echoes the requested prefix in `ack_revision`. A smaller prefix is already covered and leaves the stored cursor and last-seen time unchanged.

### Optional head-only Realtime review

05 leaves publication changes commented out. After 06, independently verify the staging connection again and inspect publication membership.

```sql
select pubname, schemaname, tablename from pg_publication_tables
where schemaname='f18_private' or (schemaname='public' and tablename like 'f18%');
```

Require zero rows before enabling. Verify the dedicated staging publication exists and the installer owns it and has table ownership privileges. If approved, run only the commented ADD TABLE statement at the end of 05 in the verified session. Repeat the query and require exactly `supabase_realtime / public / f18_heads`. Stop on any unexpected entry. Never publish record or private tables. Treat head UPDATE events only as prompts to pull. Pull on reconnect even if no event arrives.

## What this verifies

- Five FORCE RLS tables. Only eligible authenticated owners can read heads and records. The private allowlist helper requires an authenticated JWT with explicit boolean is_anonymous=false. Missing claims fail closed. API roles cannot directly modify data or physically delete records.
- The NOLOGIN writer has scoped access. S1c locks the head, checks payload shapes and base revisions, and writes the allocation, record and receipt in one transaction. S1d checks cursor bounds and rejects retired devices. Keep floor_rev zero outside the rollback probe.
- The SQL harness simulates verified claims using transaction-local role changes. Its uncommitted SECURITY DEFINER probe runs as the writer and deliberately omits an owner filter. Positive controls require exactly one owner row. Foreign writes must fail even under the writer. No test helper is committed.
- This cannot verify JWT signature handling, actual API requests, future RPC bodies or Realtime delivery. S1b checks the absence of public f18_* functions. Before rollout repeat the S0 matrix with real independent staging JWTs against apply/pull/ack in S1c/S1d, including foreign IDs, disabled and anonymous users. Require positive own-account delivery and zero foreign delivery with filtered and unfiltered head subscriptions. Keep payload and private tables unpublished.

## Teardown after a committed installation

**Destructive, isolated staging only.** Verify the same direct connection again with `\conninfo`. If Realtime was enabled, first run the commented DROP TABLE publication statement at the end of 05 and verify zero publication entries. Reconfirm the marker in a fresh session. This drops all five S1b tables and their contents. Auth users are retained. No CASCADE or broad privilege resets. Unexpected dependencies must abort teardown.

```sql
set f18.target = 'disposable-staging';
begin;
do $guard$
begin
  if current_setting('f18.target', true) is distinct from 'disposable-staging'
     or current_user <> 'postgres' or session_user <> current_user then
    raise exception 'Requires explicit staging confirmation and a direct postgres session';
  end if;
end
$guard$;
set local role f18_writer;
drop function if exists public.f18_ack_v1(uuid,text);
drop function if exists public.f18_pull_v1(text,integer);
drop function if exists f18_private.cursor_v1(text);
drop function if exists public.f18_apply_v1(uuid,text,text,text,text,jsonb);
drop function if exists f18_private.matches_v1(jsonb,text);
reset role;
set local role f18_ddl;
drop table f18_private.devices, f18_private.operations, public.f18_records;
drop table public.f18_heads;
drop function f18_private.check_increment();
reset role;
set local role f18_writer;
drop function f18_private.allowed();
reset role;
set local role f18_ddl;
drop table f18_private.enabled_accounts;
reset role;
drop schema f18_private;
revoke execute on function auth.uid(), auth.jwt() from f18_writer;
revoke usage on schema auth, public from f18_writer;
revoke usage on schema public from f18_ddl;
alter default privileges for role f18_writer grant execute on functions to public;
alter default privileges for role f18_ddl grant execute on functions to public;
drop role f18_writer, f18_ddl;
commit;
```

If teardown fails, roll back and inspect dependencies. Never force removal on an uncertain target.
