# Verified Current-System Architecture Baseline

> **StudyDesk v1 status (2026-12-20)**
> The cloud sync implementation described below is historical.
> Cloud record sync is disabled in v1. Records stay in this browser. Use manual ZIP backups
> for transfers. Feature 18 is limited to isolated staging tests.

**StudyDesk Product Evolution initiative — Stage 1 (Understand) deliverable**
Verified 2026-11-17 by direct code inspection. No separate product master brief
is included in this repository; the repository implementation is the source of
truth for current behavior. References below to “brief §…” retain provenance to
an external source that is not available in this repository.

Evidence key: **[V]** verified by reading the cited code; **[I]** inference.
Every claim below is tied to a file. Nothing here is proposed change — this is
what exists today.

## 1. Technology stack [V]

| Layer                   | Implementation                                                                                                                       | Evidence                                                                                |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| UI                      | React 18 + TypeScript + Vite 6 + Tailwind 4, React Router 7                                                                          | `package.json`                                                                          |
| PWA                     | Web manifest, generated app-shell service worker (`studydesk-shell-<buildId>`), precache + offline fallback page                     | `vite.config.ts` (`appShellServiceWorker`), `src/main.tsx`                              |
| Structured data (local) | `localStorage` behind a fault-tolerant wrapper, per-account profile namespaces                                                       | `src/lib/safeStorage.ts`                                                                |
| Attachments (local)     | IndexedDB, one blob store keyed by `blobId`, per-profile database                                                                    | `src/store/materials.ts`                                                                |
| Auth                    | Supabase Auth — passwordless email OTP + Google OAuth (top-level redirect)                                                           | `src/lib/supabase.ts`, `src/pages/AuthLandingPage.tsx`                                  |
| Structured data (cloud) | Supabase Postgres table `public.study_records` with RLS; Realtime subscription                                                       | `supabase/migrations/202611030001_studydesk_sync.sql`, `src/features/sync/cloudSync.ts` |
| Backup                  | Client-side ZIP archive (manifest + data + attachments) with SHA-256 integrity                                                       | `src/store/archive.ts`                                                                  |
| Hosting / CI            | GitHub Pages via GitHub Actions (`lint → format → typecheck → test → build → CSP verify → secret scan → deploy`), actions SHA-pinned | `.github/workflows/deploy.yml`                                                          |

## 2. Local structured-data model [V]

- Ten collections in `KEYS` (`studydesk.tasks`, `.deadlines`, `.timetable`,
  `.notes`, `.planner`, `.revisionPlans`, `.calendarEvents`, `.semesterTemplates`,
  `.studyResources`, `.settings`) plus three out-of-store keys: exam timetable,
  materials metadata, timer (`src/store/AppStore.tsx` L46, `backup.ts` L39).
- Every write is a **versioned envelope** `{ v: 2, data: … }` (schema version 2),
  debounced 150 ms, with per-item validation and migration steps on read
  (`src/store/usePersistentState.ts` L20, L132, L155–174).
- Reads validate and _drop_ malformed items rather than white-screening; drops
  are reported (`usePersistentState.ts` L61–94). This replaced an unvalidated
  reader that crashed on 9 of 12 malformed payloads.
- **Per-account profiles**: signed-in users get `studydesk.profile.<userId>.*`
  keys and a separate IndexedDB database per profile. Earlier versions may
  have left unscoped local records, which can be explicitly imported after
  sign-in; they are not an anonymous workspace (`safeStorage.ts` L34–64,
  `materials.ts` L65–67; `src/App.tsx`).
- Quota/blocked-storage failures surface to the UI ("Browser storage is full…")
  instead of being swallowed (`AppStore.tsx` L97–110; `safeStorage.ts` reports,
  never throws).
- Cross-tab consistency: native `storage` events plus a same-document
  `LOCAL_STORAGE_CHANGE` custom event that cloud sync also uses
  (`usePersistentState.ts` L177–215; `src/lib/localChanges.ts`).

