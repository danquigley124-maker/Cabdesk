# CabDesk

Cloud taxi dispatch: a web dispatch console, a driver app and a passenger app on Supabase.

| Path | What |
| --- | --- |
| `apps/console` | Dispatch console (Next.js 16, Tailwind) |
| `apps/driver` | Driver app (Expo) |
| `apps/passenger` | Passenger app (Expo) |
| `packages/shared` | Types, booking status rules, typed RPC client |
| `supabase/` | Migrations, RLS, seed data, SQL tests |

## Getting started

```bash
pnpm install
pnpm dlx supabase start          # local Supabase in Docker: applies migrations + seed
cp .env.example apps/console/.env.local   # fill in the anon key printed by `supabase start`
pnpm --filter @cabdesk/console dev
pnpm --filter @cabdesk/driver start
```

Demo logins (password `password123`): `admin@`, `dispatch@`, `driver1@` … `driver6@`, `rider1@` … `rider3@` – all `@cabdesk.test`.

## Tests

```bash
pnpm db:test                         # migrations + seed + 54 RLS / lifecycle checks on plain Postgres + PostGIS
pnpm turbo run test typecheck lint   # shared unit tests, typecheck, lint
```

## Database in brief

- **Booking lifecycle** `pending → offered → accepted → driver_arrived → on_trip → completed`, side exits
  `cancelled`, `no_show`, `unallocated`. A trigger rejects any other transition and writes every change to
  `booking_events`. Driver status (`available`/`offered`/`busy`) is kept in step by the same triggers.
- **RPCs** (all idempotent where a retry is likely): `driver_set_status`, `driver_update_location`
  (ignores out-of-order fixes), `respond_to_offer`, `driver_advance_booking`, `driver_release_booking`,
  `passenger_cancel_booking`, `dispatcher_assign_driver`, `purge_old_locations`.
- **RLS** on every table: passengers see their own bookings and, during a trip, their driver and vehicle;
  drivers see jobs offered or assigned to them; dispatchers and admins see their whole operator.
  Roles come from `app_metadata`, so users cannot sign themselves up as staff.

## Status

Build order step 1 (monorepo, migrations, RLS, seed) is done. Next: step 2, auth and the console shell with a live driver map.
