-- CabDesk core schema (spec section 3).
-- Single operator in v1, but every operational row carries operator_id so
-- multi-operator (white label) can be added without a data migration.

create extension if not exists postgis with schema extensions;
create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------- enums
create type public.user_role      as enum ('passenger', 'driver', 'dispatcher', 'admin');
create type public.driver_status  as enum ('offline', 'available', 'offered', 'busy');
create type public.booking_source as enum ('app', 'phone', 'web', 'dispatcher');
create type public.payment_method as enum ('card', 'cash', 'account');
create type public.booking_status as enum (
  'pending', 'offered', 'accepted', 'driver_arrived', 'on_trip', 'completed',
  'cancelled', 'no_show', 'unallocated'
);
create type public.offer_status   as enum ('pending', 'accepted', 'declined', 'expired');
create type public.payment_status as enum ('requires_payment', 'processing', 'succeeded', 'failed', 'refunded', 'partially_refunded');

-- ---------------------------------------------------------------- tables
create table public.operators (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null,
  currency            char(3) not null default 'GBP',
  timezone            text not null default 'Europe/London',
  licence_number      text,                       -- shown on receipts (section 8, compliance)
  settings            jsonb not null default '{
    "auto_dispatch": true,
    "dispatch_radius_m": 5000,
    "offer_timeout_s": 20,
    "max_offer_attempts": 3,
    "unallocated_after_s": 120,
    "prebook_release_min": 15,
    "cancel_grace_s": 120,
    "cancel_fee": 0,
    "location_retention_days": 90
  }'::jsonb,
  next_booking_number bigint not null default 1,
  created_at          timestamptz not null default now()
);

create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  operator_id uuid references public.operators(id),
  role        public.user_role not null default 'passenger',
  name        text,
  phone       text,
  email       text,
  push_token  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index on public.profiles (operator_id, role);

create table public.vehicles (
  id           uuid primary key default gen_random_uuid(),
  operator_id  uuid not null references public.operators(id),
  plate        text not null,
  make         text,
  model        text,
  colour       text,
  seats        smallint not null default 4 check (seats > 0),
  vehicle_type text not null default 'saloon',
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  unique (operator_id, plate)
);

create table public.drivers (
  id                    uuid primary key references public.profiles(id) on delete cascade,
  operator_id           uuid not null references public.operators(id),
  status                public.driver_status not null default 'offline',
  vehicle_id            uuid references public.vehicles(id),
  rating                numeric(3,2),
  current_location      extensions.geography(point, 4326),
  heading               real,
  location_updated_at   timestamptz,
  last_job_completed_at timestamptz,             -- dispatch tie-break: time since last job
  created_at            timestamptz not null default now()
);
create index drivers_location_gix on public.drivers using gist (current_location);
create index on public.drivers (operator_id, status);

create table public.passengers (
  id                     uuid primary key references public.profiles(id) on delete cascade,
  default_payment_method public.payment_method not null default 'card',
  stripe_customer_id     text,
  saved_places           jsonb not null default '[]'::jsonb,
  created_at             timestamptz not null default now()
);

create table public.bookings (
  id               uuid primary key default gen_random_uuid(),
  operator_id      uuid not null references public.operators(id),
  number           bigint not null,
  passenger_id     uuid references public.passengers(id),  -- null for phone bookings
  passenger_name   text,
  passenger_phone  text,
  pickup_address   text not null,
  pickup_point     extensions.geography(point, 4326) not null,
  dropoff_address  text,
  dropoff_point    extensions.geography(point, 4326),
  stops            jsonb not null default '[]'::jsonb,     -- [{address, lat, lng}]
  pickup_time      timestamptz,                            -- null = ASAP
  vehicle_type     text not null default 'saloon',
  notes            text,
  source           public.booking_source not null,
  fare_estimate    numeric(10,2),
  fare_final       numeric(10,2),
  payment_method   public.payment_method not null default 'cash',
  status           public.booking_status not null default 'pending',
  driver_id        uuid references public.drivers(id),
  offer_attempts   integer not null default 0,
  cancel_reason    text,
  created_by       uuid references public.profiles(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  unique (operator_id, number)
);
create index on public.bookings (operator_id, status);
create index on public.bookings (passenger_id, created_at desc);
create index on public.bookings (driver_id, status);
create index on public.bookings (status, pickup_time) where pickup_time is not null;

create table public.booking_events (
  id         bigint generated always as identity primary key,
  booking_id uuid not null references public.bookings(id) on delete cascade,
  type       text not null,                 -- 'created', 'status_changed', 'driver_assigned', ...
  actor_id   uuid references public.profiles(id),
  payload    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index on public.booking_events (booking_id, created_at);

create table public.offers (
  id          uuid primary key default gen_random_uuid(),
  booking_id  uuid not null references public.bookings(id) on delete cascade,
  driver_id   uuid not null references public.drivers(id),
  status      public.offer_status not null default 'pending',
  expires_at  timestamptz not null,
  responded_at timestamptz,
  created_at  timestamptz not null default now()
);
create index on public.offers (driver_id, status);
create index on public.offers (booking_id);
-- one live offer per booking and per driver at any moment
create unique index offers_one_pending_per_booking on public.offers (booking_id) where status = 'pending';
create unique index offers_one_pending_per_driver  on public.offers (driver_id)  where status = 'pending';

create table public.driver_locations (
  id          bigint generated always as identity primary key,
  driver_id   uuid not null references public.drivers(id) on delete cascade,
  point       extensions.geography(point, 4326) not null,
  heading     real,
  speed       real,
  recorded_at timestamptz not null default now()
);
create index on public.driver_locations (driver_id, recorded_at desc);
create index on public.driver_locations (recorded_at);  -- retention purge

create table public.tariffs (
  id                 uuid primary key default gen_random_uuid(),
  operator_id        uuid not null references public.operators(id),
  name               text not null default 'Standard',
  vehicle_type       text not null default 'saloon',
  base               numeric(10,2) not null default 0,
  per_km             numeric(10,2) not null default 0,
  per_minute         numeric(10,2) not null default 0,
  minimum            numeric(10,2) not null default 0,
  waiting_per_minute numeric(10,2) not null default 0,
  surcharges         jsonb not null default '[]'::jsonb,
  active             boolean not null default true,
  created_at         timestamptz not null default now()
);

create table public.payments (
  id                    uuid primary key default gen_random_uuid(),
  booking_id            uuid not null references public.bookings(id),
  stripe_payment_intent text unique,
  amount                numeric(10,2) not null,
  tip                   numeric(10,2) not null default 0,
  status                public.payment_status not null default 'requires_payment',
  created_at            timestamptz not null default now()
);
create index on public.payments (booking_id);

create table public.zones (
  id          uuid primary key default gen_random_uuid(),
  operator_id uuid not null references public.operators(id),
  name        text not null,
  polygon     extensions.geography(polygon, 4326) not null,
  created_at  timestamptz not null default now()
);
create index zones_polygon_gix on public.zones using gist (polygon);