**Assessment:** the workspace requires an authenticated Supabase session;
local-first describes data handling, not anonymous access. For an authenticated
profile, the ten collections use browser storage independently of cloud sync.
The model is **document-per-collection**, not per-record rows — important
context for USRS conflict handling (§6).

## 3. Attachment storage (Materials) [V]

- Bytes live in IndexedDB database `studydesk-materials` (per profile), single
  object store keyed by `blobId`; metadata (name, kind, folder, blobId) lives in
  `studydesk.materials.metadata` envelope v1 (`materials.ts` L12–14, L35–61).
- Per-file limit 50 MiB; archive import/export bounded at 512 MiB
  (`archive.ts` L243).
- **Attachment bytes never leave the device** in the current release — there is
  no cloud attachment transfer of any kind. Sync carries materials _metadata_
  only (`cloudSync.ts` scope `materials_metadata`).
- PDFs preview via `<iframe src="blob:…">`; downloads and ICS export use object
  URLs (`MaterialsPage.tsx` L606–636).

**Assessment:** this is the gap USRS addresses. The sync model explicitly
documents ZIP backup as the transfer mechanism "until a separate private
Storage migration" (`../../supabase/README.md` L46–50).

## 4. Cloud sync of structured data [V]

Mechanics verified in `src/features/sync/cloudSync.ts`:

- **Granularity**: one cloud row per _collection document_ — `study_records`
  rows are `(user_id, scope, item_id)` where `item_id` is the collection key
  and `payload` is the whole collection JSON (13 scopes incl. `timer`;
  `cloudSync.ts` L32–46). Row-level CRUD does not exist.
- **Write path**: local write → debounced envelope → `LOCAL_STORAGE_CHANGE` →
  fingerprint differs from shadow → durable **outbox** (`studydesk.sync.outbox.*`)
  → `sync_studydesk_record` RPC → outbox entry removed only on confirmed,
  reconciled response.
- **Server conflict rule**: the RPC applies an update only if the stored
  `updated_at <= incoming.updated_at` and returns the authoritative row;
  ties and no-op writes are reconciled client-side before the outbox entry is
  dropped (`202611030001_studydesk_sync.sql` L44–80; `cloudSync.ts`).
  → This is **last-write-wins at collection-document granularity**.
- **Read path**: full pull of all rows for the user at start; Realtime
  `postgres_changes` filtered `user_id=eq.<id>` applies remote changes live;
  remote application is suppressed for keys the client just wrote (shadow +
  suppress set).
- **Deletion**: tombstones (`deleted_at`), synced like records.
- **Durability**: outbox survives reloads; a _corrupt_ outbox payload is
  preserved to a `.recovery` key rather than discarded (`cloudSync.ts` L169–178).
- **Initialization**: resumable upload/download modes with per-item progress;
  partial cloud content is explicitly not treated as a completed backup
  (`cloudSync.ts` L256+; `../../supabase/README.md` L40–44).
- **Session safety**: generation counter invalidates stale session callbacks;
  profile must match the signed-in user before sync starts (`cloudSync.ts`
  L154–171).

**Assessment:** durable and simple, but coarser than the brief's §10 bar:
whole-collection LWW means two offline devices editing _different tasks in the
same collection_ still resolve by document timestamp, and conflicting edits
have no version preservation. The brief explicitly forbids blanket LWW (§10)
— a USRS-adjacent redesign area, though structured-data sync and file transfer
are to be kept separate.

## 5. Backup & recovery (current) [V]

- Manual ZIP export/import from Settings (`backup.ts` `downloadBackup` /
  `importBackup`). Manifest records `formatVersion: 1`, `createdAt`,
  `appVersion` (now correctly stamped from `package.json`), per-entry SHA-256
  and sizes; every entry and attachment is integrity-checked before any write
  (`archive.ts` L177–312).
- Restore is **validated-then-applied** and preserves local-only records,
  merging singleton metadata rather than clearing the device (`backup.ts`
  `importBackup`; legacy unscoped data can be explicitly imported into an
  authenticated profile).
