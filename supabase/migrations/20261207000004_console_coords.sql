-- PostgREST and Realtime send PostGIS columns as hex EWKB, which browsers
-- can't read without a parser. Expose plain lat/lng alongside them, kept in
-- step by Postgres, for the console map and the apps.

alter table public.drivers
  add column lat double precision
    generated always as (extensions.st_y(current_location::extensions.geometry)) stored,
  add column lng double precision
    generated always as (extensions.st_x(current_location::extensions.geometry)) stored;

alter table public.bookings
  add column pickup_lat double precision
    generated always as (extensions.st_y(pickup_point::extensions.geometry)) stored,
  add column pickup_lng double precision
    generated always as (extensions.st_x(pickup_point::extensions.geometry)) stored,
  add column dropoff_lat double precision
    generated always as (extensions.st_y(dropoff_point::extensions.geometry)) stored,
  add column dropoff_lng double precision
    generated always as (extensions.st_x(dropoff_point::extensions.geometry)) stored;

-- Realtime UPDATE payloads must carry the full row so the map can merge them.
alter table public.drivers  replica identity full;
alter table public.bookings replica identity full;
