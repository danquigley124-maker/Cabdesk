# CabDesk

Cloud taxi dispatch: a web dispatch console, a driver app and a passenger app on Supabase.

| Path | What |
| --- | --- |
| `apps/console` | Dispatch console (Next.js 16, Tailwind) |
| `apps/driver` | Driver app (Expo) |
| `apps/passenger` | Passenger app (Expo) |
| `packages/shared` | Types, booking status rules, typed RPC client |
| `packages/edge-functions` | Tests and typecheck for the Edge Functions |
| `supabase/` | Migrations, RLS, seed data, SQL tests, Edge Functions |

## Getting started

```bash
pnpm install
pnpm dlx supabase start          # local Supabase in Docker: applies migrations + seed
cp .env.example apps/console/.env.local   # fill in the anon key printed by `supabase start`
cp .env.example apps/driver/.env.local    # on a phone, use your computer's LAN IP instead of 127.0.0.1
cp .env.example apps/passenger/.env.local
pnpm --filter @cabdesk/console dev
pnpm --filter @cabdesk/driver start
pnpm --filter @cabdesk/passenger start   # press w for the web booking page
```

Demo logins (password `password123`): `admin@`, `dispatch@`, `driver1@` … `driver6@`, `rider1@` … `rider3@` – all `@cabdesk.test`.

## Tests

