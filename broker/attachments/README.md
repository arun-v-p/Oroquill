# Private attachment broker

B7.3h.1 local review. This independent Node package has no Vite entry, browser client,
record sync dependency, deployment or automatic cleanup process. It binds exclusively to
`127.0.0.1:8787`, requires the exact Host and rejects Origin and preflight requests.
Do not expose it through a proxy. Loopback is a development boundary on a trusted machine.

## Local checks

Run `npm test` from this directory on Node 22.12+ (supported versions in package.json).
T01–T12 exercise configuration, authentication and the HTTP boundary, T13–T18 exercise
pooled transactions, T19–T30 cover transfers and T31–T36 cover cleanup. They use in-memory
adapters, open no sockets and require no credentials. The app's Vitest runner also discovers them.

## Runtime prerequisites for later approval

Only the disposable StudyDesk staging project `eapalexyelnxehpdseqz` is supported.
Review [the SQL package](../../staging/attachments/README.md) through 08 before any live use.
The operator must separately enable consenting, non-anonymous accounts. This package never
enables accounts or infers consent from a record sync setting.

Install the nested lock with `npm ci --ignore-scripts` here for runtime use. Supply the
variables from .env.example through a server-only secret manager. No automatic env file
loading. Keep all values outside app builds, logs and source control.

- Use the staging publishable key for Auth and a dedicated staging secret key for Storage.
  The secret bypasses RLS. Verify its project out of band. Configuration checks shape and
  pinned destinations, and cannot establish key provenance offline.
- Use a password-encoded PostgreSQL URL for b7_runtime at db.&lt;project&gt;.supabase.co
  or b7_runtime.&lt;project&gt; at the staging session pooler. Require port 5432, database
  postgres and no URL options. Use B7_DATABASE_CA for an optional PEM trust root.
  Certificate verification stays enabled. Never supply an administrative login.
- Only after separate approval, `npm start` runs the listener. Every database operation
  checks out one client, sets the broker role and verified subject locally in a transaction,
  then commits or rolls back. A failed rollback discards the client. Storage I/O runs outside
  transactions. The login is trusted to bind identities and must stay private.

## HTTP contract

All paths below start with `/v1`. Only GET /health is public. Send a staging Bearer access
token. The broker checks claims and verifies the token with Auth before using the subject.
The database independently checks account enablement. Use lowercase UUIDs and decimal-string
revisions. Never submit local IDs, an owner, a Storage path or a writer token.

| Method | Path                                                      | Request and response                                                                                                                             |
| ------ | --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| GET    | /usage                                                    | Committed, reserved and available bytes and both limits                                                                                          |
| GET    | /attachments                                              | Current metadata including tombstones, without paths                                                                                             |
| POST   | /attachments/reservations                                 | JSON with attachmentId, generationId, baseRevision, displayName, kind, sizeBytes, sha256. Returns status, 201 for a new request or 200 on replay |
| GET    | /attachments/:file/generations/:gen                       | Status and original upload receipt when available                                                                                                |
| PUT    | /attachments/:file/generations/:gen/content               | Raw bytes with exact MIME type. Returns verified receipt                                                                                         |
| GET    | /attachments/:file/content                                | Current live bytes with X-Revision and X-Content-SHA256                                                                                          |
| POST   | /attachments/:file/delete or /restore under the same file | JSON with generationId and baseRevision. Returns transition receipt                                                                              |

Use application/json for control bodies (4096 bytes maximum). Start at revision "0".
Use lowercase hex SHA-256. Kinds pdf, txt, md and docx require matching extensions and
respectively application/pdf, text/plain, text/markdown and
application/vnd.openxmlformats-officedocument.wordprocessingml.document.
The broker incrementally hashes a bounded in-memory buffer, checks document markers or UTF-8,
then independently reads back and verifies stored bytes. These checks do not scan for malware.
Four concurrent requests, 15,000,000 bytes per file and 100,000,000 bytes per account.
The browser's local 50 MiB limit remains independent.

Failures return a sanitized code. Refresh authentication on 401, stop on 403, refresh the
catalog on stale revisions and inspect generation status after a timeout or conflict.
A historical receipt never establishes current visibility. Never retry with changed bytes
under the same generation. Writers renew every 20 seconds against a 60-second lease.
An ambiguous Storage POST leaves write_pending set even after expiry. Stop and obtain
operator review of the exact generation and evidence the writer drained before any recovery.
No client override exists. Internal cleanup commits a freeze before deletion, then checks
Storage for explicit object absence (404 NoSuchKey) before releasing quota. Unexpected
responses fail closed. Validate that error format on staging before integration.

## Deferred physical acceptance

`tests/staging-acceptance.mjs` is excluded from npm test. It creates persistent fixtures.
Only after separate approval, verify the local listener and two empty enabled disposable
accounts. Supply B7_ENVIRONMENT, B7_PROJECT_REF, B7_TOKEN_A and B7_TOKEN_B, and explicitly
set B7_ACCEPTANCE to create-disposable-fixtures in the tester process. Use only user tokens.
The script exercises size boundaries, digest mismatch, receipt replay, foreign access,
download, delete, restore and competing reservations. Save printed fixture IDs even on failure.
A successful run leaves one tombstoned object and five holds totaling 90,000,000 charged bytes.

Separately verify direct Storage denial, actual immutable object bytes and cross-account
isolation. Exercise interrupted writes and failure between freeze and confirmation. After
retention or expiry, use the internal cleanup function under supervision, independently
verify physical absence and compare usage before and after release. Confirm zero live objects
and holds, retaining the expected audit identities. This script never accelerates retention,
purges data or provisions accounts.
