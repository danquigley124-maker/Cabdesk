-- Passenger app backend (build step 6): quotes and bookings with the fare worked
-- out here rather than trusted from the app, the driver details a passenger may
-- see, ratings, and cancellation with a grace period.

-- ---------------------------------------------------------------- fares
-- Same formula as packages/shared/src/pricing.ts + geo.ts (the console's
-- estimate): haversine distance x 1.3 road factor at 25 km/h, then base +
-- per km + per minute, never below the minimum, to the nearest 0.10.
-- Surcharges and zones arrive with build step 7.
create or replace function public.haversine_km(a_lat double precision, a_lng double precision,
                                               b_lat double precision, b_lng double precision)
returns double precision language sql immutable strict parallel safe set search_path = '' as $$
  select 2 * 6371.0088 * asin(least(1, sqrt(
    sin(radians(b_lat - a_lat) / 2) ^ 2
    + cos(radians(a_lat)) * cos(radians(b_lat)) * sin(radians(b_lng - a_lng) / 2) ^ 2)))
$$;

-- p_points: [{lat, lng}, ...] pickup, stops, drop-off.
create or replace function public.approximate_route(p_points jsonb,
  out distance_km double precision, out duration_min double precision)
language sql immutable set search_path = '' as $$
  with pts as (
    select ord, (p ->> 'lat')::double precision as lat, (p ->> 'lng')::double precision as lng
    from jsonb_array_elements(p_points) with ordinality as t(p, ord)
  ), legs as (
    select public.haversine_km(lag(lat) over w, lag(lng) over w, lat, lng) as km
    from pts window w as (order by ord)
  )
  select coalesce(sum(km), 0) * 1.3, coalesce(sum(km), 0) * 1.3 / 25 * 60 from legs
$$;

create or replace function public.fare_for(t public.tariffs, p_distance_km double precision, p_duration_min double precision)
returns numeric language sql immutable set search_path = '' as $$
  select round(greatest(
    t.base + t.per_km * greatest(p_distance_km, 0)::numeric + t.per_minute * greatest(p_duration_min, 0)::numeric,
    t.minimum), 1)
$$;

-- Prices for every vehicle type the caller's operator offers.
create or replace function public.passenger_quote(p_points jsonb)
returns table (vehicle_type text, tariff_name text, fare numeric, distance_km double precision, duration_min double precision)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_route record;
begin
  if jsonb_typeof(p_points) <> 'array' or jsonb_array_length(p_points) not between 2 and 5
     or exists (select 1 from jsonb_array_elements(p_points) p
                where not coalesce((p ->> 'lat')::double precision between -90 and 90
                               and (p ->> 'lng')::double precision between -180 and 180, false)) then
    raise exception 'need a pickup, a drop-off and up to 3 stops' using errcode = '22023';
  end if;
  select * into v_route from public.approximate_route(p_points);
  return query
    select distinct on (t.vehicle_type) t.vehicle_type, t.name, public.fare_for(t, v_route.distance_km, v_route.duration_min),
           v_route.distance_km, v_route.duration_min
    from public.tariffs t
    where t.operator_id = public.auth_operator_id() and t.active
    order by t.vehicle_type, t.created_at;
end $$;

-- ---------------------------------------------------------------- booking
alter table public.bookings
  add column client_ref       uuid,             -- the app's idempotency key: a retried request books once
  add column rating           smallint check (rating between 1 and 5),
  add column rating_comment   text check (char_length(rating_comment) <= 500),
  add column rated_at         timestamptz,
  add column cancellation_fee numeric(10,2);
create unique index bookings_client_ref on public.bookings (passenger_id, client_ref) where client_ref is not null;