```bash
pnpm db:test                         # migrations + seed + 157 RLS / lifecycle / dispatch / passenger checks on plain Postgres + PostGIS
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
  cancel with a reason, edit details, correct the final fare, approve or turn down a driver's fare change. Completed
  trips show the meter breakdown. The job board flags fare changes waiting for a decision.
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
  Complete; no-show; hand the job back to dispatch with a reason. While on the trip a live meter shows the
  running fare (see Pricing). After completing, the screen shows the fare to collect and lets the driver ask the
  office for a change.
- **Poor signal:** job steps tapped with no connection are saved on the phone and sent in order when it returns
  (every 15 s and when the app comes back to the foreground). The RPCs are idempotent, so a retry is safe.
- **Earnings:** today and this week (from Monday), with recent trips.
- **Live updates** over Realtime, falling back to a 10 s refresh while disconnected.

Background location needs a development build (`pnpm --filter @cabdesk/driver exec expo run:android` or
`run:ios`); Expo Go only tracks while the app is open.

## Passenger app

Also serves as the **web booking page**: `pnpm --filter @cabdesk/passenger exec expo export -p web` builds a static
site you can host anywhere.

- **Sign up / sign in** with a code by SMS (local numbers get `EXPO_PUBLIC_DEFAULT_COUNTRY_CODE`, 44 by default),
  then a name for the driver to ask for. Email + password still works for the demo accounts.
- **Book:** destination and pickup by search or current location, saved places, up to 3 stops, now or a 15-minute
  slot up to 3 days ahead, car type with its price, a note for the driver. Prices come from the database
  (`passenger_quote`), and `passenger_create_booking` works the fare out again, so the app can't set its own.
  A retried tap books once.
- **Track:** status, live car on the map (Apple Maps on iOS, Google Maps on Android, a simple diagram on the web),
  driver first name, rating, car and plate, rough ETA. Updates over Realtime, with a 10 s refresh fallback.
- **Cancel:** free until the driver has been on the way for `cancel_grace_s` (120 s), then `cancel_fee`. The fee
  is shown before confirming and recorded on the booking; charging it comes with payments.
- **After:** final fare, 1–5 star rating with a comment (feeds the driver's average), trip history, book again or
  book the way back.
- **Account:** name, Home and Work (or more) saved places, sign out.

Passengers can no longer read their driver's profile (phone, email); `passenger_trip_driver` returns only what
they need. Address search goes through the `places` Edge Function, so the Google key stays server-side:
`supabase functions deploy places` (it uses Photon/OpenStreetMap until `GOOGLE_MAPS_API_KEY` is set).
For Android builds set `GOOGLE_MAPS_ANDROID_API_KEY` (an Android-restricted Maps SDK key) when building.

The Edge Functions can't import `packages/shared`, so `pnpm sync:edge` copies what they need into
`supabase/functions/_shared`; a test fails if a copy is out of date.

## Dispatch engine

Runs in the database (`supabase/migrations/20261208000003_dispatch_engine.sql`), so choosing a driver,
creating the offer and moving the booking happen under one set of row locks (`for update skip locked`:
two schedulers running at once never double-offer a driver). `dispatch_tick()` runs every 5 seconds:

1. Expires offers past their deadline (booking back to the queue, driver available).
2. Moves a job to **unallocated** after 3 failed offers or 2 minutes in the queue. Every open console
   shows a toast with a chime, and a red count in the sidebar until it is dealt with.
3. Offers each due job to the best driver: available, the booked vehicle type, a location fix from the
   last 60 s, within the radius, not already offered this job, and not someone who handed it back.
   Ranked by distance in 250 m bands, then by time since their last job. The offer lasts 20 s.

Pre-booked jobs are released 15 minutes before pickup, and their 2-minute clock starts then. A dispatcher
returning a job to the queue restarts the count. Manual assign, reassign and cancel always win; an open offer
is withdrawn. Every offer, decline, lapse and alert is in the booking's timeline. All the numbers are
operator settings (`operators.settings`: `auto_dispatch`, `dispatch_radius_m`, `offer_timeout_s`,
`max_offer_attempts`, `unallocated_after_s`, `prebook_release_min`).

**Scheduling.** The migration schedules `dispatch_tick()` with pg_cron every 5 seconds (enable the
pg_cron extension in the Supabase dashboard first if the migration reports it missing).

**Road ETAs (optional).** The `dispatch` Edge Function re-ranks the nearest five drivers by driving time
from the Google Routes API, the successor to the Directions API, using the same rule in 1-minute bands. To use it:

```bash
supabase secrets set GOOGLE_MAPS_API_KEY=...      # Routes API enabled on the key
supabase functions deploy dispatch
```

Then point the schedule at the function instead of the SQL tick. The service role key goes in Vault, never in the apps:

```sql
select vault.create_secret('<service role key>', 'service_role_key');
select cron.schedule('cabdesk-dispatch', '5 seconds', $$
  select net.http_post(
    url := 'https://<project-ref>.supabase.co/functions/v1/dispatch',
    headers := jsonb_build_object('Authorization', 'Bearer ' ||
      (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key')))
$$);
```

If the Routes API fails or times out, that run falls back to straight-line distance.

## Pricing

The database prices everything (`supabase/migrations/20261208000005_pricing.sql`); the apps only display it.

- **Tariffs** per vehicle type: base, per km, per minute, minimum, waiting per minute. **Surcharges** live in the
  tariff: a multiplier or a fixed amount, limited to local times (which may run past midnight, e.g. 22:00–06:00)
  and/or a zone (pickup, drop-off or either end, e.g. an airport).
- **Quotes:** `quote_fares(points, pickup_time)` prices a route for every vehicle type with the surcharges that apply
  at the pickup time. The console form, the passenger app and bookings all use it, so the price shown is the price
  saved. Distance is straight line × 1.3 at 25 km/h until road routing is switched on.
- **Fare:** `max(base + km + minutes + waiting, minimum) × multipliers + fixed extras`, to the nearest 10p.
  `fare_total()` in SQL and `meterFare()` in `packages/shared` must agree (parity tests on both sides).
- **Meter:** the driver app counts distance from GPS fixes (ignoring poor accuracy, drift and jumps) and shows a
  running fare. It's only a display: at completion the server works out the final fare from the GPS trail it
  stored (`trip_meter`), the time from Start trip to Complete, and waiting beyond `settings.free_waiting_min`
  (default 3) after arriving. With too little GPS data it uses the booked estimate. The breakdown is kept in
  `bookings.meter`. A completion sent late from the offline queue uses the time it was tapped.
- **Fare changes:** a driver can ask for a different fare within 24 hours (`driver_request_fare_adjustment`); a
  dispatcher approves or turns it down (`dispatcher_decide_fare_adjustment`). Both are on the booking's timeline.

## Status

- Step 1 done: monorepo, migrations, RLS, seed.
- Step 2 done: console sign-in and roles, app shell, live driver map.
- Step 3 done: booking creation, job board, booking page with timeline and dispatcher actions.
- Step 4 done: driver app (sign-in, vehicle and shift, background location, offers, job flow, offline queue,
  earnings).
- Step 5 done: dispatch engine (auto dispatch, offer expiry, retries, unallocated alerts, pre-book release,
  optional road-ETA ranking).
- Step 6 done: passenger app and web booking page (SMS sign-up, booking with server-side fares, live tracking,
  cancel with fee, rating, history, saved places).
- Step 7 done: pricing (surcharges by time and zone, server quotes everywhere, live meter in the driver app,
  final fare from the GPS trail, fare change requests and approvals).