- There is **no automatic backup, no cloud backup copy, no version history,
  and no trash window** today. Deletion is immediate (with in-session Undo in
  some collections via `useCollection.remove/restore`, which is memory-only).

**Assessment:** the ZIP format is a solid portability asset — open JSON+ZIP
with checksums, exactly what the brief §11 wants for exports. USRS must
**preserve and build on it** (the product owner directed: keep backup and
recovery functionality working).

## 6. Constraints the USRS design must respect [V/I]

1. **Offline-first is load-bearing**: local writes never require the network;
   safeStorage degrades to memory rather than blocking; the SW precaches the
   shell. [V]
2. **Profiles are per-user**: any storage feature must respect the
   `studydesk.profile.<id>` namespace and per-profile IndexedDB. [V]
3. **Supabase is the only cloud provider today**; credentials are
   public-browser configuration only (publishable key), enforced by CI and a
   Vite build plugin since `742f922`. [V]
4. **RLS is owner-scoped** on `study_records` (`user_id = auth.uid()`); `anon`
   is revoked. Any new storage tables/buckets must replicate this invariant.
   [V]
5. **Backup/recovery functionality must keep working** (product-owner
   direction, 2026-11-17). ZIP archive v1 is the compatibility anchor. [V]
6. **Repository rules require PRs to `main`**; production changes need
   explicit approval (brief §21). [V]
7. **Local storage is a hostile medium**: quota failures, blocked storage,
   sandboxed iframes, cleared browser data — the app already treats all of
   these as routine (safeStorage). USRS must treat cloud copies as the
   durability backstop, not the other way round. [I]

## 7. What exists vs. what the brief proposes

| Brief item (§)                                              | Status today                                                         |
| ----------------------------------------------------------- | -------------------------------------------------------------------- |
| Offline core features (§7.1)                                | **Implemented** [V]                                                  |
| Versioned local persistence (§5)                            | **Implemented** (envelope v2 + migrations) [V]                       |
| IndexedDB attachments (§5)                                  | **Implemented**, local-only [V]                                      |
| Supabase auth + Google OAuth (§5)                           | **Implemented** [V]                                                  |
| Owner-scoped cloud records (§5)                             | **Implemented** (RLS) [V]                                            |
| Sync outbox + reconciliation (§5)                           | **Implemented** [V]                                                  |
| Structured-data cloud sync                                  | **Implemented** (document-per-collection, LWW-at-document level) [V] |
| Cloud **file** storage (§7.3)                               | **Not implemented** — brief-proposed                                 |
| Smart storage / pinning (§8.1)                              | **Not implemented** — brief-proposed                                 |
| Automatic cloud backups, versions, trash window (§8.1, §11) | **Not implemented** — brief-proposed                                 |
| BYO cloud (Drive/OneDrive) (§8.1)                           | **Not implemented** — brief-proposed                                 |
| Storage dashboard (§9.3)                                    | Partial: local storage meter exists; no cloud/quota view [V]         |
| Merge strategies per data type (§10)                        | **Not implemented** (document-level LWW only) [V]                    |
| Independent backup destination (§11)                        | **Not implemented** [V]                                              |
| Encrypted exports (§11)                                     | **Not implemented** (ZIP has integrity, not encryption) [V]          |

## 8. Infrastructure baseline

Already documented and verified in `../development/credentials-inventory.md` (names only,
no secret values): GitHub Pages hosting, GitHub Actions CI/CD with SHA-pinned
actions, Supabase project (Auth: email OTP + Google OAuth; Postgres + RLS +
Realtime), production URL `https://arun-v-p.github.io/StudyDesk/`, environment
variables `VITE_SUPABASE_URL` / `VITE_SUPABASE_PUBLISHABLE_KEY` (public by
design), CSP and post-build secret scanning in place. Security-hardening
milestone closed 2026-11-17 (`742f922`).