-- Passengers book through this function only (the insert policy goes below),
-- so the fare, name, phone and status cannot be made up by the app.
create or replace function public.passenger_create_booking(
  p_client_ref uuid,
  p_pickup jsonb,                     -- {address, lat, lng}
  p_dropoff jsonb,
  p_stops jsonb default '[]',
  p_vehicle_type text default 'saloon',
  p_pickup_time timestamptz default null,   -- null = as soon as possible
  p_payment_method public.payment_method default 'cash',
  p_notes text default null,
  p_source public.booking_source default 'app'
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_profile public.profiles;
  v_id uuid;
  v_points jsonb;
  v_place jsonb;
  v_fare numeric;
begin
  select * into v_profile from public.profiles where id = auth.uid();
  if not found or v_profile.role <> 'passenger' or v_profile.operator_id is null then
    raise exception 'only passengers can book here' using errcode = '42501';
  end if;
  if p_client_ref is null then
    raise exception 'client_ref is required' using errcode = '22023';
  end if;

  -- A retry of a booking that already went through returns the same booking.
  select id into v_id from public.bookings where passenger_id = auth.uid() and client_ref = p_client_ref;
  if found then
    return v_id;
  end if;

  if p_source not in ('app', 'web') then
    raise exception 'invalid source' using errcode = '22023';
  end if;
  if p_payment_method <> 'cash' then
    -- Card payments arrive with Stripe in build step 8.
    raise exception 'only cash payments are available yet' using errcode = '0A000';
  end if;
  if jsonb_typeof(coalesce(p_stops, '[]')) <> 'array' or jsonb_array_length(coalesce(p_stops, '[]')) > 3 then
    raise exception 'up to 3 stops' using errcode = '22023';
  end if;
  v_points := jsonb_build_array(p_pickup) || coalesce(p_stops, '[]') || jsonb_build_array(p_dropoff);
  for v_place in select * from jsonb_array_elements(v_points) loop
    if coalesce(btrim(v_place ->> 'address'), '') = '' or char_length(v_place ->> 'address') > 300
       or not coalesce((v_place ->> 'lat')::double precision between -90 and 90
                   and (v_place ->> 'lng')::double precision between -180 and 180, false) then
      raise exception 'every place needs an address and a position' using errcode = '22023';
    end if;
  end loop;
  if p_pickup_time is not null
     and (p_pickup_time < now() - interval '1 minute' or p_pickup_time > now() + interval '30 days') then
    raise exception 'pickup time must be in the next 30 days' using errcode = '22023';
  end if;
  if char_length(p_notes) > 500 then
    raise exception 'notes are too long' using errcode = '22023';
  end if;
  -- One person, one car now (and one spare for a companion): stops runaway retries and abuse.
  if p_pickup_time is null and (
       select count(*) from public.bookings
       where passenger_id = auth.uid() and pickup_time is null
         and status in ('pending', 'offered', 'unallocated', 'accepted', 'driver_arrived', 'on_trip')) >= 2 then
    raise exception 'you already have 2 cars on the way' using errcode = '55000';
  end if;

  select q.fare into v_fare from public.passenger_quote(v_points) q where q.vehicle_type = p_vehicle_type;
  if v_fare is null then
    raise exception 'vehicle type % is not available', p_vehicle_type using errcode = '22023';
  end if;

  insert into public.bookings (
    operator_id, passenger_id, passenger_name, passenger_phone,
    pickup_address, pickup_point, dropoff_address, dropoff_point, stops,
    pickup_time, vehicle_type, notes, source, fare_estimate, payment_method, client_ref, created_by)
  values (
    v_profile.operator_id, auth.uid(), v_profile.name, v_profile.phone,
    btrim(p_pickup ->> 'address'),
    extensions.st_setsrid(extensions.st_makepoint((p_pickup ->> 'lng')::float8, (p_pickup ->> 'lat')::float8), 4326)::extensions.geography,
    btrim(p_dropoff ->> 'address'),
    extensions.st_setsrid(extensions.st_makepoint((p_dropoff ->> 'lng')::float8, (p_dropoff ->> 'lat')::float8), 4326)::extensions.geography,
    coalesce((select jsonb_agg(jsonb_build_object('address', btrim(s ->> 'address'),
                                                  'lat', (s ->> 'lat')::float8, 'lng', (s ->> 'lng')::float8))
              from jsonb_array_elements(p_stops) s), '[]'),
    p_pickup_time, p_vehicle_type, nullif(btrim(p_notes), ''), p_source, v_fare, p_payment_method,
    p_client_ref, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

drop policy "passenger creates own booking" on public.bookings;

-- ---------------------------------------------------------------- the driver
-- What a passenger may know about their driver: no phone or email (calls go
-- through masked numbers, build step 9). Live position comes from the drivers
-- row, which the passenger can read during the trip.
drop policy "passenger reads assigned driver" on public.profiles;

create or replace function public.passenger_trip_driver(p_booking uuid)
returns table (driver_id uuid, name text, rating numeric, make text, model text, colour text,
               plate text, vehicle_type text)
language sql stable security definer set search_path = '' as $$
  select d.id, split_part(coalesce(p.name, 'Your driver'), ' ', 1), d.rating,
         v.make, v.model, v.colour, v.plate, v.vehicle_type
  from public.bookings b
  join public.drivers d on d.id = b.driver_id
  join public.profiles p on p.id = d.id
  left join public.vehicles v on v.id = d.vehicle_id
  where b.id = p_booking and b.passenger_id = auth.uid()
$$;

-- ---------------------------------------------------------------- rating
create or replace function public.passenger_rate_booking(p_booking uuid, p_rating int, p_comment text default null)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_driver uuid;
begin
  if p_rating not between 1 and 5 then
    raise exception 'rating is 1 to 5' using errcode = '22023';
  end if;
  update public.bookings
     set rating = p_rating, rating_comment = nullif(btrim(p_comment), ''), rated_at = now()
   where id = p_booking and passenger_id = auth.uid() and status = 'completed'
     and (rated_at is null or rated_at > now() - interval '7 days')   -- can change their mind for a week
  returning driver_id into v_driver;
  if not found then
    raise exception 'booking not found or cannot be rated' using errcode = 'P0002';
  end if;
  insert into public.booking_events (booking_id, type, actor_id, payload)
  values (p_booking, 'rated', auth.uid(), jsonb_build_object('rating', p_rating));
  -- Driver's rating: average of their last 200 rated trips.
  update public.drivers set rating = (
    select round(avg(r.rating), 2) from (
      select rating from public.bookings
      where driver_id = v_driver and rating is not null
      order by rated_at desc limit 200) r)
  where id = v_driver;
end $$;

-- ---------------------------------------------------------------- cancelling
-- Free until a driver has been on the way for cancel_grace_s; then the
-- operator's cancel_fee. The fee is recorded here and charged with build step 8.
create or replace function public.cancellation_fee_for(p_booking public.bookings)
returns numeric language sql stable security definer set search_path = '' as $$
  select case
    when p_booking.status in ('accepted', 'driver_arrived')
         and coalesce((select max(e.created_at) from public.booking_events e
                       where e.booking_id = p_booking.id and e.type = 'status_changed'
                         and e.payload ->> 'to' = 'accepted'), p_booking.updated_at)
             < now() - make_interval(secs => coalesce((o.settings ->> 'cancel_grace_s')::int, 120))
    then coalesce((o.settings ->> 'cancel_fee')::numeric, 0)
    else 0 end
  from public.operators o where o.id = p_booking.operator_id
$$;

create or replace function public.passenger_cancel_quote(p_booking uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select public.cancellation_fee_for(b) from public.bookings b
  where b.id = p_booking and b.passenger_id = auth.uid()
$$;

-- Now returns the fee charged. Idempotent: cancelling again returns the same fee.
drop function public.passenger_cancel_booking(uuid, text);
create function public.passenger_cancel_booking(p_booking uuid, p_reason text default null)
returns numeric
language plpgsql security definer set search_path = '' as $$
declare
  v_booking public.bookings;
  v_fee numeric;
begin
  select * into v_booking from public.bookings
   where id = p_booking and passenger_id = auth.uid() for update;
  if not found then
    raise exception 'booking not found or cannot be cancelled' using errcode = 'P0002';
  end if;
  if v_booking.status = 'cancelled' then
    return coalesce(v_booking.cancellation_fee, 0);
  end if;
  if v_booking.status not in ('pending', 'offered', 'unallocated', 'accepted', 'driver_arrived') then
    raise exception 'booking not found or cannot be cancelled' using errcode = 'P0002';
  end if;
  v_fee := public.cancellation_fee_for(v_booking);
  update public.bookings
     set status = 'cancelled', cancel_reason = coalesce(nullif(btrim(p_reason), ''), 'Cancelled by passenger'),
         cancellation_fee = nullif(v_fee, 0)
   where id = p_booking;
  return v_fee;
end $$;

-- ---------------------------------------------------------------- saved places
alter table public.passengers add constraint saved_places_shape
  check (jsonb_typeof(saved_places) = 'array' and jsonb_array_length(saved_places) <= 10);

-- ---------------------------------------------------------------- grants
revoke execute on function
  public.haversine_km(double precision, double precision, double precision, double precision),
  public.approximate_route(jsonb),
  public.fare_for(public.tariffs, double precision, double precision),
  public.passenger_quote(jsonb),
  public.passenger_create_booking(uuid, jsonb, jsonb, jsonb, text, timestamptz, public.payment_method, text, public.booking_source),
  public.passenger_trip_driver(uuid),
  public.passenger_rate_booking(uuid, int, text),
  public.cancellation_fee_for(public.bookings),
  public.passenger_cancel_quote(uuid),
  public.passenger_cancel_booking(uuid, text)
from public, anon, authenticated;
grant execute on function
  public.passenger_quote(jsonb),
  public.passenger_create_booking(uuid, jsonb, jsonb, jsonb, text, timestamptz, public.payment_method, text, public.booking_source),
  public.passenger_trip_driver(uuid),
  public.passenger_rate_booking(uuid, int, text),
  public.passenger_cancel_quote(uuid),
  public.passenger_cancel_booking(uuid, text)
to authenticated;
