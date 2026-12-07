# CabDesk

Taxi dispatch platform: Next.js dispatch console, Expo driver and passenger apps, Supabase backend.
The build spec is the CabDesk Claude Doc ("CabDesk: Build Spec for Claude Code"); follow its section 9 build order.

## Layout
- `supabase/migrations/` schema, state machine + RPCs, RLS. `supabase/seed.sql` demo data.
- `packages/shared` types, booking status rules, typed RPC wrappers. Consumed as TS source.
- `apps/console` Next.js (App Router, Tailwind). `apps/driver`, `apps/passenger` Expo (see their AGENTS.md).

## Rules
- The database is the authority on booking state. Every status change goes through
  `booking_transition_allowed()` and writes `booking_events`; never bypass it.
  If you change the transitions, change `packages/shared/src/booking-status.ts` too (a test compares them).
- Apps use the anon key only. Drivers and passengers change job state through RPCs, not table updates.
- Every new table gets RLS in the same migration, plus tests in `supabase/tests/`.
- Add migrations as new timestamped files; never edit one that has been applied to a shared database.

## Checks (run before calling work done)
- `pnpm db:test` – fresh DB, migrations, seed, RLS/lifecycle tests (needs Postgres 15+ with PostGIS).
- `pnpm turbo run test typecheck lint`
