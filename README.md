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
cp .env.example apps/driver/.env.local    # on a phone, use your computer's LAN IP instead of 127.0.0.1
pnpm --filter @cabdesk/console dev
pnpm --filter @cabdesk/driver start
```

Demo logins (password `password123`): `admin@`, `dispatch@`, `driver1@` … `driver6@`, `rider1@` … `rider3@` – all `@cabdesk.test`.

## Tests

```bash
pnpm db:test                         # migrations + seed + 71 RLS / lifecycle checks on plain Postgres + PostGIS
pnpm turbo run test typecheck lint   # unit tests, typecheck, lint for every package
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

## Dispatch console

Sign in as `dispatch@cabdesk.test` or `admin@cabdesk.test`. Drivers and passengers are turned away.

- **Access:** `src/proxy.ts` refreshes the Supabase session and sends signed-out visitors to `/login`;
  `requireStaff()` in `src/lib/auth.ts` verifies the user and checks the role on every page; RLS guards the data.
  Settings is admin-only.
- **Live map** (`/`): every driver coloured by status, with heading; pickup pins for jobs waiting or under way
  (unallocated ones pulse). Drivers with no location for 60 s show as *No signal*, the same rule dispatch uses.
  Side panel: counts per status (also the legend), jobs waiting for a driver, and the driver list. Click to zoom.
- **Realtime:** one Supabase Realtime channel for drivers and bookings. If it drops, the map refreshes every 10 s
  until it reconnects, then catches up once.
- **Map tiles:** OpenStreetMap by default (development only, see their tile policy). Set
  `NEXT_PUBLIC_MAP_STYLE_URL` to a MapTiler, Mapbox or Stadia style for production.

## Jobs

- **Job board** (`/jobs`): Waiting (unallocated first), Pre-booked (beyond the release window), Active and
  Finished (last 7 days); search by number, name, phone or address. Updates live.
- **New phone booking** (`/jobs/new`): address search, stops, ASAP or later, vehicle, payment, notes and a live
  fare estimate. A phone number that belongs to a passenger account links the booking to it.
- **Booking page** (`/jobs/<id>`): details, the full audit timeline, and actions that depend on the status:
  assign (available drivers, matching vehicle and nearest first), reassign, return to queue, no-show,
  cancel with a reason, edit details, correct the final fare.
- **Address search** uses Google Places when `GOOGLE_MAPS_API_KEY` is set (server-side only), otherwise the free
  Photon/OpenStreetMap service, which is fine for development but not production volumes.

## Driver app

- **Sign in** with email and password, or a one-time code by SMS (accounts are created by the operator, not
  in the app).
- **Shift screen:** pick a vehicle (`driver_set_vehicle`: one of the operator's, not in use by another online
  driver), then go online. The database refuses to put a driver online without a vehicle. The screen stays
  awake while online.
- **Location:** background tracking with a foreground notification on Android, every 5 s while waiting and
  every 2 s on a job; off when offline. Sent through `driver_update_location`, which ignores late fixes.
- **Offers:** full-screen with a sound, vibration and countdown; pickup distance, trip length, fare and payment.
  Accept or decline (`respond_to_offer`). Once the countdown runs out the server refuses a late answer.
- **Job screen:** navigate with Google Maps, Apple Maps or Waze; call the passenger; Arrived → Start trip →
  Complete (confirm or change the fare); no-show; hand the job back to dispatch with a reason.
- **Poor signal:** job steps tapped with no connection are saved on the phone and sent in order when it returns
  (every 15 s and when the app comes back to the foreground). The RPCs are idempotent, so a retry is safe.
- **Earnings:** today and this week (from Monday), with recent trips.
- **Live updates** over Realtime, falling back to a 10 s refresh while disconnected.

Background location needs a development build (`pnpm --filter @cabdesk/driver exec expo run:android` or
`run:ios`); Expo Go only tracks while the app is open.

## Status

- Step 1 done: monorepo, migrations, RLS, seed.
- Step 2 done: console sign-in and roles, app shell, live driver map.
- Step 3 done: booking creation, job board, booking page with timeline and dispatcher actions.
- Step 4 done: driver app (sign-in, vehicle and shift, background location, offers, job flow, offline queue,
  earnings).
