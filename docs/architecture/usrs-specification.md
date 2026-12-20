# Unified Storage & Recovery System (USRS) — Architecture Specification

> **StudyDesk v1 status (2026-12-20)**
> This design assumes an earlier structured-data sync model.
> Cloud record sync is disabled in v1. Records stay in this browser. Use manual ZIP backups
> for transfers. Feature 18 is limited to isolated staging tests.

**StudyDesk Product Evolution initiative — Stage 4 (Design) deliverable**
Date: 2026-11-19 (first draft 2026-11-17; decisions recorded 2026-11-18;
revision 2 resolves review issues R1–R6 and clarifications C1–C4, §16;
revision 3 resolves blockers B1–B3 and consistency issues C5–C6, §17;
revision 4 corrects three findings against revision 3, §18)
Status: **ARCHITECTURE APPROVED IN PRINCIPLE; M1 NOT APPROVED.** D1–D9 stand
unchanged (§12). Revision 4 replaces the assumed Storage authorization
semantics with the verified upload-probe lifecycle (B1), makes the
hash-mismatch outcome unambiguous (B3), and draws the BYO verification trust
boundary (§8.6). No M1 implementation is approved or authorized.
No separate product master brief is included in this repository. References
below to “brief §…” retain provenance to an external source that cannot be
verified from repository contents. Baseline:
[`architecture-baseline.md`](architecture-baseline.md). Research inputs:
[`competitor-and-student-needs.md`](../research/competitor-and-student-needs.md),
[`storage-providers-and-costs.md`](../research/storage-providers-and-costs.md).

_Shorthand used below:_ **research §x** = `competitor-and-student-needs.md`;
**provider research §x** = `storage-providers-and-costs.md`; **[V]** = verified
by reading the cited StudyDesk code (baseline).

**Authentication boundary:** Current StudyDesk requires an authenticated
Supabase session to access the workspace. “Guest” in this specification refers
only to unscoped local data retained from earlier versions and used as an
explicit import source after sign-in; it is not an anonymous access mode. USRS
does not add or change authentication.

---

## 0. Purpose and scope

USRS is a **provider-independent storage and recovery layer** that manages where
student files live, how they are synchronized, how they are protected, and how
they are recovered (brief §8).

**In scope:** study-material files (the attachment bytes that today never leave
the device), their replicas, lifecycle, transfer, versioning, trash, and the
storage dashboard; automated structured-data backups.

