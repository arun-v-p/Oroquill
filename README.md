<div align="center">

<img src="./public/og-image.png" alt="Oroquill" width="640" />

# Oroquill

_Give your learning a landscape._

**An Oroquill account is required to access the workspace. Oroquill v1 stores planner records and attachments locally in this browser, isolated per signed-in account. Cloud record sync is disabled in v1; use the manual ZIP export/import tools in Settings to back up or move data between devices. Sign in or create an account with email and password through Supabase.**

[![Live demo](https://img.shields.io/badge/Live_demo-arun--v--p.github.io-8b7cf8?style=flat-square)](https://arun-v-p.github.io/StudyDesk/)
[Privacy Policy](https://arun-v-p.github.io/StudyDesk/privacy) · [Terms of Service](https://arun-v-p.github.io/StudyDesk/terms)
[![CI](https://img.shields.io/badge/CI-passing-5cc39a?style=flat-square)](./.github/workflows/deploy.yml)
[![Tests](https://img.shields.io/badge/tests-automated-5cc39a?style=flat-square)](./tests)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0_strict-3178c6?style=flat-square&logo=typescript&logoColor=white)](./tsconfig.json)
[![WCAG](https://img.shields.io/badge/WCAG_2.2-AA-8b7cf8?style=flat-square)](#accessibility)

</div>

---

## Why Oroquill

Oroquill requires an authenticated account to open the workspace. “Local-first” describes where
planner records and settings are stored, not anonymous access. Sign in with email and password
through Supabase, or create an account on the same screen. Cloud record sync is disabled in v1;
the app shell remains available offline after it has been cached, while access to the workspace
still requires an active Supabase session. The account menu shows the signed-in profile and offers
local logout. Local data stays isolated by profile on shared browsers.

### Account profiles and local backups

Each signed-in Supabase user gets a separate localStorage and IndexedDB profile in that browser.
Signing out or changing accounts switches profiles without moving or deleting data. Unscoped local
records created by earlier versions, before sign-in was required, may remain in the browser and can
be explicitly imported into a signed-in profile through Settings; existing account records win ID
conflicts, and the original legacy copy remains intact. This legacy-data import does not provide
anonymous or guest access.

Cloud record sync is disabled in v1. Use Settings to manually export a complete ZIP backup or
import one into another device's local profile. Backup, restore, and clear-data actions apply only
to the active profile. **Clear all data does not guarantee removal of every local item or the
persisted Supabase session.**

## Features

|                         |                                                                                                                                                           |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Today**               | One screen: open tasks, approaching deadlines, today's classes on a timeline, pinned notes, and a completion ring                                         |
| **Deadlines**           | Grouped Overdue / Today / Tomorrow / Upcoming, counted down to the minute, with priority and relative time                                                |
| **Timetable**           | Weekly grid on a real time axis — half-hour starts, multi-hour spans and overlapping classes all render, colour-coded per subject, with a live "now" line |
| **Calendar**            | Month grid with adjacent-month days, priority-accurate dots, and a planner layer for personal / academic / work / health entries                          |
| **Focus timer**         | Drift-free Pomodoro, persisted daily session count, long-break cycle, tab-title countdown, `Space` to start/pause, completion chime                       |
| **Notes**               | Pinnable, tag-filterable, full-text search, relative timestamps                                                                                           |
| **Revision plans**      | Local exam plans with linked subjects/materials, deterministic review sessions, completion tracking, and manual rescheduling                              |
| **iCalendar**           | Selective `.ics` export and preview-first import for calendar events and weekly classes                                                                   |
| **Shareable resources** | Preview-first, local JSON export/import for study links; tags are opt-in and duplicates are never overwritten                                             |
| **Semester templates**  | Reusable named weekly-timetable snapshots with preview and selective application                                                                          |
| **Installable PWA**     | Standalone install, offline app shell, and explicit user-controlled app updates                                                                           |
| **Search**              | `⌘K` palette across every entity and page                                                                                                                 |
| **Local-first**         | Validated, versioned browser storage, updates across tabs in the same browser, manual ZIP backups and a storage meter                                     |

### Revision scheduling rules

Revision plans use local calendar dates and a timezone-free local exam datetime (`yyyy-MM-dd'T'HH:mm`);
they never convert the exam date through UTC. Generation creates one session per selected subject,
spaces those sessions evenly across eligible calendar days, and uses at most one generated session
per day. The eligible range starts today and ends the day before the exam; weekends are included and
no timetable/availability conflicts are inferred. Sessions normally start at 09:00. If generated
today, the start moves to the next half-hour slot and today is eligible only when the full target
duration fits before 22:00.

An exam today or in the past has no eligible study days. If there are fewer eligible days than
selected subjects, generation stops and reports the available-day count rather than stacking
sessions or silently omitting a subject. Editing plan inputs regenerates its schedule while
preserving completion history for subjects that remain selected. After generation, each session can
be completed, edited, rescheduled, or removed; rescheduling is limited to today through the day
before the exam. A session moved to today cannot use an elapsed start time, and edited sessions must
finish by 22:00. Plans with unfinished sessions after the exam are marked overdue in the plan view.

Plans, subject/material references, and session records are stored locally and included in backup
export/import. Sessions are independent records within a plan, leaving room for future optional
review methods or card references; flashcards and spaced-repetition behavior are not implemented.

### iCalendar portability boundaries

The Calendar page imports and exports `.ics` files without a server. Export selection includes
weekly timetable classes, exam timetable entries, deadlines, planner entries, and imported events.
Calendar items can be selected individually before download. Imports show a preview and diagnostics
before any local data is changed.

- **Recurring events:** weekly rules with an interval of one and optional `BYDAY` are imported as
  recurring weekly timetable classes. Timed weekly rules only are supported. Daily/monthly/yearly,
  bounded (`COUNT`/`UNTIL`), exception (`EXDATE`/`RDATE`), and more complex recurrence rules are
  skipped with a reason. Weekly classes export as unbounded weekly rules.
- **All-day events:** imported `DTEND` follows iCalendar's exclusive end-date convention; if absent,
  a one-day duration is assumed. All-day values remain local calendar dates.
- **Timezones:** floating date-times stay at the same local wall time. UTC offsets and IANA `TZID`
  values are converted to the browser's local timezone. Custom `VTIMEZONE` definitions are not
  interpreted; unknown/unresolvable zones are skipped and reported.
- **Duplicates:** likely duplicates (source UID, or matching title/date/time) are excluded by
  default in the import preview. A user may explicitly opt to add them as separate new records.
  Imports never update or delete existing records.
- **Unsupported fields:** common metadata is ignored; unrecognized event properties are listed in
  preview notes. Malformed or unsupported events are skipped and shown with event-specific reasons.

This is the tested Oroquill subset of iCalendar, not a claim of complete RFC 5545 interoperability.

### Semester templates

Templates are named snapshots of the weekly timetable only (not deadlines, calendar events, exams,
or revision plans). Names are trimmed, limited to 60 characters, and unique without regard to case.
Before applying, preview the classes and select which to use. Starting a new semester replaces the
current timetable only after a second confirmation; append mode skips exact duplicates. Applied
classes receive new IDs, so editing the new timetable never changes its source template. Templates
can be renamed or deliberately refreshed from the current timetable and are included in local backup.

### Installable offline app

The production HTTPS deployment (and localhost preview) exposes the web manifest and registers a
service worker. The build emits a service-worker cache version from the worker implementation and
public shell asset contents.
Installation pre-caches only the app document, hashed JS/CSS, manifest, and public icons—not
localStorage, IndexedDB, backups, attachments, or other user data.

Navigation and hashed public assets use the current build's cache first; the cache lookup ignores
query strings and response `Vary` headers only for known static files. A new build waits while the previous version is in use. Choose **Update app** to activate it
and reload this tab, or **Later** to defer. Closing the old tabs also allows normal activation.
One previous scoped generation can serve lazy assets in another open tab. Offline navigation
requires a previously installed worker. If that worker cannot access the shell or network it
returns an explanatory offline page. Authentication is still required for the workspace.

## Getting started

```bash
git clone https://github.com/arun-v-p/StudyDesk.git
cd StudyDesk
npm install
npm run dev        # http://localhost:3000
```

Use Node.js 22.12+ on the 22.x line, 24.x, or 26+. CI pins 22.24.0. The browser check uses Chrome or Chromium. Set `CHROME_PATH` for a nonstandard installation.

| Script              | Purpose                                                              |
| ------------------- | -------------------------------------------------------------------- |
| `npm run dev`       | Dev server                                                           |
| `npm run build`     | Typecheck, then build to `dist/`                                     |
| `npm run preview`   | Serve the production build                                           |
| `npm run typecheck` | `tsc --noEmit`                                                       |
| `npm run lint`      | ESLint (`jsx-a11y`, `react-hooks`)                                   |
| `npm run format`    | Prettier, with Tailwind class sorting                                |
| `npm test`          | Unit + integration tests                                             |
| `npm run ci`        | Lint, format check, typecheck, tests, build, artifact and PWA checks |

## Architecture

```
src/
├─ main.tsx                     # StrictMode, legacy-key migration, theme bootstrap
├─ App.tsx                      # BrowserRouter + lazy routes + per-route ErrorBoundary
├─ theme.css                    # design tokens: colour, type, radius, elevation, motion
├─ types.ts                     # domain model
├─ lib/
│  ├─ dates.ts                  # LOCAL day keys, HH:mm parsing, time-aware sort keys
│  ├─ status.ts                 # one deadline-status + relative-time implementation
│  └─ id.ts                     # crypto.randomUUID()
├─ store/
│  ├─ usePersistentState.ts     # validated, versioned, debounced, cross-tab synced
│  ├─ AppStore.tsx              # single context; no prop drilling
│  ├─ validators.ts             # per-record shape checks
│  ├─ legacyMigration.ts        # flat keys -> namespaced, non-destructive
│  ├─ backup.ts                 # export / import
│  └─ seed.ts                   # opt-in sample term
├─ features/
│  ├─ timetable/layout.ts       # pure time-axis layout engine
│  ├─ ics/                      # bounded iCalendar parser, exporter and preview workflow
│  ├─ semester/                 # timetable snapshot rules and application UI
│  └─ timer/usePomodoro.ts      # deadline-timestamp driven
├─ hooks/                       # useNow, useTheme
├─ components/
│  ├─ ui/                       # Field, IconButton, Modal, ConfirmDialog, Toast, Card, EmptyState
│  ├─ layout/                   # AppShell, Sidebar, Topbar
│  ├─ SearchPalette.tsx         # ⌘K
│  └─ ErrorBoundary.tsx
└─ pages/                       # Today, Deadlines, Timetable, Calendar, Timer, Notes, Settings, NotFound
```

Three rules, each one a bug that existed before:

- **Dates are local.** `new Date(y,m,d).toISOString()` shifts back a day in any UTC+ timezone. Day keys always come from `lib/dates.ts`.
- **Colour comes from tokens.** No hex literals in components. `theme.css` is the only place a colour is defined — which is what makes re-theming a two-line change.
- **Layout is derived from data.** The timetable axis comes from your entries, never a hardcoded slot list.

## Data

The main planner collections use versioned `{ v, data }` envelopes; their current schema version
is 2. Study Materials metadata has a separate v1 format, and attachment bytes live in IndexedDB.
Malformed records are validated individually and reported rather than crashing the app. For the
main collections, shape changes require a schema bump and migration; see
[`usePersistentState.ts`](./src/store/usePersistentState.ts).

**Export regularly.** Local storage is per-browser and per-origin; clearing site data or switching
devices starts from empty. Settings → Export writes a complete portable ZIP archive containing
metadata and Study Materials files. Each archive entry has a SHA-256 digest and restore validates
the full archive before replacing anything. Older JSON metadata backups remain importable, but
cannot restore attachment files.

Older flat `studydesk_*` records are copied into the namespaced format on first launch by
[`legacyMigration.ts`](./src/store/legacyMigration.ts), idempotently and without deleting the
originals.

Study Materials also supports an explicit shareable link list. Its versioned schema, privacy
boundaries, URL validation, and import behavior are documented in
[`shareable-resource-list.md`](./docs/features/shareable-resource-list.md). This transfer is
local-file only and never includes attachment contents.

## Accessibility

Target WCAG 2.2 AA. Concretely, and enforced in CI by `eslint-plugin-jsx-a11y`:

- Every foreground/background pair ≥ 4.5:1; lightest body text is 5.00:1
- Form controls use a border at ≥ 3:1 (WCAG 1.4.11)
- Focus is never suppressed — one global `:focus-visible` ring at ≥ 3:1 against both surface and page background (2.4.7)
- Every icon-only button has an `aria-label`; `IconButton` makes it a **required prop**, so an unnamed button will not compile
- Every input has a real `<label>` via `Field`, with `aria-invalid` and `role="alert"` errors
- Row actions appear on hover, `:focus-within`, **and** `(hover: none)` — touch users can reach edit and delete
- Touch targets ≥ 40px (2.5.8 minimum is 24px)
- `prefers-reduced-motion` disables all animation
- Modals and the drawer trap focus, close on Escape, and restore focus
- Destructive actions are undoable from a toast

## Deployment

GitHub Actions verifies pushes and pull requests targeting `main` or `master` and manual runs.
Only non-PR runs on those two branches can upload and deploy. Run `npm run verify:dist` after
building to check HTML policies and scan the artifact. The check uses the production Vite environment.
Run `npm run verify:pwa` for isolated localhost builds and browser checks.

The deployment path defaults to the repository path, or / for user sites. Set `VITE_BASE` for a
different path and `VITE_SITE_URL` for a custom canonical URL with the same path.

## Tests

The automated suite covers regression scenarios across persistence, local backup, planning, imports,
and routing. Representative coverage includes:

- `timetableLayout.test.ts` — half-hour starts, multi-hour spans, overlap lanes never colliding, unrenderable entries reported rather than hidden
- `status.test.ts` — time-aware overdue detection, same-day ordering by time, local day keys across a UTC boundary
- `usePersistentState.test.ts` — the 9 malformed payloads that white-screened the previous build, plus quota-failure reporting
- `legacyMigration.test.ts` — idempotent, non-clobbering, retryable
- `ics.test.ts` / `icsTransfer.test.tsx` — supported calendar constructs, escaping/folding, skipped rules, preview and non-overwriting import
- `semesterTemplates.test.ts` / `semesterTemplatesPage.test.tsx` — snapshots, duplicate names, selective application, edits that leave templates unchanged
- `cloudSyncDormant.test.tsx` / `accountProfiles.test.tsx` — dormant cloud-sync wiring, account isolation, and profile behavior
- `backup.test.tsx` — round-trips imported events and semester templates
- `seed.test.ts` — sample data stays valid and current
- `app.test.tsx` — routing, policy links and content, `aria-current`, first-run empty state, and two invariants: **no unnamed icon button** and **no `focus:outline-none`**

## Documentation

- [Current architecture baseline](./docs/architecture/architecture-baseline.md)
- [Product Evolution index](./docs/product/overview.md)
- [USRS architecture specification](./docs/architecture/usrs-specification.md) — approved in
  principle; its first implementation milestone is not approved.
- [Design system](./docs/design/design-system.md)
- [Shareable resource-list contract](./docs/features/shareable-resource-list.md)
- [Coding-agent guide](./docs/development/agent-implementation-guide.md)
- [Credentials and configuration inventory](./docs/development/credentials-inventory.md)
- [Product and provider research](./docs/research/)
- [Supabase setup](./supabase/README.md)

## Contributing

```bash
npm install
npm run dev          # develop
npm run ci           # must pass before opening a PR
```

Add a test with any behaviour change. `features/timetable/layout.ts` and `lib/status.ts` are pure
functions and the easiest places to start.

---
