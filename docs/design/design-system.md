# Oroquill Design System

**Status:** authoritative visual direction for new and revised Oroquill screens.
**Implementation references:** [`src/theme.css`](../../src/theme.css),
[`TodayPage.tsx`](../../src/pages/TodayPage.tsx), and the shared components in
`src/components/ui/`.

Older visual proposals are not normative. This document records the current
direction; `src/theme.css` remains the source of implemented token values.

## Visual direction

Oroquill pairs editorial typography with a topographic view of time. Use the contour mark
and orange survey pennant with the Oroquill wordmark. Keep the tagline in discovery metadata
and the README introduction. On the sign-in screen, use the space below the name to explain
how to enter the workspace.

## Application shell and page composition

- Keep Today, Plan, Study, Library and You in the desktop masthead and mobile bottom navigation.
- On Today, use the Dayline landscape to show scheduled commitments, open time and deadlines.
  Keep unscheduled tasks off the time axis. Pair the graphic with a readable schedule.
- Give each activity its own layout. Calendar uses a measured grid, Focus uses a time horizon,
  and Notes uses a reading column. Use spacing and fine rules to separate sections.

## Color and surfaces

Use semantic tokens from `src/theme.css`; do not add component-level color
constants for values that have an existing role.

| Role            | Dark      | Light     |
| --------------- | --------- | --------- |
| Page background | `#102b25` | `#f6f3e9` |
| Surface         | `#193b32` | `#fffdf6` |
| Raised surface  | `#204339` | `#ffffff` |
| Sunken surface  | `#0b221d` | `#edece0` |
| Border          | `#37564c` | `#d2d6c8` |
| Primary text    | `#f6f3e9` | `#123b31` |
| Muted text      | `#c1d1c7` | `#415d53` |
| Subtle text     | `#afc4b9` | `#50645c` |
| Accent          | `#85d7bc` | `#116057` |
| Marker          | `#ffa263` | `#f76519` |

Use the shared success, warning, danger, and info tokens for status, with their
soft-background variants where appropriate. Maintain the semantic distinction
between page background, surface, raised surface, and sunken input/background
roles. Borders do most of the separation work; cards use a quiet border and no
default shadow.

## Typography, spacing, and shape

- Use locally bundled Newsreader for display type, with Georgia as the first fallback.
- Use the system sans-serif stack for interface text and the shared monospace
  stack for time and other tabular values.
- Use the shared type scale and Tailwind semantic text utilities; avoid tiny
  one-off text sizes.
- The spacing scale is based on `0.25rem` (4px). Prefer its multiples and the
  existing responsive layout utilities.
- Shared corner radii are 6px, 8px, and 12px; use the 12px card radius for
  standard cards.
- Use the shared motion durations and easing. Respect reduced-motion settings.

## Components and interaction

- Prefer the shared `Card`, `CardHeader`, `Chip`, `Field`, `IconButton`, `Modal`,
  `ConfirmDialog`, `Toast`, and `EmptyState` components.
- Use one shared button and form-control treatment. Status chips communicate
  meaning consistently; do not rely on color alone.
- Keep keyboard focus visible. Icon-only controls need accessible names, fields
  need labels, and touch interactions must not depend on hover.
- The implemented minimum tap target is 40px for shared controls.
- Keep feedback and recovery actions visible for destructive or data-changing
  operations.

## Implementation alignment

Oroquill defaults to System. Choose Light or Dark in **Settings → Appearance** to override
the operating system preference. The boot screen and workspace share the same theme.