**Out of scope (unchanged):** the existing structured-data sync of the ten
collections (stays on `study_records` + outbox exactly as verified in the
baseline §4); the manual ZIP export/import (stays, preserved as the portability
and disaster-recovery floor per the product owner's direction); authentication.

### Guiding invariants (from brief §17 and the verified baseline)

1. **Offline-first**: every USRS operation starts and finishes locally. No
   student action blocks on the network.
2. **Local cache removal never deletes the remote original** (brief §8.1/§9.2 —
   restated because it is the single most dangerous failure mode).
3. **Sync ≠ backup**: a deletion propagated to all devices must not destroy
   recovery copies (brief §8.1, §10).
4. **Never claim backup success without verification** (brief §9.3/§17).
5. **No silent data loss**: conflicts preserve versions; interrupted transfers
   resume; unsynchronized data is never discarded.
6. **Owner-scoped access everywhere**: RLS on any new cloud object; private
   buckets; short-lived signed URLs.
7. **ZIP archive v1 remains importable/exportable** — compatibility anchor.

## 1. Data model

### 1.1 Logical files are independent of physical copies (brief §9)

```
LogicalFile {
  fileId: uuid            // = existing material blobId; stable and owner-scoped
  name, mimeKind, size    // user-facing attributes (own the v1 record, §1.2)
  contentHash: sha256     // identity of the *content*, not the file
  ownerUserId             // = auth.uid(), enforced by RLS
  links: { subjectId?, folderId?, noteIds? }   // integration with academic model
  desiredState: 'cloud' | 'local-only'         // durable intent (R1)
  localAvailability: 'present' | 'pinned' | 'evicted'   // local bytes; presence, not status (C6)
  lifecycleState: FileLifecycleState
  createdAt, updatedAt, trashedAt?, purgedAt?
}

Replica {                 // cloud locations only — local bytes are presence, not status (C6)
  fileId
  location: 'studydesk-cloud' | 'google-drive' | 'onedrive'
  remoteRef: string       // provider-specific object path / file id
  size, checksum: sha256  // content identity as *verified against actual bytes* (B3, §8.6)
  status: ReplicaStatus   // §7.1 — only `verified` may be described as backed up
  verifiedHash?, verifiedAt?   // set only after a successful SHA-256 comparison
  verifiedBy?: 'server-computed' | 'client-read-back'   // trust level of that comparison (rev 4)
  lastAttemptAt?, lastError?
}

FileVersion {             // superseded contents only; the current content lives on the file row
  fileId, versionId, contentHash, size, createdAt, origin: 'auto'|'manual'
}
```

Rules [V→design]:

- One logical file **may** have replicas in several locations; they are rows in
  a replica set, never separate user-visible files.
- `contentHash` (SHA-256) is the dedupe and integrity key: re-uploading
  identical content is a no-op; a changed hash creates a new version, not an
  in-place overwrite.
- Local bytes continue to live in the existing per-profile IndexedDB store,
  keyed by `blobId` (= `fileId`), **unchanged mechanics** (baseline §3); what
  changes is that metadata gains a replica set.
- **Local bytes are presence, not status** (C6): whether bytes exist on this
  device is `localAvailability` on the file; `local-only`, `pinned`, `cached`
  and `cloud-only` are file-level availability labels, never replica statuses
  (§7.1). Replica rows exist only for cloud locations.
- `ReplicaStatus` is defined **once**, in §7.1. No other section, component or
  UI string may invent a status or synonym.

### 1.2 Where the model lives

| Concern                                                 | Storage                                                                                                                                               | Why                                                    |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| User-facing material list (name, kind, folder, blobId)  | **unchanged**: `studydesk.materials.metadata`, envelope **v1** (`MATERIALS_SCHEMA_VERSION = 1`), synced by `study_records` scope `materials_metadata` | D6 boundary; deployed builds keep reading it (C1)      |
| USRS physical metadata (replica sets, lifecycle, links) | **new sibling key** `studydesk.materials.usrs`, its own envelope `{v:1,data}` — a local cache only                                                    | Deployed builds never read or rewrite this key (C1)    |
| Cloud registry, object ledger, versions                 | new RLS tables `usrs_files`, `usrs_replicas`, `usrs_file_versions`, `usrs_objects`, `usrs_quota_reservations`                                         | authoritative for physical facts; survives device loss |
| File bytes (cloud)                                      | private bucket `usrs-files/<uid>/<fileId>/<contentHash>` — path-addressed by content hash                                                             | dedupe, immutable objects, safe resume                 |
| Structured snapshots (P3 only)                          | `usrs_backups` (gzip, owner-scoped)                                                                                                                   | R5                                                     |
| Transfer queue (fast path)                              | IndexedDB store `usrs-queue` — **derived, never authoritative**                                                                                       | R1                                                     |
| Local bytes                                             | existing per-profile IndexedDB `blobs` store, keyed by `blobId`                                                                                       | unchanged mechanics [V]                                |

**Ownership naming convention (C5).** Every USRS table carries
`owner_id uuid not null` — never `owner`, never `user_id` — and every RLS policy
tests `owner_id = (select auth.uid())` (parenthesised so Postgres caches the
call per statement, per Supabase's RLS performance guidance). Sections below use
this spelling; the prose in §16 predates the convention.

**No existing key is version-bumped.** The original draft proposed migrating
materials metadata v1 → v3. That was withdrawn after verification of two
deployed behaviours:

- the shipped materials reader rejects any envelope whose `v !== 1` and returns
  an empty list (`materials.ts` L38) — so an older build opening v3 would show
  **no materials**, then overwrite v3 with v1 on its next save, destroying
  replica metadata;
- the shared envelope migrator only walks _older_ versions
  (`while (v < SCHEMA_VERSION)`), so it provides no downgrade guard
  (`usePersistentState.ts` L51–57).

A sibling key is therefore the only design that is safe in both directions:
older builds ignore it entirely, newer builds treat it as a cache, and the
cloud registry remains the authority. See C1 in §16.

### 1.3 Byte-level limits (R2)

All limits are stated in **bytes** and compared as numbers. Display strings are
formatted from bytes; no comparison ever parses a label.

| Limit                      | Value (bytes)             | Scope                                                             | Source                                                                          |
| -------------------------- | ------------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Local ingest limit         | **52,428,800** (50 MiB)   | any material created, imported or replaced on this device         | existing `MAX_MATERIAL_SIZE_BYTES` [V]                                          |
| Managed-cloud object limit | **50,000,000**            | uploads to `studydesk-cloud` only                                 | Supabase documents "50 MB" on Free without byte semantics; conservative reading |
| Archive limit              | **536,870,912** (512 MiB) | one ZIP import/export                                             | existing `MAX_ARCHIVE_BYTES` [V]                                                |
| Snapshot budget            | **200,000,000** total     | all retained `usrs_backups` rows                                  | D2 / §6                                                                         |
| Chunk size                 | provider-declared         | managed: 6,000,000 (platform-fixed); BYO: provider fragment rules | provider research §1.2, §4.3, §5.1                                              |

Consequences:

- **Local storage** accepts up to 50 MiB; **managed cloud** accepts up to
  50,000,000 bytes. A file in the band 50,000,000 < size ≤ 52,428,800 is a
  legitimate local file that **cannot** be uploaded to the managed provider. It
  stays usable locally, is marked `managed-limit` in the dashboard, and may be
  sent to a BYO provider whose declared cap allows it. It is never silently
  skipped and never truncated.
- **BYO providers** are capacity-declared per adapter, not hardcoded: Drive and
  OneDrive accept far more than 50 MiB, so in practice the local ingest limit
  binds first. If an adapter declares a lower cap than the file, it refuses
  **before** any bytes move.
- **MB/MiB ambiguity is resolved by convention**: storage accounting and
  provider comparisons use decimal MB (matching provider pricing); local ingest
  keeps its existing MiB constant for compatibility. The UI shows decimal MB and
  exposes exact bytes in diagnostics.
- The managed limit is **verified empirically in M1** (upload exactly
  50,000,000 bytes and 50,000,001 bytes) and the observed value is recorded;
  if the platform turns out to accept 52,428,800, raising the managed constant
  is a one-line change with a test, not a redesign.

## 2. Storage provider interface (R6)

The interface is **session-oriented and capability-declared**. Providers differ
in chunking, resumability, checksums, listing and trash; those differences are
declared as data, never inferred, and never leak above the adapter.

```ts
type ChecksumKind = 'sha256' | 'md5' | 'provider-specific' | 'none';

interface ProviderCapabilities {
  maxObjectBytes: number | null; // null = adapter declares effectively no cap
  resumable: 'required' | 'optional' | 'none';
  chunk: { bytes: number; multipleOf?: number } | null;
  sessionTtlMs: number | null; // null = provider does not expire sessions
  checksum: ChecksumKind; // what the provider can prove, not what we compute
  listChanges: boolean; // delta/listing API available
  nativeTrashDays: number | null; // provider-side soft delete, if any
  serverVersions: boolean;
}

interface StorageProvider {
  readonly id: 'studydesk-cloud' | 'google-drive' | 'onedrive';
  readonly capabilities: ProviderCapabilities;
  readonly auth: 'ok' | 'expired' | 'missing' | 'revoked';

  beginUpload(intent: UploadIntent): Promise<UploadSession>;
  getMetadata(ref: RemoteRef): Promise<RemoteMeta>; // size, provider hash, modifiedAt
  readRange(ref: RemoteRef, offset: number, length: number): Promise<ArrayBuffer>;
  reconcile(cursor: string | null): Promise<ChangePage>; // opaque cursor
  softDelete(ref: RemoteRef): Promise<void>; // throws Unsupported when null
  purge(ref: RemoteRef): Promise<void>; // idempotent; 404 = success
  quota(): Promise<{ usedBytes: number; totalBytes: number | null } | null>;
  refreshAuth?(): Promise<'ok' | 'expired' | 'revoked'>;
}

interface UploadSession {
  readonly id: string;
  readonly chunkBytes: number;
  readonly expiresAt: number | null;
  readonly bytesCommitted: number; // authoritative offset, from the provider
  putChunk(index: number, bytes: Blob): Promise<{ committed: number }>;
  complete(): Promise<{ ref: RemoteRef; size: number }>;
  abort(): Promise<void>;
}
```

**Declared capability matrix (as designed, verified in P4 per provider):**

| Capability        | Supabase Storage                  | Google Drive          | OneDrive                              |
| ----------------- | --------------------------------- | --------------------- | ------------------------------------- |
| `maxObjectBytes`  | 50,000,000 (Free)                 | large (session-based) | large (session-based)                 |
| `resumable`       | **required** (TUS)                | optional (session)    | optional (session)                    |
| `chunk`           | 6,000,000 fixed                   | 256 KiB multiples     | 320 KiB multiples, 5–10 MiB fragments |
| `sessionTtlMs`    | 24 h                              | ~1 week               | provider-declared                     |
| `checksum`        | **none** (no server-side SHA-256) | `md5`                 | `provider-specific`                   |
| `listChanges`     | true (bucket listing)             | true (changes API)    | true (delta)                          |
| `nativeTrashDays` | **null**                          | 30                    | 30 / 93                               |
| `serverVersions`  | **false**                         | true                  | true                                  |

Rules:

- **`verified` requires SHA-256.** When `capabilities.checksum` is not
  `'sha256'`, a completed upload is `uploaded-unverified` until verified. For
  the managed provider, verification is server-side (`usrs-verify` computes
  the hash from actual bytes — §8.6). For BYO providers, it is a read-back of
  actual bytes hashed locally — which proves only what the **client received**
  and is not independent server-side proof against a malicious client (§8.6);
  the two are different trust levels, recorded in `Replica.verifiedBy` and
  never reported identically. Provider MD5/etag values are **hints**, never
  proof.
- **Progress is reported, never simulated**: `bytesCommitted` is what the
  provider acknowledges; the UI renders that number only.
- **Retries**: transient failures (network, 429, 5xx) retry the same session
  with backoff and jitter. `expiresAt` passed, or `auth !== 'ok'`, abandons the
  session: a new one starts from the provider-confirmed committed offset when
  `resumable !== 'none'`, otherwise from zero — always with the same
  idempotency key `(fileId, contentHash, provider)`.
- **Remote reconciliation** uses `reconcile(cursor)` where
  `listChanges === true`; otherwise the adapter must expose reconciliation by
  per-ref `getMetadata`, bounded to known refs, and the cost must be stated in
  its capability documentation. Adapters may not claim listing they do not have.
- **Authorization expiry** maps every 401/403/expired-session response to
  `auth` and pauses **only that provider**; other providers keep working. Signed
  URLs are minted on demand with ≤15 min TTL and re-minted once on 403 before an
  error is surfaced.
- **Deletion** is capability-driven: `softDelete` only exists where
  `nativeTrashDays !== null`; everywhere else USRS models trash itself and
  defers `purge`. `purge` must be idempotent so retries cannot fail on 404.
- **No capability-specific branching above the adapter.** The policy manager
  and UI render from `capabilities` + `ReplicaStatus` only.

- **Adapters (Phase plan):** `SupabaseStorageAdapter` first (StudyDesk-managed);
  `GoogleDriveAdapter`, `OneDriveAdapter` later (bring-your-own). The interface
  is the contract — adding a provider must not touch UI or sync code (brief §8.1).
- **Local is not a provider**: IndexedDB is the cache layer beneath the policy
  manager; it has no `put`-to-cloud semantics.
- The **policy manager**, not the UI, decides which provider fulfils a request;
  the UI expresses intent ("open", "pin", "make available offline", "delete").

## 3. Smart storage policy (brief §8.1 — approved decision)

Default policy, evaluated per file in priority order:

1. **Pinned files**: always keep a local replica; never evict.
2. **Recently used** (opened/edited within N days): keep local replica.
3. **Small files** (≤ threshold): cache locally opportunistically.
4. **Large/unused files**: cloud-only; download on demand and offer pinning.
5. Eviction (automatic, only when local quota pressure exists): evict
   **unpinned** replicas by least-recent-use — **local rows only**, remote rows
   are untouched (invariant §0.2).
6. Students can always override per file (pin / unpin / keep-cloud-only) and
   globally (auto-download small materials).

Every state change is visible in the storage dashboard; nothing is evicted or
downloaded silently without a status entry.

## 4. File lifecycle (brief §9.1 — approved decision)

```
local ingest → [availability: present]
  with desiredState 'cloud' → queued → uploading → uploaded-unverified → verified
verified → [availability: pinned | cached | cloud-only] … → trashed → (restored | purged)
any failure → error → previous state
bytes found without metadata → orphan-local → (adopted | deleted by user)
```

`local-only`, `pinned`, `cached` and `cloud-only` are **file-level availability
labels** (C6, brief §9.1), not replica states: `local-only` describes a file
whose bytes are on this device and whose `desiredState` is `'local-only'`; the
`cached`/`cloud-only` pair describes where a _verified_ cloud replica's bytes
also live locally. The only normative replica-status vocabulary is the table in
§7.1; a UI file badge is always _availability label × best cloud replica status_.

- `uploaded-unverified` and `verified` are distinct (§2): a replica becomes
  `verified` **only after** a SHA-256 comparison succeeds, satisfying invariant
  §0.4. Providers without native SHA-256 never skip this step.
- `orphan-local` is produced by the recovery scan (§7.3) and is never
  auto-deleted; it is surfaced for adoption.
- States are tracked **per replica**; the file-level badge is derived as the
  best verified replica, and names the provider it belongs to.
- Local availability and remote availability are tracked **independently**
  per replica (brief §9.1).
- `trashed` (recoverable, 30-day window → §6) vs `purged` (permanent) are
  distinct; purge requires the delete-from-every-replica operation and an
  explicit confirmation for non-empty selections.

## 5. File operations semantics (brief §9.2 — approved decision)

| Operation                     | Effect on local replica                               | Effect on cloud replica | Effect on versions/trash                    |
| ----------------------------- | ----------------------------------------------------- | ----------------------- | ------------------------------------------- |
| Remove local download         | delete bytes, keep metadata row                       | **untouched**           | untouched                                   |
| Clear local cache             | same, bulk                                            | **untouched**           | untouched                                   |
| Delete from StudyDesk (trash) | keep bytes until window ends (so offline trash works) | soft-delete/flag        | enters 30-day recovery window               |
| Archive material              | metadata flag; local replica kept if pinned           | unchanged               | unchanged                                   |
| Restore deleted               | re-materialise if needed                              | un-delete/flag          | leaves recovery window                      |
| Permanently delete            | delete bytes + rows                                   | purge object            | purge versions; **irreversible, confirmed** |

## 6. Backup, versioning & recovery (brief §8.1/§11 — approved decisions + proposals)

**Approved by the product owner (brief §8.1):** automatic cloud backups;
historical file versions; recoverable deletion; manual export; manual restore;
full workspace recovery; sync separated from backup.

**Proposed mechanics (for approval):**

1. **File versions**: on upload, if `contentHash` differs from the latest
   version, insert a `usrs_file_versions` row and store the object under its
   hash-path; old versions remain recoverable until retention limits.
   Versioning overhead is bounded twice over: **keep the last K=3 versions per
   file** _and_ **cap version bytes per file at 2× its current size**, whichever
   binds first (revised from K=5 after the cost model — see §15). Rationale:
   binary study materials are revised rarely, and Obsidian's best-documented
   failure is quota exhaustion caused by history the user never asked for
   (research §1.6, §3.6).
2. **Trash window**: 30 days (brief §11 proposal). Trash is enforced **server
   side** (purge job) so a malicious/buggy client cannot bypass it; client
   shows countdown.
3. **Snapshot inventory (R5) — all workspace data, explicitly.** The earlier
   draft said "ten collections + materials metadata". The actual workspace is
   larger, so coverage is declared, tested, and versioned:

   | Class                  | Keys                                                                                                                                                           | In snapshot?                                                                  |
   | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
   | Ten collections        | `studydesk.tasks`, `.deadlines`, `.timetable`, `.notes`, `.planner`, `.revisionPlans`, `.calendarEvents`, `.semesterTemplates`, `.studyResources`, `.settings` | **Yes** [V]                                                                   |
   | Out-of-store user data | `studydesk.examTimetable`, `studydesk.materials.metadata`, `studydesk.timer`                                                                                   | **Yes** [V]                                                                   |
   | USRS metadata          | `studydesk.materials.usrs`                                                                                                                                     | **Yes** (cache is small; restores replica knowledge instantly)                |
   | Preference             | `studydesk.sampleDismissed`                                                                                                                                    | **Yes** (cheap, user-visible) [V]                                             |
   | Device-local marker    | `studydesk.migratedFromFlatKeys`                                                                                                                               | **No** — restoring it could suppress a needed migration on another device [V] |
   | Sync queue             | `studydesk.sync.outbox.*`                                                                                                                                      | **No** — reconstructible, contains no unique data [V]                         |
   | File queue             | `usrs-queue` (IndexedDB)                                                                                                                                       | **No** — derived from state (§7)                                              |
   | Service-worker caches  | generated shell cache                                                                                                                                          | **No** — rebuildable [V]                                                      |
   | **Attachment bytes**   | IndexedDB `blobs`                                                                                                                                              | **No** — referenced by hash, not duplicated                                   |

   **Attachment bytes policy.** Daily snapshots store the _file inventory_
   (fileId, name, size, content hash, replica states), not the bytes. Copying
   every attachment daily would consume the entire 200 MB budget within days and
   buy little: bytes are already protected by versions, the 30-day trash and
   (later) an independent destination. The resulting promise is stated in the
   UI verbatim: _"A snapshot restores your workspace structure and metadata.
   File contents are restored from their copies. If a file has no surviving
   copy, it cannot be recovered from a snapshot."_ A file in that condition is
   labelled `unrecoverable-bytes`, never omitted silently.

   Manifest v1 fields: `format: 'studydesk-snapshot'`, `version: 1`,
   `createdAt`, `appVersion`, `profileId`, `entries[{key, schemaVersion, sha256,
size}]`, `coverage{included[], excluded[{key, reason}]}`, `fileInventory[]`,
   `totals`. A guard test asserts that every `BACKUP_KEYS` member appears in
   either `included` or `excluded` — adding a key to `KEYS` without updating
   coverage fails CI.

4. **Exact version/byte accounting (C3).** Storage is counted **per distinct
   content per owner**, not per file and not per version row:

   - `usrs_objects(owner_id, content_hash, bytes, ref_count)` is the ledger; one
     row per unique content.
   - The current content of a file is `usrs_files.current_hash`, **not** a
     version row. The versions table holds superseded hashes only.
   - Uploading content that already exists increments `ref_count` and adds
     **0 bytes**.
   - Deleting a file (or evicting a version) decrements `ref_count`; the object
     row and the stored object are purged only at `ref_count = 0`.
   - Retention: at most **K=3** superseded versions per file **and** at most
     **2× the current file size** in superseded bytes, whichever binds first;
     the current content is never evicted.
   - Trash keeps bytes counted (they still occupy the bucket) until purge;
     snapshots are counted by `octet_length` of their compressed payload.
   - `usage = Σ bytes of distinct hashes referenced by live ∪ superseded ∪
trashed-but-unpurged`, plus snapshot bytes and the bytes of active
     reservations and completing/verifying holds (§8.5). A hash shared between a
     live file and a version is counted once.
     This is what makes D1 and D5 auditable: the dashboard line "versions" can be
     recomputed from the ledger and must match to the byte.

5. **Restore modes (R5).** Three explicit modes, all reusing the validated
   archive path — **no second implementation of validation or merging**:

   - **Merge (default)** — the existing `importBackup` semantics: add missing
     records, keep local-only records, merge singleton objects. Snapshot entries
     are written into an in-memory archive and passed through `parseArchive`
     (format, manifest, SHA-256 per entry, attachment checks) before
     `backup.ts` applies its merge rules.
   - **Selective** — choose categories (collections, exam timetable, timer,
     materials metadata, USRS metadata) and, optionally, files to re-download.
     Applied to a **staging copy** first; the live store is written only after
     the staged result validates. Categories not selected are byte-compared
     before/after and must be unchanged.
   - **Full workspace restore** — replaces all included keys. Requires (a) an
     automatic **pre-restore safety snapshot** saved locally and downloadable,
     (b) confirmation showing record counts per category, (c) staging
     validation. Undo = restore the safety snapshot.

   Every mode ends with a verification pass and a report; a restore that fails
   mid-way leaves live data untouched (staging is discarded).

6. **Independent backup destination** (brief §11): _D3 resolved
   (recommendation): Cloudflare R2, added in P5_, because it is independent of
   the Supabase project, costs $0 up to 10 GB stored with no egress charge, and
   can double as quota overflow (provider research §2, §8). BYO Drive/OneDrive
   mirrors remain a later, user-chosen option — they are not independent of the
   student's own account, which universities can and do cap (research §1.12).
   Until P5 ships, the manual ZIP export is the only genuinely independent
   copy, and the UI must present it as such.
7. **Manual export**: unchanged ZIP v1 (preserved), extended with the USRS
   metadata block (replica sets, versions) in a backward-compatible way —
   archives produced by the new build must still import into older builds.
   Snapshots use the distinct `studydesk-snapshot` format string precisely so an
   older build cannot mistake one for a ZIP archive (C1).

**Recovery priority order** (documented student-visible promise): 1) live sync
state, 2) file versions/trash, 3) daily snapshots, 4) manual ZIP. The dashboard
reports which layers are verified (last successful checksum verification per
layer) — never an unverified "backed up ✓".

## 7. Transfer pipeline (brief §10 requirements; R1)

### 7.1 Replica states — one definition, used everywhere

