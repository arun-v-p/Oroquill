# B7 private attachments — review draft

**B7.3h.2 review draft.** Scripts 01–06 belong to the prior disposable staging checkpoint.
The approved reuse exception covers StudyDesk-USRS-Staging (eapalexyelnxehpdseqz) only.
Scripts 07 and 08 await separate review and execution approval. These files remain outside
production migrations. Use a fresh isolated project for any other evaluation. Record sync
and its consent are unrelated.

## Local boundary

The unmounted modules require staging mode, `VITE_ENABLE_ATTACHMENT_SYNC=true`,
`VITE_ATTACHMENT_STAGING_REF` matching the exact Supabase URL, a publishable key,
a current authenticated non-anonymous profile and fresh, project-specific consent.
These inputs are client checks only. Pin the approved project independently before integration.
The registry has no network client. Local file and blob IDs never enter Storage paths.
An upload binds a new generation to a byte count and lowercase SHA-256. Recheck actual
local bytes and profile on resume. A ZIP restore can remap blobs without changing file IDs.
Neither missing bytes nor a restored file authorizes a cloud mutation.

## Trust boundary for the standalone broker

- Keep `b7_private` outside exposed API schemas. No browser RPCs or direct bucket access.
  Only a trusted server can assume the non-login `b7_broker` role for database work.
  Draft 07 grants only the dedicated server login permission to assume that role. The separate `b7_writer` owns
  narrowly granted functions, has no role bypass and is subject to forced table RLS.
- The broker must verify the token signature, issuer, audience, expiry, account status,
  non-anonymous identity and consent before each operation. Within one short database
  transaction, bind `b7.verified_sub` locally to the verified UUID. Never accept this
  setting, an owner, a bucket or an arbitrary path from the caller. No pooling across
  identities inside a transaction. The setting is trusted input, not JWT verification.
- Use a dedicated server-side Storage client with protected credentials and no browser session.
  Never ship privileged credentials, signed upload grants or public URLs. Restrictive
  policies exclude this bucket for all roles subject to RLS. Privileged Storage operations
  bypass RLS, so the broker must independently authorize every byte operation. Download
  only a current live path returned by the actor's catalog. Disable shared caching.
- Provision a **private**, initially empty `studydesk-private-attachments` bucket separately
  through the Storage API. Require a 15,000,000-byte bucket limit and a project limit at
  least that high. Restrict content to PDF, plain text, Markdown and DOCX. Validate file
  kind and bytes at the broker. Neither a supplied MIME type nor a filename proves content.
  Paths are exactly `owner-uuid/attachment-uuid/generation-uuid` using lowercase UUIDs.

## Script order and review prerequisites

Each script starts its own transaction and requires a direct postgres session with an
**externally set** `b7.target` session marker equal to `disposable-staging`.
The marker prevents accidental invocation but cannot identify the remote project.
Independently verify the connection and project before setting it. Never place the marker
inside an installer. Use stop-on-error and roll back or disconnect on failure.
Scripts 01–04 are one-shot and commit separately. A later failure leaves earlier commits intact.

| Script | Purpose                                                                                      |
| ------ | -------------------------------------------------------------------------------------------- |
| 01     | Private roles, disabled-by-default accounts, generation ledger, catalog, receipts and RLS    |
| 02     | Serialize owner mutations, reserve immutable paths and account for all held bytes            |
| 03     | Check the pre-existing bucket and RLS, then prohibit direct access to this bucket            |
| 04     | List, finalize, tombstone, restore and retire generations                                    |
| 05     | Rollback-only ACL, owner isolation, duplicate reservation, quota and disabled-account probes |
| 06     | Rollback-only integrity, replay, retention and cleanup probes                                |
| 07     | PostgreSQL 16+ runtime login, status recovery, generation leases and fenced transitions      |
| 08     | Rollback-only privilege, claim, recovery and cleanup probes                                  |

Before 05, 06 and 08, the external session must supply `b7.a` and `b7.b` as distinct,
unused non-anonymous disposable Auth UUIDs. No script creates Auth users. Require the corresponding
PASS notice **and** rollback, then independently confirm no fixture rows remain.
Tests simulate broker attestations. They never create or delete Storage objects.

Run 06 before 07 on a fresh installation. Its direct finish and begin_cleanup calls
are intentionally revoked from b7_broker by 07. Use 08 after 07. The one-shot installer
creates b7_runtime without a password. Authentication provisioning requires a separate
decision. Verify role membership, forced RLS, default privileges and direct login isolation
before issuing any credential. The rollback probes simulate role and subject binding.
They do not establish that a real runtime login works.

See the [local broker](../../broker/attachments/README.md) for the HTTP contract and
deferred physical checks. The fixture script leaves charged data and requires separate approval.

## Transfer and recovery contract

1. Commit a reservation before transferring. The per-account fence serializes mutations.
   The generation ledger counts committed and held bytes together, including trash, prior
   versions and expired holds, up to 100,000,000 bytes per account. Local ingest stays at
   50 MiB. Handle serialization failures by retrying the entire short transaction.
2. One broker writer per immutable path. Cap the incoming stream at the reserved size,
   without upsert. On retry check for existing bytes first. Stop expired transfers and
   drain outstanding writers before cleanup. A reservation expires after one hour.
3. Verify stored length and SHA-256 by trusted readback before calling `finish_upload`.
   The database only checks supplied measurements against the reservation. Never pass
   client attestations through. Failed verification keeps the reservation charged.
4. Use the exact file, generation, action and base revision for replay. Fetch current
   catalog state after a replay because the original receipt may be historical. Revisions
   travel as decimal strings. Delete creates a tombstone. Only explicit restore within
   30 days may clear it. Keep tombstones after physical removal.
5. Commit `freeze_cleanup` before deleting an expired hold, old generation or expired
   trash via the Storage API. Recheck that no writers remain. Only after confirmed absence
   may the broker call `confirm_removed`. If interrupted, retry with the same generation.
   Never modify Storage metadata directly. The generation row retains the durable claim.
6. Recover a lost response with transfer_status. A live writer must present the matching
   token to start a write and finalize. An expired lease can be replaced only when no
   write is pending. Commit start_write before Storage I/O and settle_write only on
   definitive acknowledgement. Ambiguous outcomes stay charged and block cleanup across
   restarts. Require independent operator verification of drained writes before resolving
   such a hold. No timeout alone proves that physical writes have stopped.

## Outstanding checks before any integration

Review role creation, schema privileges, RLS policy ownership, broker provisioning and
credential isolation on the approved target. Verify actual authenticated API denial,
two-account isolation, simultaneous reservations from separate sessions, late writes,
failed cleanup, corrupt bytes, replay and rollback residue. Verify out-of-band account
deletion and cleanup for disabled users before release. The Auth foreign key intentionally
prevents silent removal of a ledger with outstanding objects. These SQL probes cannot
verify a real browser, actual Storage enforcement or broker behavior.