| State                 | Meaning                                                 | Counts as "backed up"? |
| --------------------- | ------------------------------------------------------- | ---------------------- |
| `queued`              | intent exists, no transfer started                      | no                     |
| `uploading`           | session open; `bytesCommitted` comes from the provider  | no                     |
| `uploaded-unverified` | provider confirmed the object; SHA-256 not yet compared | **no**                 |
| `verified`            | SHA-256 of the remote bytes matched `contentHash`       | **yes**                |
| `stale`               | a newer content hash exists for this file               | no (for this hash)     |
| `missing`             | remote ref absent on reconciliation                     | no                     |
| `trashed-remote`      | soft-deleted, still inside the recovery window          | no                     |
| `purge-pending`       | purge requested, not yet confirmed by the provider      | no                     |
| `error`               | last attempt failed; carries `lastError` + retry time   | no                     |

Plus one non-replica condition for local bytes without metadata:
**`orphan-local`** (§7.3). **Local bytes have no status machine** (C6): they are
present or absent on this device (`LogicalFile.localAvailability`), and
`local-only` is the _file-level availability label_ for "local bytes present,
`desiredState = 'local-only'" — it is never a replica status. Replica rows exist
only for cloud locations. UI labels are derived from this table plus the
availability labels (§4); `uploaded-unverified` may never render as "backed up",
"saved to cloud" or a green tick.

### 7.2 Durable intent, derived queue

IndexedDB can be evicted, and both it and `localStorage` can be cleared. The
queue is therefore **not** the record of intent:

- **Tier 1 — intent.** `desiredState` lives on the logical file: locally in
  `studydesk.materials.usrs`, and authoritatively in `usrs_files.desired_state`
  once the file has ever reached the registry. Intent is written **before**
  bytes move.
- **Tier 2 — progress.** `usrs-queue` (IndexedDB) holds per-file
  `{ fileId, hash, provider, sessionId?, bytesCommitted, attempt, nextAttemptAt,
lastError }`. Losing it loses only _progress_; the work is recomputed.
- **Reconstruction rule (deterministic, no queue needed):**

  ```
  for each file:
    if desiredState == 'cloud' and no replica in {verified} for current_hash -> enqueue upload
    if replica.status == 'stale' and desiredState == 'cloud'                    -> enqueue upload (new hash)
    if lifecycle == trashed and replica not in {trashed-remote, purge-pending} -> enqueue soft delete
    if lifecycle == purged  and replica row still exists                    -> enqueue purge (row drops at completion)
    if replica == 'uploaded-unverified'                                        -> enqueue verify
  ```

  Running reconstruction twice enqueues nothing the second time (idempotent).
  Queue rows may be discarded at any time; correctness does not depend on them.

- **Tier 3 — nothing.** If both `localStorage` and IndexedDB are cleared, local
  bytes and local-only intents are gone; that is a device-data loss, not a USRS
  bug. The registry still knows every cloud replica, so sign-in re-materialises
  metadata and downloads on demand. The critical corollary: a file that was
  never uploaded **must never have been labelled backed up** (§7.1), which is
  why the label depends on `verified` alone.

### 7.3 Recovery after local data loss

On every boot, before any transfer:

1. Load `studydesk.materials.usrs`; if absent or unparseable, mark it `empty`
   (never delete anything) and preserve a corrupt copy as
   `studydesk.materials.usrs.recovery`, mirroring the existing outbox behaviour
   [V].
2. If signed in and online, pull the registry and union by `fileId`
   (+ `contentHash` when the file id is unknown). Registry wins for physical
   facts; v1 materials win for name/folder/kind (§1.2, C1).
3. **Orphan scan**: enumerate blob ids in the per-profile IndexedDB store. Any
   blob with no USRS record becomes `orphan-local`, is listed in the dashboard
   ("N files recovered from this device") and is offered for adoption. Nothing
   is deleted, uploaded or overwritten automatically.
4. Reset all replica statuses that were `uploading`/`queued` to `error`
   (`reason: interrupted`), then run reconstruction (§7.2).
5. Request `navigator.storage.persist()`; record whether it was granted. If
   denied, the dashboard states that local-only files are at risk — no silent
   assumption of durability.

### 7.4 Mechanics

- **Separate from structured-data sync** (D6): file transfer has its own store
  and its own loop; it never writes `study_records` and never touches the
  outbox.
- **Idempotent**: keyed by `(fileId, contentHash, provider)`; objects are stored
  under their content hash, so a retried upload either finds the object or
  writes the same path. Duplicate objects are impossible by construction.
- **Resumable**: uses `UploadSession` (§2) where the provider supports it;
  otherwise restarts from zero with the same key.
- **Concurrency & multi-tab**: one writer per file via the Web Locks API; the
  queue is crash-safe because attempt bookkeeping is in the queue row and the
  truth is in the registry.
- **Status surfaced**: per-file state, aggregate counts, and the number of
  pending operations feed the dashboard; failures are visible with retry and
  never silent (brief §9.3).

## 8. Quota management (brief §9.3; R3)

### 8.1 Budget (D1) — unchanged decision, exact numbers

- Free allowance: **500,000,000 bytes of live file content**, inside a bucket
  hard-capped by the platform at 1 GB, with versions and snapshots budgeted
  separately inside the same bucket:

  | Budget (free tier, inside one 1 GB bucket)      | Cap (bytes) | Trim rule                     |
  | ----------------------------------------------- | ----------- | ----------------------------- |
  | Live file content                               | 500,000,000 | uploads pause at the cap      |
  | Versions (K=3, ≤2× per file)                    | 250,000,000 | oldest versions evicted first |
  | Structured snapshots (7 daily + 4 weekly, gzip) | 200,000,000 | oldest snapshot dropped       |
  | Operational headroom / trash overlap            | ~50,000,000 | —                             |

  Why 500 MB and not 1 GB: Supabase Free grants **1 GB stored and 50 MB per
  file**, and the next step is the **$25/mo Pro plan** — so the free allowance
  must be a _whole-bucket_ design, not a live-file number, or versioning and
  trash silently consume the headroom and the project hits quota pauses
  (provider research §1.1, §7). 500 MB also benchmarks sensibly against the
  market: Zotero gives 300 MB of file storage free with paid tiers from
  $20/yr, and Obsidian's paid Standard tier gives 1 GB (research §1.6, §1.11).
  Per-file limit 50,000,000 bytes (§1.3); larger files are the trigger to
  recommend a BYO destination.

### 8.2 Server-side enforcement: ledger + reservations

Client-side checks exist only to give fast feedback; **they are never
authoritative and never decide whether an upload may proceed.** The authority is
a set of owner-scoped tables plus `SECURITY DEFINER` functions that derive the
owner from `auth.uid()`, never from a parameter:

| Table                                                                                            | Purpose                                                |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| `usrs_objects(owner_id, content_hash, bytes, ref_count)`                                         | content ledger; one row per unique content (§6 item 4) |
| `usrs_quota_reservations(id, owner_id, storage_key, bytes, kind, state, created_at, expires_at)` | in-flight holds, each bound to one object key (B1)     |
| `usrs_files`, `usrs_file_versions`, `usrs_replicas`                                              | registry (§1.2)                                        |

**Reservation protocol** (one transaction each):

1. `usrs_reserve_upload(p_storage_key, p_bytes, p_declared_hash)` — takes a
   per-owner advisory lock (`pg_advisory_xact_lock`), validates that
   `p_storage_key` is `<uid>/<fileId>/<declared-hash>` for the caller, computes
   `used = Σ usrs_objects.bytes + Σ holds (active or completing)`, and returns
   `{ok, used, allowance, reservation_id}` or
   `{ok: false, reason: 'quota' | 'file-too-large' | 'bad-key'}`. A refusal is a
   structured result, not an exception, so the UI can explain it. The
   reservation is a lease bound to that one key (§8.4, §8.5).
2. Client opens the provider upload session for exactly that key and uploads.
   Chunks themselves create no object rows; the enforcement point is the
   storage service's final authorization probe, at completion (§8.4).
3. `usrs_complete_upload(reservation_id)` — **takes no client-supplied size or
   hash** (B3). The function reads the object's size from `storage.objects`
   server-side, moves the hold to `completing` (bytes stay counted, now at the
   observed size), writes the replica row as `uploaded-unverified`, and
   schedules verification (§8.6). The ledger is not touched here.
4. `usrs-verify` (Edge Function, service role) reads the object back, computes
   SHA-256 from its actual bytes, re-checks the object's server-observed size
   against the hold before converting it (defense in depth behind the §8.4
   gate), and on success creates or increments `usrs_objects` from the
   _verified_ hash, writes the version rows, sets the replica `verified` and
   converts the hold to `consumed`. On mismatch the object is quarantined
   (§8.6) — no ledger row, no dedupe candidate; the observed hash is kept only
   in the verification result (audit record).
5. `usrs_release_reservation(id)` on abort or failure.
6. `usrs_usage(owner_id)` returns the four budget lines; the dashboard displays
   **this** number, never a client-side sum.

**Abandoned reservations.** A reservation is ignored by `used` once `expires_at`
passes (2 h, renewable while an upload session is alive — §8.5), so a crashed
client cannot block a student for long, and a sweeper deletes expired rows
hourly and garbage-collects objects uploaded with a reservation that never
completed (older than 24 h, `ref_count = 0`). Reservations are therefore
_leases_, not locks.

**Concurrent uploads.** Two tabs or two devices reserving at once serialise on
the per-owner advisory lock, so neither can pass a stale `used` reading. Both
may upload in parallel once reserved; verification (§8.6) is the only place
bytes become permanent. Two devices uploading the _same_ content both reserve,
one verification creates the object row, the second increments `ref_count` and
refunds the difference. Concurrent renewals of the same lease serialise on the
same lock, and there is exactly one reservation row per
`(owner_id, storage_key)`, so a resumed upload revives its original hold
instead of double-counting (§8.5).

**Version accounting at verification.** A superseded hash adds bytes only if
its `(owner_id, hash)` row is new — established when the ledger row is created
from the verified hash (§8.6); eviction decrements `ref_count` and purges at
zero. This makes D5 exact rather than approximate (§6 item 4).

**Platform backstop.** The project storage quota and the per-bucket file-size
limit are the last line of defence. They should never fire, because the ledger
is predictive; if they do, the upload fails cleanly and the queue pauses.

### 8.3 Exhaustion behaviour

- At 90 % of the live budget: a warning with the breakdown (live / versions /
  trash / snapshots) and the two remedies that do not lose data: clear local
  cache, drop old versions.
- At the cap: **uploads pause (not fail)**, local work continues, queued
  intents persist, and the student is offered BYO or upgrade. Downloads and
  offline use are unaffected.
- Never: deleting a file to make room without asking; failing silently;
  reporting an unverified backup as safe.

### 8.4 Reservation-bound Storage access (B1, revised §18)

The reservation functions alone are advisory: nothing would stop a client from
calling Supabase's Storage API directly and skipping them. The enforcement
point is RLS on `storage.objects` itself — but only if the policy is written
against the storage service's **actual** authorization lifecycle, not an
assumed one. Revision 3's policy tested `(metadata->>'size')::bigint`;
revision 4 replaced that assumption with the verified lifecycle below.

**The verified authorization lifecycle.** Evidence: the storage service's
source at `master`, read 2026-11-19 — `src/storage/uploader.ts`,
`src/storage/database/pg.ts`, `src/storage/backend/adapter.ts`,
`src/http/routes/tus/lifecycle.ts` + `tus/index.ts`,
`migrations/tenant/0015-add-can-insert-object-function.sql` — plus Supabase
docs on access control, bucket file-size limits and Edge Function limits.
Hosted behaviour is _presumed_ to track that repo; the executable proof
against the live platform is the M1 reservation boundary test below, and the
source reading is not itself the proof.

- Upload authorization is not a SELECT-style check. The service performs a
  **probe INSERT**: a real row is inserted into `storage.objects` so the INSERT
  policy's `WITH CHECK` evaluates against it, and the surrounding transaction
  is then rolled back (`db.testPermission` throws a rollback sentinel after
  the probe; migration 0015 does the same in SQL via
  `RAISE sqlstate 'PT200'`). A policy violation fails the upload; a policy
  pass commits nothing.
- **Probe 1 — pre-upload, before any byte is stored.** The probe row's
  metadata is `{mimetype, contentLength, contentEncoding}`, where
  `contentLength` is the **client-declared** Content-Length (captured "for RLS
  metadata purposes" — source comment), and multipart lengths are explicitly
  not used ("cannot be trusted as file size" — source comment). **No `size`
  key exists at this probe.** Everything it offers is declared intent, never
  observation.
- **During transfer.** Binary bodies stream through a byte-counting proxy that
  aborts with `EntityTooLarge` past the platform ceiling — the bucket
  `file_size_limit` (50 MB per file on the hosted free plan); TUS chunk
  PATCHes write to the datastore with no `storage.objects` rows, capped by the
  same bucket limit. This ceiling is **not** the reservation; it bounds
  runaway transfers only.
- **Probe 2 — final, at completion.** Every upload route commits its row only
  through `completeUpload`, which re-runs the same authorization probe with
  `db.asCaller()` (caller policies apply) and the full backend metadata, whose
  `size` field is the **server-observed** byte count — from the backend write
  result (standard) or `headObject` of the finished upload (TUS). If this
  probe rejects, completion aborts and the service deletes that version's
  stored bytes (`ObjectAdminDelete`): no committed row, no stored bytes.

The four size levels, and what each may be used for:

| Level                         | Source                                                                             | Trustworthy?                                      | May be used for                                        |
| ----------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------ |
| Pre-upload declared size      | client `Content-Length` (probe 1 `contentLength`)                                  | **No — client-declared**                          | lease sizing; early rejection of obvious overruns only |
| Size enforced during transfer | bucket `file_size_limit` (byte-counting stream / TUS `maxSize`)                    | server-side, but a _ceiling_, not the reservation | aborting runaway transfers                             |
| Server-observed final size    | `metadata.size` from the backend at probe 2                                        | **Yes — server-observed**                         | the reservation gate at commit                         |
| Final quota accounting        | `usrs-verify` reads the bytes, hashes them, converts the hold at the observed size | server-observed + hash-verified                   | ledger, `usage`, billing truth                         |

**The policy.** Ownership and key binding are enforced at both probes; the
**size gate is enforced only at the final probe**, where `size` exists and is
server-observed:

```sql
create policy "usrs_files_insert_requires_reservation"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'usrs-files'
  and (storage.foldername(name))[1] = auth.uid()::text
  and usrs_reservation_covers(auth.uid(), name, metadata)
);
```

`usrs_reservation_covers(p_owner, p_key, p_metadata)` is a `SECURITY DEFINER`
function that is metadata-shape aware:

- **Probe-2 shape** (`p_metadata` carries `size`): `size` must parse as a
  non-negative integer — NULL, non-numeric or negative values **fail closed**
  (the insert is rejected; a cast error also aborts the insert, which is
  equally a rejection) — and an active, unexpired lease must exist for exactly
  `(p_owner, p_key)` with `bytes >= size`.
- **Probe-1 shape** (no `size` key): the same lease must exist for the key,
  and if the client-declared `contentLength` is present and parseable it must
  not exceed the lease — early rejection of obvious overruns, **never**
  treated as the object's size.

Consequences:

- **Uploads without a valid reservation are refused by the database**, not by
  client code — there is no client-side bypass at either probe.
- **A stored object cannot exceed its reservation.** A committed row passed
  probe 2, whose `size` is what the backend observed; a client that uploads
  N+1 bytes while declaring N fails at completion and the service deletes the
  stored bytes (proved by the boundary test below).
- **No client UPDATE on `usrs-files` objects** (objects are immutable; no
  in-place overwrites). DELETE is permitted only against a lease with
  `kind = 'purge'`, so purges are reservation-bound too. `usrs-verify` and the
  sweeper act with the service role and bypass RLS by design.
- **Defense in depth.** `usrs-verify` independently re-checks the object's
  server-observed size against the hold before converting it to `consumed`
  (§8.2 step 4), so a regression in the policy gate still cannot convert
  over-reserved bytes into ledger truth.
- **Transient bytes are possible — and bounded — and documented.**
  Enforcement is at commit, not mid-transfer: between reservation and
  completion a client can push up to the bucket `file_size_limit` of bytes
  (TUS parts, standard streams) that the final probe then rejects and
  deletes. No row commits and the bytes are removed, but _transient_ backend
  storage is not bounded by the reservation. This is recorded as a known
  limitation (§18), not hidden.
- **Fallback only if the boundary test fails.** If the M1 test proves the
  hosted platform does not re-probe at completion (a behavioural change from
  the reviewed source), the design falls back to a **trusted upload proxy**: an
  Edge Function streaming the upload, enforcing reserved bytes server-side
  during transfer and completing with the service role. Before relying on it,
  the platform's function limits must be validated against real 50 MB
  transfers (documented limits: 256 MB memory; 150 s wall clock free / 400 s
  paid; 2 s CPU; 150 s idle; no documented request-body cap). The proxy adds a
  byte-for-byte hop, a new failure point and weaker offline-first behaviour,
  so it is the documented contingency, never the design.

**Negative tests (M1).** Direct Storage uploads must be rejected when: no
reservation exists; the lease is bound to a different key; the lease is
expired; the key prefix is another user's — at probe 1, on both standard and
TUS paths. Also: DELETE without a `purge` lease is rejected; a client RPC
cannot move a reservation to `completing` or `consumed` itself; every rejection
is logged with uid, key and reason.

**Reservation boundary test (M1 — the proof the review asked for).** Reserve
N bytes for key K, then upload **N+1 bytes while declaring N**: (a) standard
binary body, (b) multipart form, (c) TUS with `Upload-Length: N`. For each
path: completion is rejected by the final probe; **no `storage.objects` row
for K commits**; the stored bytes are deleted (read-back misses); the hold is
never converted to `consumed`; `usrs_usage` equals the pre-test value. Mirror
test: declare N+10 and upload N (within the lease) → accepted — a declared
length must never block a legitimate upload. This test, executed against the
hosted platform, is the evidence gate for the final-probe design (§18).

### 8.5 Lease lifecycle (B2)

A Supabase TUS session may live up to 24 h; a fixed 2 h lease would expire under
a legitimate session. The lease is therefore renewable, and renewal is
server-authoritative:

- **Renewal triggers.** `expires_at` is extended to `now() + 2 h` by (a) every
  committed chunk — the adapter calls `usrs_renew_reservation` after each
  `putChunk` acknowledgment — (b) a heartbeat every 60 s while bytes are
  flowing without a recent chunk commit, and (c) `usrs_complete_upload`. An
  actively authorized, transferring upload therefore never loses its hold: the
  longest quiet gap the design permits is 2 h of total silence.
- **Renewal mechanics.** `usrs_renew_reservation(id)` is a conditional UPDATE
  under the per-owner advisory lock: it succeeds only while
  `state = 'active'` and `expires_at > now()`. Two concurrent renewals
  serialise; both simply set `expires_at = now() + 2 h` (extension is never
  additive, so a renewal loop cannot push the lease arbitrarily far ahead).
- **Revival after lapse.** There is exactly one reservation row per
  `(owner_id, storage_key)`. If a lease lapsed (client slept, tab frozen) and
  the client resumes within a **30-minute grace window**, reserving for the
  same key _revives the same row_ rather than creating a second — usage is
  counted once and double-charging is structurally impossible. Beyond the
  grace window the row is treated as abandoned (§8.2) and a fresh reservation
  is taken.
- **Session/lease interaction.** If renewal fails twice consecutively (for
  example a database blip), the adapter pauses that upload and re-reserves on
  resume with the same idempotency key; it never keeps transferring on a hold
  it cannot prove. A `completing`, `consumed` or `released` lease cannot be
  renewed.
- **Cleanup.** Unchanged from §8.2: expired leases stop counting immediately,
  rows are deleted hourly, never-completed objects are collected after 24 h.

**Tests (M1).** Fake-clock fixtures: a 24 h session with 60 s heartbeats never
loses its lease (`expires_at` is in the future at every check); heartbeats
stopped → the lease stops counting at TTL; resume inside the grace window →
row count for the key stays 1 and `used` never double-counts; two concurrent
renewals → single-extension semantics; renewal after `completing`/`consumed`/
`released` → rejected.

### 8.6 Content integrity and dedupe eligibility (B3)

Supabase Storage cannot compute SHA-256 server-side (capability matrix, §2), so
a client-declared hash can never be treated as proof of what was uploaded. Four
levels are kept strictly separate:

| Level                        | Source                                                        | May be used for                                                                    |
| ---------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **Declared** `declared_hash` | client (queue, reservation, path naming)                      | identity of _intent_: idempotency keys, object path, lease binding                 |
| **Observed** metadata        | `storage.objects` read server-side                            | authoritative size on disk; quota holds                                            |
| **Verified** `verified_hash` | `usrs-verify` computes SHA-256 from the object's actual bytes | the ledger (`usrs_objects.content_hash`), dedupe, version rows, replica `verified` |
| **Ledger** state             | derived only from verified hashes                             | billing, `usage`, dedupe eligibility                                               |

Rules:

- `usrs_complete_upload` accepts **only** the reservation id (§8.2 step 3); no
  SQL path writes `usrs_objects.content_hash` or a replica's `verified_hash`
  from a client parameter. The ledger row is created exclusively inside
  `usrs-verify`, from the hash it computed itself.
- A replica becomes `verified` only after verification; until then it is
  `uploaded-unverified` (§7.1). **How it was verified is recorded** in
  `Replica.verifiedBy` (§1.1) and the two methods are **different trust
  levels**. For the managed provider, `usrs-verify` computes the hash
  server-side from the stored bytes — independent of the client — and the
  replica is `verifiedBy: 'server-computed'`. For BYO providers, verification
  is a **client read-back**: the client re-reads the stored bytes and hashes
  them locally (`verifiedBy: 'client-read-back'`). That read-back proves the
  bytes the **client received** match the declared hash — it covers transit
  corruption, provider-side truncation and client pipeline bugs. It does
  **not** prove server-side integrity against a malicious client: nothing
  recomputes the hash on the server, so a client that skips the read-back,
  hashes what it sent instead of what it read, or simply asserts a hash is
  undetected. BYO-verified is therefore **client-attested** integrity —
  weaker than managed verification; UI and reports must distinguish the two
  and must never present a BYO replica's `verified` with the same weight as a
  `server-computed` one. What remains forbidden in both cases is _declaring_ a
  hash without reading bytes.
- **Mismatch = quarantine.** If the verified hash differs from the declared
  hash, the object is quarantined: replica `error: hash-mismatch`, no ledger
  row, hold released, object purged by the sweeper after 24 h, and the student
  sees a re-upload prompt. The declared hash influenced only the path, so a
  lying client can neither poison another file's dedupe nor reduce its own
  charge. The computed hash of the rejected content is retained **only** in
  the verification result (audit record) attached to the quarantined
  reservation — state, observed hash, timestamp, kept for diagnostics; a
  quarantined mismatch must never become a trusted ledger entry or a dedupe
  candidate.
- **Dedupe eligibility.** Only verified ledger rows participate: uploading
  content whose verified hash already exists adds 0 bytes and increments
  `ref_count`; claiming a hash that does not verify is quarantined like any
  mismatch. Two uploads with the same declared hash but different bytes never
  share a ledger row.
- **Storage copies.** Objects remain per-file (`<uid>/<fileId>/<hash>`);
  ledger-level dedupe is what accounting uses. Compacting duplicate storage
  objects is a later optimisation, never a correctness requirement.

**Tests (M1).** Upload bytes that differ from the declared hash → **no ledger
row is created and nothing becomes a dedupe candidate**; the observed hash is
recorded only in the verification result (audit record) on the quarantined
reservation; usage is unchanged by the quarantined bytes; the student is
prompted to re-upload. Two clients, same declared hash, different bytes → two
verified rows, both charged. Claiming an existing verified hash with genuinely
matching bytes → verification confirms and dedupes (0 new bytes). SQL
review/fixture: no table privilege or RPC lets a client write `usrs_objects`
or set `verified` directly, and no query path treats an audit record as a
ledger or dedupe source.

## 9. Security & privacy (brief §12 requirements — all mandatory)

| Requirement                   | Design response                                                                                                                                                                                                                                                                                                         |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Private buckets               | Single private bucket; no public object URLs ever                                                                                                                                                                                                                                                                       |
| Owner-scoped access           | Storage RLS: `bucket_id = 'usrs-files' AND (storage.foldername(name))[1] = auth.uid()::text` **and `usrs_reservation_covers(auth.uid(), name, metadata)`** — uploads require a live owner-bound lease, with the size gate at the final probe (B1, §8.4, §18); registry tables RLS `owner_id = (select auth.uid())` (C5) |
| Short-lived signed URLs       | ≤ 15 min TTL, created on demand per replica read; never persisted                                                                                                                                                                                                                                                       |
| Encryption in transit/at rest | TLS + provider-managed at-rest encryption (Supabase/Drive/OneDrive all provide this)                                                                                                                                                                                                                                    |
| E2E encryption                | **Deferred by D4 (2026-11-18)** — not a P1–P5 goal. No key management may be introduced incidentally by any phase. When it is revisited, key recovery is designed first (recovery code plus second device), per brief §12                                                                                               |
| Minimal OAuth scopes          | BYO adapters request `drive.file` (Drive) / `Files.ReadWrite` (OneDrive) — app-created files only; documented per adapter                                                                                                                                                                                               |
| Explicit provider disconnect  | Disconnect = revoke token + user choice: leave copies (default) or purge app-created files (counted and confirmed first)                                                                                                                                                                                                |
| Account deletion / export     | Deletion = purge bucket prefix + registry rows + snapshots (30-day grace); export = existing ZIP + cloud metadata JSON                                                                                                                                                                                                  |
| No credentials in logs        | Tokens stay in provider SDK memory; queue records hold no tokens; dist secret-scan gate already in CI [V]                                                                                                                                                                                                               |

### 9.1 R2 authorization and signing (C4 — P5 only)

R2 is the proposed independent destination (D3). It must never be reachable with
credentials held by the browser.

- **Signing service**: one Supabase Edge Function, `usrs-sign`, authenticated by
  the student's Supabase JWT. It resolves `auth.uid()` server-side, validates
  that the requested key starts with `<uid>/` and matches
  `/<fileId>/<sha256>`, checks the requested operation and declared size against
  `usrs_usage`/the reservation, and returns either:
  - a presigned **PUT** (TTL ≤ 15 min) or **GET** (TTL ≤ 5 min), scoped to that
    single key and method, or
  - a Worker-proxied streaming URL when the object exceeds what a presigned
    single request can safely cover.
- **Credentials**: R2 access keys live only in the function's environment
  (server-side). They are never in `VITE_*`, never in the client bundle, never
  in a queue record. The existing dist secret-scan gate becomes the regression
  test.
- **No listing from the browser**: enumeration always goes through the registry
  (`usrs_replicas`), so a leaked URL reveals nothing about other files.
- **Rate limiting and audit**: per-user request limits; each signing decision is
  logged with uid, key, operation, declared bytes and outcome.
- **Revocation**: rotating the R2 key requires no client release; in-flight
  presigned URLs expire on their own within the TTL.

_Alternatives considered:_ a Worker that proxies every byte (simpler
authorization, but all traffic and cost flow through it); long-lived presigned
URLs (rejected — a copied URL would outlive the session); R2 keys in the browser
(rejected outright); mirroring through the Supabase bucket (rejected — it
destroys the independence that D3 exists to provide).

## 10. Student scenarios (brief §13) — design-level answers

| Scenario                                                                | What happens                                                                                                                                                                                                                                         | Recoverable? |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ |
| Browser data cleared                                                    | local replicas gone; cloud registry + objects remain; sign-in restores metadata, bytes re-download on demand (pinned first)                                                                                                                          | yes          |
| Browser storage partially cleared (IndexedDB only)                      | upload **intents** survive (§7.2); transfers restart with the same idempotency key; no duplicate objects; UI shows "re-uploading after interruption"                                                                                                 | yes          |
| Browser storage partially cleared (localStorage only)                   | boot scan lists local blobs as `orphan-local`; nothing is deleted or uploaded; adoption is offered (§7.3)                                                                                                                                            | yes          |
| A local file exceeds the managed-cloud cap                              | stays usable locally, labelled `managed-limit`, uploadable to BYO; never truncated or silently skipped (§1.3)                                                                                                                                        | yes          |
| Opening an older app build after USRS has run                           | materials list works unchanged; the USRS key is invisible to it and preserved; reconciliation restores status on return (C1)                                                                                                                         | yes          |
| Guest data migrated into an account                                     | files copied and checksum-verified before guest copies are retired; interrupted runs resume (C2)                                                                                                                                                     | yes          |
| Device lost / changed                                                   | same as above from the new device; pinned set re-materialises                                                                                                                                                                                        | yes          |
| No internet for days                                                    | full offline feature set; file ops queue; versions/replicas reconcile on reconnect                                                                                                                                                                   | yes          |
| Local storage full                                                      | eviction of unpinned caches (never remote); pinned files preserved; dashboard warns                                                                                                                                                                  | yes          |
| Cloud quota exhausted                                                   | uploads pause with clear status; downloads/offline unaffected                                                                                                                                                                                        | yes          |
| Provider unavailable                                                    | files with remaining replicas still open; queue retries; status shows which location failed                                                                                                                                                          | yes          |
| Upload interrupted                                                      | resume/restart via idempotent queue; verification gate                                                                                                                                                                                               | yes          |
| Reservation lapses during a long upload session                         | lease renews on every committed chunk and heartbeat; resume inside the grace window revives the same row; no double-counting (§8.5)                                                                                                                  | yes          |
| Upload claims a checksum it did not produce (lying or tampering client) | server-side verification computes the real hash; mismatch ⇒ quarantined and purged with **no ledger row and no dedupe** — the observed hash is kept only in the verification result (audit record); never charged less, never deduped falsely (§8.6) | yes          |
| Accidental deletion                                                     | 30-day trash; restore returns file + metadata                                                                                                                                                                                                        | yes          |
| Wrong deletion synced everywhere                                        | trash window is server-side: versions survive the sync                                                                                                                                                                                               | yes          |
| Account deleted                                                         | 30-day grace then full purge; export beforehand is always available                                                                                                                                                                                  | by design    |
| Provider disconnected                                                   | default: copies stay in that provider; explicit purge option with counts                                                                                                                                                                             | user choice  |
| Two devices edit offline                                                | structured data: unchanged (existing reconciliation); **files are content-addressed** — concurrent uploads create two versions, both recoverable (no silent loss)                                                                                    | yes          |
| Local DB corrupted                                                      | cloud registry is authoritative for metadata; local bytes re-verified by checksum on access                                                                                                                                                          | yes          |
| Wants to export everything                                              | ZIP v1 (preserved) + metadata JSON; BYO copies remain student-owned                                                                                                                                                                                  | yes          |
| Wants to migrate providers                                              | replica-set model: add new provider, copy, verify, retire old — per file, verifiable                                                                                                                                                                 | yes          |

## 11. Phased implementation plan (proposal — each phase needs approval)

| Phase                       | Delivers                                                                                                                                                                                                                                                                                      | Preserves                                                                          |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| **P1 — Foundation**         | provider interface (§2) with upload sessions; Supabase adapter; registry + object ledger + reservation tables and their enforcement functions; durable-intent queue with reconstruction/loss recovery (§7); upload/download/verify behind a flag; sibling USRS metadata key (no v3 migration) | ZIP export/import unchanged; structured sync unchanged; offline behavior unchanged |
| **P2 — Policy & dashboard** | smart policy + pinning; eviction; storage dashboard (four budget lines, pending, failed, last-verified backup)                                                                                                                                                                                | P1 behavior when untouched                                                         |
| **P3 — Protection**         | versioning with exact ledger accounting (K=3); 30-day trash (server-enforced); daily snapshots with declared coverage and three restore modes (§6)                                                                                                                                            | snapshot restore reuses validated import path                                      |
| **P4 — BYO cloud**          | Drive + OneDrive adapters with real capability declarations; OAuth consent flows; disconnect flows                                                                                                                                                                                            | managed provider unchanged                                                         |
| **P5 — Resilience**         | independent backup destination on R2 with the signing service (§9.1, C4); provider migration tooling                                                                                                                                                                                          | all previous phases                                                                |

Data migration: **no envelope version bump and no in-place rewrite** (C1).
USRS adds the sibling key `studydesk.materials.usrs`; existing files acquire a
USRS record lazily through reconciliation (§7.3), so there is no bulk migration
to fail halfway. Rollback is deleting the sibling key — v1 materials, the ZIP v1
format and the sync path are untouched either way. Guest→account migration gains
a file phase inside the existing merge path (C2).

## 12. Decisions

Recommendations are research-backed (see §15). **All nine decisions below were
ruled on by the product owner on 2026-11-18**; the ruling is recorded verbatim
in §12.1. A ruling is _not_ approval to implement — M1 still requires its own
sign-off (§14).

| ID  | Decision                                             | Recommendation                                                                                             | Product-owner ruling                                                                             |
| --- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| D1  | Free cloud allowance size                            | **500 MB live content**, whole-bucket design: 1 GB bucket hard cap, 250 MB versions, 200 MB snapshots (§8) | **Agreed provisionally**, subject to cost validation                                             |
| D2  | Where daily snapshots live                           | **Supabase `usrs_backups`**, gzip, 7 daily + 4 weekly, 200 MB budget                                       | **Agreed**, provided snapshots are explicitly documented as _non-independent_ backups            |
| D3  | Independent backup destination                       | **Cloudflare R2 in P5** ($0 ≤10 GB, no egress); BYO mirror as a later opt-in                               | **Agreed** as the proposed destination                                                           |
| D4  | E2E encryption timing                                | defer; design key-recovery first                                                                           | **Deferred** until key recovery and multi-device implications are designed                       |
| D5  | Version retention (K per file)                       | **K=3 + 2× per-file byte cap**                                                                             | **Agreed provisionally**, subject to storage-cost validation                                     |
| D6  | Structured-data merge strategies beyond document-LWW | separate initiative after USRS P1                                                                          | **Split out** — remains a separate architectural initiative                                      |
| D7  | Confirm 30-day trash window                          | yes — matches Notion/Drive/OneDrive                                                                        | **Agreed**                                                                                       |
| D8  | Free-tier recovery policy                            | trash, versions and snapshots stay free; never gate recovery behind payment                                | **Agreed — binding principle**: recovery and export of existing student data are never paywalled |
| D9  | Upload cap above 50 MB on free tier                  | keep 50 MB; route larger files to BYO destinations                                                         | **Agreed provisionally**, subject to provider and student-needs research                         |

### 12.1 Decision log — product owner, 2026-11-18

Recorded verbatim, with what each condition requires before it stops being
provisional.

- **D1 — "Provisionally agree with 500 MB, subject to cost validation."**
  Validation input already exists: the cost model (provider research §7) prices
  Light/Typical/Heavy profiles and shows 500 MB live + 250 MB versions + 200 MB
  snapshots fits inside the free 1 GB bucket. What would change the number is
  _observed_ usage, not further modelling: if real student libraries exceed
  ~500 MB before the first semester ends, the choice is BYO/R2 overflow (free at
  this scale) or Supabase Pro at $25/mo — not a smaller free tier.
- **D2 — "Agree with Supabase snapshots, provided they are explicitly
  documented as non-independent backups."** Satisfied in three places: §0
  invariant 3 ("sync ≠ backup"), §6 item 3 ("snapshots in the same Supabase
  project are not an independent backup"), and §9's dashboard reporting
  requirement. Treated as a **release gate for P3**: the snapshot UI must not
  carry a backup badge that implies independence.
- **D3 — "Agree with Cloudflare R2 as the proposed independent backup
  destination."** Stays a _proposal_ inside P5; P5 does not start until the
  provider account, presigning path (Edge Function or Worker) and the
  "independently backed up" wording are specified.
- **D4 — "Defer end-to-end encryption until key recovery and multi-device
  implications are properly designed."** Recorded as an explicit non-goal for
  P1–P5. No key management is to be introduced incidentally by any phase.
- **D5 — "Provisionally agree with three retained versions, subject to
  storage-cost validation."** The 2× per-file byte cap is the safety valve: even
  without further validation, version storage cannot exceed twice a file's size.
  Validation = confirming that in the cost model (provider research §7).
- **D6 — "Keep structured-data conflict resolution as a separate architectural
  initiative."** USRS must not change `study_records`, the outbox, or merge
  semantics. Recorded as a boundary on every phase, not a backlog item inside
  USRS.
- **D7 — "Agree with a 30-day recovery window."** Fixed product promise;
  changing it is a product decision, not a configuration toggle.
- **D8 — "YES. Recovery and export of existing student data must never be
  paywalled."** Binding. Consequences: trash, versions, snapshots and ZIP export
  are available on the free tier; any future paid tier sells _capacity_
  (storage, versions beyond K, BYO conveniences), never access to existing data.
  This is a constraint on monetisation design, not just on USRS.
- **D9 — "Provisionally agree with the 50 MB per-file limit, subject to provider
  and student-needs research."** Both reports are now in the repository and both
  bear on it: 50 MB is the Supabase **free-plan** platform ceiling (provider
  research §1.1), while BYO destinations allow far larger files (Drive resumable
  sessions; OneDrive upload sessions — provider research §4.3, §5.1) and
  competitor file caps range from 5 MB (Obsidian Standard) to 200 MB (Obsidian
  Plus) (research §1.6). The provisional cap is therefore _platform-bound, not
  product-chosen_; the open sub-question is whether BYO uploads above 50 MB
  should be allowed in P4. The decision is now expressed in bytes per §1.3:
  managed cap 50,000,000 B, local ingest 52,428,800 B (50 MiB). D9 governs the
  _managed_ cap only; it never constrains local files or BYO destinations.

## 13. Risks & trade-offs

| Risk                                                                       | Mitigation                                                                                                                                                                                |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| IndexedDB eviction (browsers may evict under pressure)                     | `navigator.storage.persist()` requested and its result surfaced; the queue is derived, so eviction costs only progress; pinned files re-download; verification repairs `missing` replicas |
| localStorage eviction or clearing                                          | intent also lives in the cloud registry; the boot orphan scan re-adopts blobs; nothing is auto-deleted (§7.3)                                                                             |
| MB vs MiB ambiguity in provider limits                                     | every limit is bytes; the managed cap takes the conservative reading; an M1 boundary test records the observed platform value (§1.3)                                                      |
| Reservation leaks or concurrent overshoot                                  | 2 h leases that stop counting at expiry; per-owner advisory lock; completion is the only commit point; sweeper purges unreferenced objects (§8.2)                                         |
| Downgrade to an older app build                                            | sibling keys and distinct format strings; no envelope bump; verified against the deployed parser (C1)                                                                                     |
| Restore overwrites live data                                               | merge is the default; full restore requires a pre-restore safety snapshot plus staging validation (§6 item 5)                                                                             |
| localStorage metadata growth (replica sets)                                | envelope stays small: metadata rows only, no hashes-of-hashes bloat; cap tracked replicas per file                                                                                        |
| Cost creep from versioning                                                 | K=3 + 2× byte cap; content-hash dedupe; whole-bucket quota accounting (§8)                                                                                                                |
| Quota exhausted by history, not by content (Obsidian's documented failure) | versions and snapshots are trimmed automatically and shown in the dashboard _before_ the wall; uploads pause, they do not fail                                                            |
| Same-project snapshots mistaken for a backup                               | dashboard wording states the protection boundary; manual ZIP labelled as the independent copy until D3                                                                                    |
| OAuth scope mistakes on BYO                                                | `drive.file`-class scopes only; adapter capability table reviewed before P4                                                                                                               |
| Pipeline bugs corrupt bytes                                                | checksum verify on every transfer; server-side immutable hash-path objects; no in-place overwrites                                                                                        |
| Silent regression of offline behaviour (reported in competitor changelogs) | CI test boots the built app with the network blocked and asserts all ten collections render                                                                                               |
| Migration damages trust (competitor precedent)                             | additive-only envelopes, v1 ZIP always importable, documented rollback                                                                                                                    |
| Feature-flag drift                                                         | P1 ships dark (no UI exposure) until P2 dashboard makes status visible                                                                                                                    |

## 14. First implementation milestone (for approval — not authorized)

**Proposed Milestone USRS-M1** = Phase 1 Foundation, scoped as:

1. `StorageProvider` + `ProviderCapabilities` (§2) and the `SupabaseStorageAdapter`
   with upload sessions, progress reporting, retry/backoff, reconciliation and
   auth-expiry handling
2. Registry, object ledger and reservation tables with RLS (reservation-bound
   Storage policies, §8.4), plus the
   `reserve`/`renew`/`complete`/`release`/`usage` functions (SQL migration file;
   dashboard-applied and separately approved per brief §21)
3. Durable intent + derived queue + boot recovery and orphan scan (§7.2–§7.3)
4. Sibling USRS metadata key — **no v3 migration** (C1)
5. Upload/download path with server-side verification (`usrs-verify`, §8.6)
   behind a feature flag; manual per-file actions
   only (no policy automation yet)
6. Tests: adapter contract across the capability matrix; quota concurrency and
   reservation expiry; RLS negative tests (reservation-less, key-mismatched,
   expired, oversize and cross-owner uploads rejected) on standard and TUS
   paths; the **reservation boundary test** (§8.4 — N+1 bytes stored against an
   N-byte reservation while declaring N, both paths: no committed row, no
   stored bytes, usage unchanged); lease renewal across a 24 h session;
   lying-client and tampered-content verification fixtures (mismatch ⇒ no
   ledger row, audit-only observed hash); BYO read-back fixtures incl. the
   `verifiedBy` trust distinction (§8.6); IndexedDB/localStorage loss
   scenarios; the size boundary; downgrade against the deployed parser;
   offline boot; ZIP regression
7. ZIP export/import untouched and regression-tested

M1 explicitly excludes: smart policy, dashboard, versions, trash, snapshots,
BYO providers and R2 (Phases 2–5). Structured-data sync code is untouched.
The acceptance criteria that gate M1 are listed per revision in §16 and §17.

**Approval still required on: the architecture in §1–§11 and milestone M1
(§14).** The research reports have been reviewed and decisions D1–D9 ruled on
(§12.1); those rulings are _not_ authorisation to implement. On approval,
implementation proceeds phase by phase with its own PRs and production-change
checklist (SQL migration and any Supabase dashboard change require separate
explicit approval). Until then: no schema migration, no bucket, no new
dependency, no change to sync or backup code.

**Staging boundary:** if M1 is approved, implement and validate it only in a
dedicated non-production Supabase staging project. Production remains untouched
until a separate, explicit production approval. Record the migration review and
hosted authorization-test evidence before any promotion. This boundary does not
authorize applying an existing draft migration.

## 15. Research inputs and what changed in this draft

Two research reports feed this specification:
[`competitor-and-student-needs.md`](../research/competitor-and-student-needs.md)
and
[`storage-providers-and-costs.md`](../research/storage-providers-and-costs.md).
Seven changes came out of them.

1. **Quota is whole-bucket, not per-feature (§8).** Supabase Free is 1 GB with a
   50 MB per-file cap and the next step is $25/mo. Obsidian's best-documented
   complaint is quota exhaustion caused by version history, which stops sync
   entirely. So versions and snapshots get explicit budgets _inside_ the same
   1 GB, with automatic trimming, and uploads pause rather than fail.
2. **Free allowance set at 500 MB live content (§8, D1).** Benchmarked against
   Zotero (300 MB free file storage, paid from $20/yr) and Obsidian (1 GB on a
   $4/mo paid tier). Slightly more generous than Zotero, well inside the free
   platform, and honest about the constraint.
3. **Version retention reduced to K=3 with a 2× byte cap (D5).** The cost model
   assumes ~2× overhead; K=5 on frequently-edited files breaks that assumption
   without user benefit for binary course materials.
4. **30-day trash confirmed (D7).** Notion (30 days on every plan), Google Drive
   (30 days since 2020) and OneDrive (~30 days) converge on the same window.
   Matching it means no explanation is needed and no surprise at day 31.
5. **Pending-work visibility promoted to a hard requirement (§7).** Todoist's
   own documentation warns that offline changes are _deleted_ if the app closes
   before syncing; OneNote users are told never to sign out because it clears
   the cache. The durable _intent_ must therefore be visible ("N files waiting"),
   and clearing local data must never be a step in a normal flow.
6. **Snapshot-layer honesty (§6, D2).** Same-project backups do not survive
   project loss. The dashboard must distinguish "backed up" (device loss / user
   error) from "independently backed up" (ZIP / R2) instead of showing one
   green tick — directly implementing the brief's §9.3 prohibition on unverified
   backup claims.
7. **Recovery is never the paid feature (D8), and migrations are additive.**
   Todoist puts backups behind Pro; Evernote's free tier eroded to 50 notes;
   MyStudyLife and Logseq lost trust in data-touching redesigns. StudyDesk's
   counter-position: free recovery, additive migrations, v1 ZIP forever.

## 16. Revision record — 2026-11-19 (R1–R6, C1–C4)

This section answers the six review issues and the four follow-up
clarifications. Each entry states the problem, the chosen design (with the
normative section), the alternatives rejected, the failure behaviour, and the
acceptance criteria. **Nothing here authorises implementation:** M1 remains
unapproved, and P2–P5 remain proposals.

### R1 — Transfer queue durability

**Problem.** The draft treated the IndexedDB queue as crash-safe, but IndexedDB
is itself evictable and clearable, and `localStorage` metadata can be cleared
independently. A design whose correctness depends on one local store cannot
honestly promise recovery, and "backed up" could be shown for a transfer that
was never verified.

**Chosen design (normative: §7, §4).** Intent is separated from progress.
`desiredState` is written before bytes move and is authoritative in
`usrs_files.desired_state` once the file has ever reached the registry; the
queue holds only progress and may be discarded at any time. Boot runs a
deterministic reconstruction from the state diff (§7.2), a registry pull, and an
orphan scan of the blob store (§7.3), in that order, with nothing deleted
automatically. Replica states are fixed at ten values (§7.1); only `verified` —
after a SHA-256 comparison — may be rendered as backed up, and providers without
native SHA-256 must complete a range/full verification first.

**Alternatives considered.** Queue in `localStorage` (5 MB cap, whole-document
rewrites, cannot hold chunk state); write-ahead log on the same medium (same
eviction risk, reconciliation still required); server-orchestrated pulls
(contradicts the no-backend constraint); no local queue at all, rebuild from the
registry every boot (correct but unusable offline).

**Failure behaviour.** Queue lost → transfers restart from the last
provider-confirmed offset, same idempotency key, no duplicate object.
Metadata key lost → orphan scan lists blobs for adoption; no upload, no delete.
Both lost → device data is gone, registry still restores cloud files on sign-in,
and no never-uploaded file was ever labelled safe. Corrupt key → preserved as
`studydesk.materials.usrs.recovery` (existing outbox pattern).

**Acceptance criteria (gate M1).** Killing the tab at any point and reopening
reaches `verified` without user action beyond being online, with no duplicate
objects after a prefix listing. Deleting only the queue re-enqueues each
outstanding item exactly once. Deleting only `localStorage` yields one
`orphan-local` entry per blob and zero deletions. A corrupt key leaves a
`.recovery` copy. A state→label table test proves no non-`verified` state can
render as backed up.

### R2 — File-size semantics

**Problem.** The application enforces 50 MiB (`MAX_MATERIAL_SIZE_BYTES =
52,428,800`), Supabase documents 50 MB without byte semantics, the ZIP limit is
512 MiB, and the draft used "50 MB" loosely. A file could pass the local check
and be refused by the platform at the boundary, after a promise of upload.

**Chosen design (normative: §1.3).** Three explicitly named byte constants:
local ingest 52,428,800; managed-cloud object 50,000,000 (conservative reading,
verified empirically in M1); archive 536,870,912. A file in the 50,000,000–
52,428,800 band is a valid local file that is `managed-limit` for the managed
provider and may go to a BYO provider that declares a higher cap. BYO caps are
adapter-declared, never hardcoded. Chunk sizes are provider capabilities.
Accounting is in decimal MB (matching provider pricing); local ingest keeps its
MiB constant for compatibility; the UI formats from bytes and exposes exact
bytes in diagnostics.

**Alternatives considered.** Raise the local limit to 50,000,000 (a regression
for local users); treat 50 MB as 50 MiB (risks server rejection at the boundary);
one uniform cap for all destinations (hides what local/BYO can do); automatic
downscaling (silently alters a student's document — rejected outright).

**Failure behaviour.** Pre-flight refusal for managed uploads in the gap, with
an exact message and no queue entry. A platform rejection despite the client
check yields `error` with `reason='platform-limit'`, bytes still local, and two
offered remedies (keep local, connect BYO).

**Acceptance criteria (gate M1).** Unit test pins all three constants. A
50,000,001-byte file is never queued for the managed provider. Exactly
50,000,000 bytes succeeds on the free tier, or the observed platform limit is
recorded and the constant updated with a test. No comparison parses a display
string. A BYO adapter whose declared cap is lower refuses before any byte moves.

### R3 — Server-side quota enforcement

**Problem.** Client-side accounting cannot prevent two devices from overshooting,
cannot account for versions, trash and snapshots inside one bucket, and cannot
survive abandoned uploads. A bucket limit alone is retrospective: it blocks work
without explaining it.

**Chosen design (normative: §8.2).** A content ledger plus time-boxed
reservations, enforced in `SECURITY DEFINER` functions that take the owner from
`auth.uid()`: `reserve → upload → complete → (release)`, with `usage` as the only
number the UI displays. Reservations are leases (2 h) that stop counting at
expiry and are swept hourly, with unreferenced objects garbage-collected after
24 h. A per-owner advisory lock serialises concurrent reservations. Completion
dedupes by content hash through `ref_count`, so identical bytes are charged once
and eviction refunds exactly once. Platform quota and per-bucket size limit are
the backstop, not the mechanism.

**Alternatives considered.** Client-side accounting plus bucket limit (the
status quo the review rejected); summing `storage.objects` per request (no
reservation, race-prone, does not model dedupe or versions); RLS subquery
enforcement on every chunk (expensive, and TUS finalises server-side anyway);
global pessimistic locking across owners (deadlock risk for no gain).

**Failure behaviour.** Crashed client → reservation expires, no permanent
blockage. Overshoot attempt → completion detects `used > allowance`, marks
`error: quota-exceeded`, and the object is purged by the sweeper after 24 h
rather than left as untracked bytes. Platform hard stop → upload fails cleanly,
queue pauses, local data untouched. Function or database outage → uploads pause;
there is no client-side bypass.

**Acceptance criteria (gate M1).** Two parallel uploads against a residual
allowance admit exactly one reservation and refuse the other structurally. A
short-TTL test shows allowance returning after expiry with no residue.
Re-uploading identical content adds zero bytes and one `ref_count`. Deleting one
of two files sharing content reclaims nothing; deleting both reclaims once.
Version eviction leaves at most three versions and at most 2× the current file
size. No UI value for "used" is computed on the client.

### R4 — Metadata consistency

**Problem.** Three stores describe materials: the v1 metadata synced through
`study_records`, a proposed v3 envelope, and the new registry. Without an
authority rule, a rename and a replica change can diverge, and — verified — the
deployed build treats any envelope with `v !== 1` as empty and would overwrite
it, destroying USRS fields.

**Chosen design (normative: §1.2, §7.3).** No envelope bump. User-facing
attributes stay in `studydesk.materials.metadata` v1 on the unchanged
`materials_metadata` sync path; physical facts live in the registry; the sibling
key `studydesk.materials.usrs` is a disposable local cache. `fileId` is the
existing `blobId`, so existing files need no rewrite. Reconciliation is lazy,
idempotent and ordered: union by fileId, registry wins for physical facts, v1
wins for name/folder/kind. D6 is enforced structurally: USRS never writes
`study_records`, never touches the outbox, and never changes the
`materials_metadata` payload.

**Alternatives considered.** Envelope v3 (rejected on the verified downgrade
hazard); move materials into the registry (breaks D6, offline creation, old
builds and ZIP v1); registry as a cache of v1 (loses physical truth when a device
dies before syncing); per-file sidecars in IndexedDB (not queryable, lost with
the database, not cloud-authoritative).

**Failure behaviour.** Older build used after USRS → list works, USRS key
untouched, reconciliation restores status on return; a rename made there wins
for name only. USRS key missing → rebuilt online; offline shows `unknown` with
no false claims. v1 row without bytes → opens from cloud. Bytes without v1 row →
`orphan-local`, retained.

**Acceptance criteria (gate M1).** A fixture running the **deployed** materials
parser over USRS-written state returns an identical object (text diff empty).
Reconciliation run twice performs writes only on the first pass. Offline with
the sibling key deleted shows `unknown` statuses and deletes nothing. Existing
`materials_metadata` sync tests pass unchanged. A material deleted in an older
build reappears as trash/orphan with its bytes intact.

### R5 — Snapshot completeness and restore

**Problem.** The draft's inventory ("ten collections + materials metadata")
omitted the exam timetable, timer, USRS metadata, the seed preference, and said
nothing about attachment bytes — producing restores that are silently partial.

**Chosen design (normative: §6 items 3–5).** A declared coverage list with a
reason for every exclusion, guarded by a CI test against `BACKUP_KEYS`. Snapshots
store structure plus a file inventory (hashes), never attachment bytes, and say
so in the UI; a file whose bytes have no surviving copy is labelled
`unrecoverable-bytes`. Three restore modes: merge (default, existing
`importBackup` semantics), selective (staged then committed, untouched
categories byte-compared), and full (pre-restore safety snapshot, staged
validation, reversible). All modes reuse `parseArchive` + `backup.ts`; USRS adds
only staging and the full-swap wrapper.

**Alternatives considered.** Snapshot attachment bytes too (would consume the
budget and inflate the free tier to uselessness); incremental snapshots
(deferred: complexity without benefit at these sizes); a USRS-specific restore
implementation (duplicate validation is how integrity bugs ship); full restore as
the only mode (destructive by default).

**Failure behaviour.** Any unreadable key fails the whole snapshot and keeps the
previous one; the dashboard shows the last _successful_ time. Mid-restore
failure discards staging and leaves live data untouched. A newer snapshot schema
is refused with a clear message rather than partially applied. Budget pressure
trims the oldest snapshot, never the newest.

**Acceptance criteria (gate P3).** The coverage test fails if a new key is added
to `KEYS` without being classified. Existing backup tests pass against a
USRS-produced snapshot. Selective restore of one category leaves every other key
byte-identical. Full restore writes a safety snapshot first and can be undone
with it. Restoring a three-file workspace fetches zero attachment bytes until a
file is opened.

### R6 — Provider interface

**Problem.** The first interface assumed uniform `put/get/verify/quota` with an
optional soft delete. It could not express resumable sessions, provider-declared
chunk rules, checksum variance, listing ability, or token expiry — so those
differences would have leaked into the UI or been papered over.

**Chosen design (normative: §2).** A capability-declared, session-based
interface: `ProviderCapabilities` as data, `UploadSession` with
provider-confirmed `bytesCommitted`, `reconcile(cursor)`,
`getMetadata`/`readRange` for verification, capability-gated `softDelete`, and
explicit `auth` state with `refreshAuth`. A matrix documents the three providers'
actual differences (chunk sizes, TTLs, checksum kinds, trash windows). No
capability-specific branching exists above the adapter.

**Alternatives considered.** One-shot `put` (fails a 40 MB upload on campus
Wi-Fi); lowest-common-denominator interface (wastes provider strengths, forces
full re-listing); provider-specific interfaces behind a facade (leaks into
policy and UI); client-side S3 SDK everywhere (secrets in the browser, scope
mismatches).

**Failure behaviour.** Token expiry mid-upload abandons the session, pauses only
that provider, and resumes from the confirmed offset after re-auth. 429/5xx
backs off with jitter and keeps the queue. Non-SHA-256 checksums leave the
replica `uploaded-unverified` until verified locally. No listing capability
falls back to bounded per-ref metadata checks. No trash capability means
`purge-pending` is visible until an explicit purge succeeds.

**Acceptance criteria (gate P1 for the Supabase adapter; gate P4 for BYO).** The
same contract suite passes against a fake provider in every capability
combination. Interrupting at 50 % transfers only the remainder when resumable.
An expired token produces one re-auth prompt and no duplicate object. A provider
without native trash cannot reach `purged` without an explicit purge call. The
UI renders identically for two adapters with different capabilities.

### C1 — Older application-version compatibility

**Problem.** Deployed builds read only `v === 1` materials and ignore unknown
versions without warning (`materials.ts` L38); the shared migrator has no
downgrade guard (`usePersistentState.ts` L51–57). Any new format inside an
existing key can be silently destroyed.

**Chosen design.** New data never reuses an existing key or an existing format
string: USRS metadata goes in a sibling key, snapshots use
`format: 'studydesk-snapshot'`, ZIP stays `studydesk-archive` v1. Envelopes are
never bumped. Unknown keys and unknown fields are preserved untouched.

**Alternatives considered.** Bump to v3 and teach old builds to refuse (cannot
change already-deployed clients); dual-write both formats (two sources of truth);
downgrade detection at boot (a warning does not prevent the overwrite).

**Failure behaviour.** An older build sees exactly today's data and cannot
corrupt USRS fields; the reverse direction (new build reading an old profile) is
the normal read-through path.

**Acceptance criteria.** A downgrade fixture proves the deployed parser produces
an identical object and that a subsequent old-build save leaves the USRS key
byte-identical. ZIP v1 round-trips in both directions. A snapshot file is
rejected by the ZIP importer with a clear format message, not a partial parse.

### C2 — Guest-to-account file migration

**Problem.** Guest data uses unscoped keys and the `studydesk-materials`
database; an account uses `studydesk.profile.<id>.*` keys and a per-profile
database. Files must move without duplication, without loss, and without
destroying the guest copy before the account copy is proven.

**Chosen design.** The existing guest merge path gains a file phase: enumerate
guest blobs, ensure a USRS record per `fileId`, copy bytes into the profile
database, verify by SHA-256, then mark the guest copy `migrated-to-profile`
instead of deleting it. A `fileId` collision with a different hash keeps both
(the incoming file gets a new id). The whole phase is idempotent and resumable.

**Alternatives considered.** Delete-then-copy (data loss on interruption);
re-id every file (breaks existing references and ZIP round-trips); leave files in
the guest database and proxy reads (two lifetimes to maintain, breaks sign-out).

**Failure behaviour.** Interruption resumes from the first unverified file;
partial copies fail checksum and are retried; guest bytes are never removed
automatically, and the user is told they can reclaim the space after verification.

**Acceptance criteria (gate M1).** Migrating three files with one conflicting id
yields four files in the profile, three intact guest blobs, and a second run that
writes nothing. A forced failure mid-copy leaves both sides intact and resumable.

### C3 — Exact version-storage accounting

**Problem.** "K=3 and 2× overhead" is a policy, not an accounting rule. Without
one, the dashboard's numbers and the provider's bill can disagree, and dedupe can
silently double-charge or under-charge.

**Chosen design (normative: §6 item 4).** Bytes are counted per distinct content
per owner through `usrs_objects(owner, content_hash, bytes, ref_count)`; the
current content is a field on the file, not a version row; versions hold only
superseded hashes; shared content is counted once; trash counts until purge;
snapshots count by compressed size. Eviction decrements `ref_count` and purges at
zero.

**Alternatives considered.** Count per version row (double-charges shared
content, contradicts dedupe); count per file (ignores versions entirely);
approximate by file-size multiples (unverifiable, and the dashboard would lie).

**Failure behaviour.** A missed decrement leaves usage too high (safe direction:
blocks uploads early rather than overshooting); a missed increment is caught by
the reconciliation job that replays object references against `ref_count` nightly.

**Acceptance criteria (gate P3).** A property test over random create / replace /
evict / trash / purge sequences asserts `usage == Σ bytes of distinct referenced
hashes`. A hash shared by a live file and a version is counted once. Eviction
never frees a hash still referenced elsewhere.

### C4 — R2 authorization and signing

**Problem.** R2 is the proposed independent destination, and R2 access keys are
account-wide. Putting them in a browser bundle would be a total compromise, and
long-lived presigned URLs would be a slower version of the same mistake.

**Chosen design (normative: §9.1).** One Edge Function signs per-object
requests after resolving `auth.uid()` and validating the key prefix, operation
and size; PUT TTL ≤ 15 min, GET ≤ 5 min; credentials only in the function's
environment; no browser-side listing; per-user rate limits and an audit record
per signing decision. Rotating the R2 key needs no client release.

**Alternatives considered.** Worker proxying all bytes (simpler authorization,
but every byte and its cost flow through the Worker); long-lived presigns
(a copied URL outlives the session); R2 keys in the client (unacceptable);
mirroring through Supabase (destroys the independence D3 exists to provide).

**Failure behaviour.** Signing function unavailable → R2 uploads pause; the
managed provider is unaffected. Leaked URL → expires within the TTL and exposes
one object, not a listing. Revoked key → new signatures fail, in-flight ones
expire.

**Acceptance criteria (gate P5).** A bundle and client-env scan proves no R2
credential is present. A signing request for another user's prefix is refused.
An expired URL returns 403 and triggers exactly one re-mint before erroring.

## 17. Revision record — 2026-11-19 (B1–B3, C5–C6)

Revision 3 answers the second review: three implementation blockers and two
consistency issues. Same format as §16. Where this section supersedes §16 prose
(reservation binding, the completion signature, ownership naming, replica
status vocabulary), **§17 is normative**; §16 entries remain as the historical
record. Where §18 (revision 4) conflicts with this section — B1's policy
expression and B3's test line — **§18 is normative**. **Nothing here changes
D1–D9, expands
M1 beyond the tests the blockers require, or authorises implementation.** The
added tests are stated in §14 items 2, 5 and 6.

### B1 — Actual server-side quota enforcement

**Problem.** §8.2 defined reservation functions, but §9's Storage policy granted
plain owner-prefix access. A client could call the Storage API directly,
bypassing `reserve`/`complete`, and the ledger would never see the bytes.

**Chosen design (normative: §8.4, §8.2 step 1; policy expression superseded by
§18 B1).** Reservations are bound to one
object key (`storage_key` column, validated as `<uid>/<fileId>/<declared-hash>`
for the caller), and the `storage.objects` INSERT policy additionally requires
`usrs_reservation_covers(auth.uid(), name, size)` — an active, unexpired lease
for that exact key with `bytes >= object size`. DELETE requires a `purge`
lease; no client UPDATE exists. The sweeper collects objects whose lease never
completed, so bypass attempts leave no residue.

**Alternatives considered.** Wrap uploads in an Edge Function proxy (adds a
hop for every byte and a new failure point; RLS does it in the database);
Postgres triggers on `storage.objects` (same policy mechanism, less
declarative, harder to test); accept the gap and rely on reconciliation
(rejected — the review's point was precisely that reconciliation is not
enforcement).

**Failure behaviour.** Bypass upload → refused by RLS with a logged
(uid, key, reason) rejection; no object created, no ledger effect. Valid
upload path is unaffected. A policy bug that over-refuses fails safe: uploads
pause with a clear error rather than leak bytes.

**Acceptance criteria (gate M1).** The §8.4 negative tests: reservation-less,
key-mismatched, expired, oversize and cross-owner direct uploads are all
rejected; DELETE without a `purge` lease rejected; clients cannot advance a
reservation's state via RPC; each rejection is logged. A positive test proves
the legitimate reserve → upload → complete → verify flow passes the same
policy.

### B2 — Reservation lease lifecycle

**Problem.** A fixed 2-hour lease expires under a legitimate 24-hour TUS
session, so an authorized, actively-transferring upload could lose its quota
hold mid-flight — and a resume might create a second reservation,
double-counting usage.

**Chosen design (normative: §8.5).** Leases are renewable:
`expires_at` extends to `now() + 2 h` on every committed chunk, on a 60 s
heartbeat while bytes flow, and at completion. Renewal is a conditional UPDATE
under the per-owner advisory lock with single-extension semantics (never
additive). There is exactly one reservation row per `(owner_id, storage_key)`;
a resume within a 30-minute grace window revives the same row. Renewal failure
twice consecutively pauses the upload; a `completing`/`consumed`/`released`
lease cannot be renewed. Cleanup rules are unchanged.

**Alternatives considered.** Lease TTL = session TTL (24 h) — a crashed client
would block a student's allowance for a day; renewal driven only by heartbeats
— chunk-ack renewal is more precise and needs no timer accuracy; delete-and-
re-reserve on resume — double-counting window and a race against the sweeper;
server-side session registry keyed by provider session id — couples quota
state to provider internals.

**Failure behaviour.** Active transfer with working renewals → lease never
expires (worst case: 2 h of total silence). Crashed client → no renewal, hold
stops counting at TTL, sweeper collects the object after 24 h. Resume inside
grace → same row revived, usage unchanged. Resume after grace → fresh
reservation or a structured quota refusal. Database blip → upload pauses, no
transfer without a provable hold.

**Acceptance criteria (gate M1).** Fake-clock tests: 24 h session with 60 s
heartbeats never lapses; stopped heartbeats stop counting at TTL; grace-window
resume keeps row count 1 and `used` unchanged; concurrent renewals serialise
with single-extension semantics; renewal after `completing`/`consumed`/
`released` is rejected.

### B3 — Trusted content integrity

**Problem.** `usrs_complete_upload` accepted `observed_hash` from the client,
while the capability matrix states Supabase Storage cannot verify SHA-256
server-side. A lying or tampering client could mint ledger rows for content it
never uploaded, pollute dedupe, or make the dashboard report integrity that
was never proven.

**Chosen design (normative: §8.6, §8.2 steps 3–4).** Four trust levels,
strictly separated: **declared** (client intent — path, idempotency, lease
binding), **observed** (server-read object metadata — size), **verified**
(`usrs-verify` Edge Function reads the actual bytes and computes SHA-256
itself), **ledger** (derived only from verified hashes). `usrs_complete_upload`
takes only the reservation id; no SQL path writes ledger hashes from client
parameters. Ledger rows, version rows, dedupe eligibility and replica
`verified` are all produced exclusively from verified hashes. Mismatch →
quarantine (no ledger row, no dedupe candidate; the observed hash is retained
only in the verification result (audit record) on the quarantined reservation —
§18 B3; hold released, object purged after 24 h, re-upload prompt). BYO
verification is a client _read-back_ of actual bytes: it proves what the client
received, not server-side integrity against a malicious client (§8.6, §18);
declaring without reading is what is forbidden.

**Alternatives considered.** Trust the client hash and audit later (the
rejected status quo); compute the hash in Postgres over the stored bytea
(impractical for multi-MB objects); require the client to stream the upload
through a hashing proxy (moves every byte through a function; rejected — RLS
plus read-back verification achieves the guarantee without a proxy);
provider-side hashes (Supabase offers none — capability matrix).

**Failure behaviour.** Declared ≠ actual → quarantine: replica
`error: hash-mismatch`, no ledger row, no dedupe, bytes purged, student
prompted to re-upload. Two same-declared/different-bytes uploads → two
independent verified rows, both charged. Claim of an existing verified hash
with matching bytes → verification confirms, dedupe applies (0 new bytes).
`usrs-verify` outage → replicas stay `uploaded-unverified`; nothing is counted
as verified and nothing is charged beyond the hold; the queue retries.

**Acceptance criteria (gate M1).** Tampered-content fixture: **no ledger row**
for the quarantined content; the observed hash appears only in the
verification result (audit record); mismatch quarantined, no dedupe hit,
usage unchanged. Two-clients-same-declared
fixture: two rows, both charged. Honest dedupe fixture: 0 new bytes.
Structural: no table privilege or RPC allows a client to write
`usrs_objects.content_hash`, `verified_hash`, or set `verified`; no query path
treats audit records as ledger or dedupe sources; `usage`
recomputed from the ledger matches the dashboard after every fixture.

### C5 — Ownership naming

**Problem.** Proposed tables mixed `owner`, `user_id` and prose "uid"; RLS
fragments were written inconsistently. One convention was needed before a
migration is ever written.

**Chosen design (normative: §1.2).** Every USRS table carries
`owner_id uuid not null`; every RLS policy tests
`owner_id = (select auth.uid())` (parenthesised per Supabase's per-statement
caching guidance). §8.2's tables and §9's policy row now use this spelling;
`usrs_reservation_covers` takes `p_owner` in that same sense.

**Alternatives considered.** `user_id` (collides mentally with auth.users
conventions but is not the owner of _files_); `owner` (ambiguous, and the
review flagged exactly this); per-table variations (rejected — the point is
one greppable rule).

**Failure behaviour.** A table or policy that deviates from the convention
fails the naming review test — the SQL migration is reviewed against a
declared convention, and `owner_id` is grep-able across migrations.

**Acceptance criteria (gate M1).** The migration defines `owner_id` on every
USRS table; every USRS policy references `(select auth.uid())` against
`owner_id`; no `user_id`/bare `owner` column exists in USRS DDL (SQL lint in
CI).

### C6 — Replica status semantics

**Problem.** `local-only` appeared in the replica-state table while
`cached`/`cloud-only` were described as availability — two vocabularies for
one dimension, with no rule for which UI element uses which.

**Chosen design (normative: §1.1, §4, §7.1).** Replica rows exist only for
cloud locations. Local bytes are **presence, not status**:
`LogicalFile.localAvailability: 'present' | 'pinned' | 'evicted'`, and the
file-level availability labels are `local-only` (local bytes +
`desiredState: 'local-only'`), `pinned`, `cached`, `cloud-only`. The §7.1
table is the only replica-status vocabulary; a UI file badge is always
_availability label × best cloud replica status_.

**Alternatives considered.** Keep `local-only` as a replica status (a local
copy has no transfer lifecycle to model — the status machine would be empty
rows); model local bytes as a replica row with its own statuses (doubles the
state space and invites fake "sync" statuses); separate pinned-flag only
(insufficient: the distinction the UI needs is exactly availability × cloud
status).

**Failure behaviour.** A UI string inventing a status (for example "partially
backed up") has no source to render from; the state→label table test (§16 R1)
now also asserts no availability label appears in the status column. Deleting
local bytes flips `localAvailability` to `'evicted'` and never mutates cloud
replica statuses.

**Acceptance criteria (gate M1).** `usrs_replicas.location` has no local value
in the migration; the state→label test maps every §7.1 status and every §4
availability label, and fails on any UI string outside both lists; a fixture
where local bytes are cleared leaves all replica rows unchanged.

## 18. Revision record — 2026-11-19 (revision 4: B1 evidence, B3 outcome, BYO boundary)

Revision 4 answers the third review: three narrowly scoped corrections to
revision 3. Same format as §16/§17. **Nothing here changes D1–D9, expands M1
beyond the one mandated boundary test, or authorises implementation.** Where
this section conflicts with §17 — B1's policy expression, B3's test line —
**§18 is normative**; §17 remains the historical record (its contradictory B3
test line was corrected in place). Revision 4's only data-model addition is
`Replica.verifiedBy` (§1.1).

### B1 — Actual Supabase Storage authorization semantics (evidence)

**Problem.** §17 B1's policy tested `(metadata->>'size')::bigint` inside the
`storage.objects` INSERT policy, assuming `metadata.size` exists and is
trustworthy whenever RLS evaluates an upload. Investigating the storage
service's actual authorization lifecycle shows the assumption is wrong twice:
at the pre-upload probe there is **no `size` key at all** (the metadata keys
are `mimetype`, `contentLength`, `contentEncoding`), and the value available
there — `contentLength` — is **client-declared**, captured specifically "for
RLS metadata purposes", with multipart lengths explicitly distrusted by the
service itself.

**Evidence consulted.** Storage service source, `master`, read 2026-11-19:
`src/storage/uploader.ts` (`authorizeUpload` probe via `db.testPermission`;
`upload` passes `{mimetype, contentLength: declaredContentLength ??
contentLength, contentEncoding}` to the pre-upload probe; the "declared
content-length for RLS metadata purposes" and multipart "cannot be trusted as
file size" source comments; `completeUpload` re-runs `authorizeUpload(db.asCaller(), …)`
with backend `objectMetadata` inside one superuser transaction — the "final
caller-policy probe"; failure path deletes the version's bytes via
`ObjectAdminDelete`); `src/storage/database/pg.ts` (`testPermission` =
probe INSERT, rollback sentinel, return-on-rollback);
`migrations/tenant/0015-add-can-insert-object-function.sql` (probe INSERT then
`RAISE sqlstate 'PT200'`); `src/storage/backend/adapter.ts` (`ObjectMetadata`:
`size` is a backend-computed field alongside client-declared `contentLength`);
`src/http/routes/tus/lifecycle.ts` + `tus/index.ts` (TUS POST declares the
client's `Upload-Length`; PATCH chunks store no rows; finish reads
`headObject`, then `completeUpload`; bucket `file_size_limit` caps TUS
transfers); Supabase docs — access control (INSERT policy gates uploads),
buckets (max file size is a bucket-level server-side limit), Edge Functions
limits (memory 256 MB; wall clock 150 s free / 400 s paid; CPU 2 s; idle 150 s;
no documented request-body cap). The lifecycle and the resulting policy are
normative in **§8.4**, which also tabulates the four size levels (declared /
during-transfer / server-observed final / ledger accounting).

**Chosen design (normative: §8.4).** Ownership and key binding at both probes;
the size gate only at the final completion probe, against the server-observed
`metadata.size`, fail-closed on missing/invalid values; declared
`contentLength` used for early rejection only; `usrs-verify` re-checks the
observed size before converting a hold (defense in depth). The transient-bytes
window — up to the bucket limit may land before completion deletes rejected
bytes — is documented rather than denied, and a trusted upload proxy is
specified as a **contingency** (gated on the M1 boundary test and on
validating Edge Function limits against real 50 MB transfers), not as the
design.

**Alternatives considered.** Enforce size at probe 1 from `contentLength`
(rejected: client-declared, and absent for multipart); swap the policy to
`(metadata->>'contentLength')::bigint` and declare victory (rejected: same
trust problem — explicitly what the review forbade); enforce nothing at RLS
and reconcile later (rejected: reconciliation is not enforcement — §17 B1);
trusted upload proxy as the primary path (rejected: every byte through a
function, limits unvalidated, weaker offline-first).

**Failure behaviour.** Over-reserved upload → final probe rejects, the
service deletes the stored bytes, no row commits, usage unchanged.
Missing/invalid `size` at a probe carrying final metadata → insert rejected
(fail closed). Policy regression → `usrs-verify`'s size re-check blocks hold
conversion; the worst case is a paused upload, never over-counted ledger
truth. Proxy fallback only if the boundary test disproves the final probe on
the hosted platform.

**Acceptance criteria (gate M1).** The **§8.4 reservation boundary test**:
reserve N, store N+1 declaring N — standard binary, multipart and TUS paths —
assert no committed row, stored bytes deleted, hold never `consumed`,
`usrs_usage` unchanged; plus the declare-more-than-stored mirror test and the
§8.4 probe-1 negative tests.

### B3 — Mismatch outcome made unambiguous

**Problem.** §8.6's rule said a mismatch creates **no ledger row**, but its
own acceptance test said "the ledger records the _actual_ content hash", and
§17 B3's acceptance line repeated the contradiction. One outcome had to win.

**Chosen outcome (normative: §8.6; §17 B3 corrected in place; §14 item 6).**
A quarantined mismatch never becomes a trusted ledger entry or a dedupe
candidate: no `usrs_objects` row, no version row, no `ref_count`, no dedupe
eligibility, no `usage` contribution. The computed hash of the rejected
content may be retained **only** in the verification result (audit record)
attached to the quarantined reservation — state, observed hash, timestamp —
for diagnostics and support; audit records are not a source for accounting or
dedupe.

**Alternatives considered.** Ledger the observed hash and mark it untrusted
(rejected: the ledger is the trust root; a "poisoned-but-flagged" entry is a
standing footgun); discard the observed hash entirely (rejected: diagnostics
need it); keep both ledgers with a reconciliation job (rejected: two sources
of truth).

**Failure behaviour.** Mismatch → quarantine, re-upload prompt, hold
released, bytes purged after 24 h, audit record retained. A fixture asserts
no `usrs_objects` row exists for the observed hash and `usage` is unchanged.

**Acceptance criteria (gate M1).** Tampered-content fixture: no ledger row;
observed hash present only in the verification result; no dedupe hit; usage
unchanged. Two-clients-same-declared fixture: two independent verified rows,
both charged. Honest dedupe fixture: 0 new bytes. Structural: no client
privilege or RPC writes `usrs_objects` or sets `verified`; no query path
treats audit records as ledger or dedupe sources.

### BYO verification trust boundary

**Problem.** Revision 3 described BYO read-back verification as "proof, because
real bytes are read", silently equating it with managed server-side
verification. A client read-back proves only what the client received.

**Chosen design (normative: §8.6, §2; `Replica.verifiedBy` added to §1.1).**
The replica records how its checksum was verified: `verifiedBy:
'server-computed'` (managed `usrs-verify`, independent of the client) or
`'client-read-back'` (BYO). The read-back covers transit corruption,
provider-side truncation and client pipeline bugs — the bytes the client
received hash to the declared value. It does **not** prove server-side
integrity against a malicious client: nothing on the server recomputes the
hash, so a client that skips the read-back, hashes what it sent instead of
what it read, or simply asserts a hash is undetected. BYO-verified replicas
are therefore **client-attested** — a strictly weaker trust level; UI and
reports must distinguish the two and never present them with equal weight,
and the managed path must never substitute BYO read-back for `usrs-verify`.

**Alternatives considered.** Treat both as "verified" with no distinction
(rejected — the review's exact finding); drop the BYO read-back and mark all
BYO replicas unverified forever (rejected: the read-back is still the best
available signal and catches real corruption); require server-side hashing
for BYO providers (impossible — no provider offers SHA-256 on write for all
three).

**Failure behaviour.** A truncated or corrupted BYO replica is caught by its
read-back and re-queued. A malicious BYO client asserting a false hash is
_not_ caught — that is the documented limit of the trust level, and the reason
`verifiedBy` exists. M1's adapter contract already rejects declaring a hash
without reading bytes; the new fixtures additionally assert the distinction
is recorded.

**Acceptance criteria (gate M1).** BYO fixtures: a read-back catching a
truncated file passes and re-queues; a hash declared without reading bytes
fails the adapter contract; verified BYO replicas carry
`verifiedBy: 'client-read-back'` and render differently from
`'server-computed'` in UI strings (state→label test extended).
