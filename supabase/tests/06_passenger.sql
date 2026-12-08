-- Passenger app backend: quotes, booking, driver details, rating, cancellation.
create or replace function pg_temp.check(p_ok boolean, p_msg text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then raise exception 'FAILED: %', p_msg; end if;
  raise notice 'ok - %', p_msg;
end $$;
create or replace function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  set local role authenticated;
end $$;
create or replace function pg_temp.book(p_ref uuid, p_vehicle text default 'saloon', p_time timestamptz default null)
returns uuid language sql as $$
  select public.passenger_create_booking(p_ref,
    '{"address": "King''s Cross Station", "lat": 51.532, "lng": -0.124}',
    '{"address": "Tate Modern", "lat": 51.5076, "lng": -0.0994}',
    '[]', p_vehicle, p_time)
$$;

-- Fares here are checked without time-of-day surcharges (07_pricing.sql covers those).
update tariffs set surcharges = '[]';

\set rider1 '''30000000-0000-0000-0000-000000000001'''
\set rider2 '''30000000-0000-0000-0000-000000000002'''
\set rider3 '''30000000-0000-0000-0000-000000000003'''
\set ref1 '''aaaaaaaa-0000-0000-0000-000000000001'''

-- ---------------------------------------------------------------- quotes
-- Same routes and numbers as packages/shared/src/pricing.test.ts ("fare parity").
begin;
select pg_temp.act_as(:rider3);
select pg_temp.check((select array_agg(fare order by vehicle_type) from passenger_quote(
  '[{"lat": 51.532, "lng": -0.124}, {"lat": 51.5076, "lng": -0.0994}]')) = array[21.3, 16.3, 13.2],
  'quote King''s Cross to Tate Modern: executive, MPV, saloon');
select pg_temp.check((select fare from passenger_quote(
  '[{"lat": 51.532, "lng": -0.124}, {"lat": 51.5133, "lng": -0.0886}, {"lat": 51.5076, "lng": -0.0994}]')
  where vehicle_type = 'saloon') = 16.1, 'quote via a stop');
select pg_temp.check((select fare from passenger_quote('[{"lat": 51.532, "lng": -0.124}, {"lat": 51.533, "lng": -0.125}]')
  where vehicle_type = 'mpv') = 10.0, 'short trip: minimum fare');
do $$ begin
  perform * from public.passenger_quote('[{"lat": 51.532, "lng": -0.124}]');
  raise exception 'FAILED: quoted without a drop-off';
exception when invalid_parameter_value then raise notice 'ok - a quote needs a pickup and a drop-off';
end $$;
rollback;

-- ---------------------------------------------------------------- booking
begin;
select pg_temp.act_as(:rider3);
select pg_temp.book(:ref1) as b \gset
select pg_temp.check((select status = 'pending' and source = 'app' and fare_estimate = 13.2
                             and passenger_name = 'Noor Haddad' and passenger_phone = '+447700900203'
                      from bookings where id = :'b'), 'booked: fare, name and phone filled in by the database');
select pg_temp.check(pg_temp.book(:ref1) = :'b', 'retrying with the same client ref returns the same booking');
select pg_temp.check((select count(*) from bookings where client_ref = :ref1) = 1, 'and books only once');
select pg_temp.check((select created_by from bookings where id = :'b') = :rider3, 'created_by is the passenger');

select pg_temp.book(gen_random_uuid());
do $$ begin
  perform pg_temp.book(gen_random_uuid());
  raise exception 'FAILED: booked a third car now';
exception when object_not_in_prerequisite_state then raise notice 'ok - at most 2 cars on the way at once';
end $$;
select pg_temp.check(pg_temp.book(gen_random_uuid(), 'saloon', now() + interval '2 days') is not null,
                     'pre-bookings do not count towards that limit');
select pg_temp.book(gen_random_uuid(), 'mpv', now() + interval '3 days') as mpv \gset
select pg_temp.check((select fare_estimate from bookings where id = :'mpv') = 16.3, 'fare follows the vehicle type');
do $$ begin
  perform pg_temp.book(gen_random_uuid(), 'limo', now() + interval '1 day');
  raise exception 'FAILED: booked a vehicle type with no tariff';
exception when invalid_parameter_value then raise notice 'ok - unknown vehicle type refused';
end $$;
do $$ begin
  perform pg_temp.book(gen_random_uuid(), 'saloon', now() - interval '1 hour');
  raise exception 'FAILED: booked in the past';
exception when invalid_parameter_value then raise notice 'ok - pickup time in the past refused';
end $$;
do $$ begin
  perform public.passenger_create_booking(gen_random_uuid(),
    '{"address": "", "lat": 51.5, "lng": -0.1}', '{"address": "B", "lat": 51.5, "lng": -0.1}');
  raise exception 'FAILED: booked without a pickup address';
exception when invalid_parameter_value then raise notice 'ok - every place needs an address';
end $$;
do $$ begin
  perform public.passenger_create_booking(gen_random_uuid(),
    '{"address": "A", "lat": 51.5, "lng": -0.1}', '{"address": "B", "lat": 51.6, "lng": -0.1}',
    '[]', 'saloon', null, 'card');
  raise exception 'FAILED: card booking before payments exist';
exception when feature_not_supported then raise notice 'ok - card bookings wait for the payments step';
end $$;
rollback;

begin;
select pg_temp.act_as('20000000-0000-0000-0000-000000000001');
do $$ begin
  perform pg_temp.book(gen_random_uuid());
  raise exception 'FAILED: a driver booked through the passenger function';
exception when insufficient_privilege then raise notice 'ok - only passengers book through the app function';
end $$;
rollback;

begin;
reset role;
select pg_temp.check(not has_function_privilege('anon', 'public.passenger_quote(jsonb)', 'execute'), 'signed-out visitors cannot get quotes');
rollback;

-- ---------------------------------------------------------------- driver details
begin;
select pg_temp.act_as(:rider2);   -- on a trip with Kofi
select pg_temp.check((select name = 'Kofi' and plate = 'LD24 MNO' and colour = 'Black' and make = 'Mercedes'
                      from passenger_trip_driver('50000000-0000-0000-0000-000000000003')),
                     'passenger sees driver first name and vehicle');
select pg_temp.check(not exists (select 1 from passenger_trip_driver('50000000-0000-0000-0000-000000000002')),
                     'not for someone else''s booking');
select pg_temp.check((select lat is not null from drivers where id = '20000000-0000-0000-0000-000000000005'),
                     'live position from the drivers row during the trip');
rollback;

-- ---------------------------------------------------------------- rating
begin;
select pg_temp.act_as(:rider1);   -- booking 5 completed with Priya yesterday
select passenger_rate_booking('50000000-0000-0000-0000-000000000005', 3, ' Took a long way ');
reset role;
select pg_temp.check((select rating = 3 and rating_comment = 'Took a long way' from bookings
                      where id = '50000000-0000-0000-0000-000000000005'), 'rating saved');
select pg_temp.check((select rating from drivers where id = '20000000-0000-0000-0000-000000000002') = 3.00,
                     'driver rating is the average of rated trips');
select pg_temp.check(exists (select 1 from booking_events where booking_id = '50000000-0000-0000-0000-000000000005' and type = 'rated'),
                     'rating in the timeline');
select pg_temp.act_as(:rider1);
do $$ begin
  perform public.passenger_rate_booking('50000000-0000-0000-0000-000000000001', 5);
  raise exception 'FAILED: rated a trip that has not happened';
exception when no_data_found then raise notice 'ok - only completed trips can be rated';
end $$;
do $$ begin
  perform public.passenger_rate_booking('50000000-0000-0000-0000-000000000005', 6);
  raise exception 'FAILED: rated 6 stars';
exception when invalid_parameter_value then raise notice 'ok - ratings are 1 to 5';
end $$;
rollback;

-- ---------------------------------------------------------------- cancelling
begin;
update operators set settings = settings || '{"cancel_fee": 5, "cancel_grace_s": 120}';
select pg_temp.act_as(:rider1);
select pg_temp.check(passenger_cancel_quote('50000000-0000-0000-0000-000000000001') = 0, 'no driver yet: free to cancel');
select pg_temp.check(passenger_cancel_booking('50000000-0000-0000-0000-000000000001') = 0, 'cancelled for free');
select pg_temp.check(passenger_cancel_booking('50000000-0000-0000-0000-000000000001') = 0, 'cancelling twice is harmless');
reset role;
select pg_temp.check((select cancel_reason from bookings where id = '50000000-0000-0000-0000-000000000001') = 'Cancelled by passenger',
                     'default reason recorded');
rollback;

begin;
update operators set settings = settings || '{"cancel_fee": 5, "cancel_grace_s": 120}';
-- Rider 1 books; Sam accepts; three minutes pass.
select pg_temp.act_as(:rider1);
select pg_temp.book('bbbbbbbb-0000-0000-0000-000000000001') as b \gset
reset role;
update drivers set status = 'available' where id = '20000000-0000-0000-0000-000000000004';
update bookings set status = 'accepted', driver_id = '20000000-0000-0000-0000-000000000004' where id = :'b';
select pg_temp.act_as(:rider1);
select pg_temp.check(passenger_cancel_quote(:'b') = 0, 'driver just accepted: still free');
reset role;
update booking_events set created_at = now() - interval '3 minutes' where booking_id = :'b' and type = 'status_changed';
select pg_temp.act_as(:rider1);
select pg_temp.check(passenger_cancel_quote(:'b') = 5, 'after the grace period: the fee is quoted');
select pg_temp.check(passenger_cancel_booking(:'b', 'changed my mind') = 5, 'and charged on cancelling');
reset role;
select pg_temp.check((select cancellation_fee from bookings where id = :'b') = 5, 'fee recorded on the booking');
select pg_temp.check((select status from drivers where id = '20000000-0000-0000-0000-000000000004') = 'available', 'driver freed');
rollback;

-- ---------------------------------------------------------------- saved places
begin;
select pg_temp.act_as(:rider1);
update passengers set saved_places = '[{"label": "Home", "address": "1 Test Street", "lat": 51.5, "lng": -0.1}]' where id = auth.uid();
select pg_temp.check((select saved_places -> 0 ->> 'label' from passengers where id = auth.uid()) = 'Home', 'passenger saves a place');
do $$ begin
  update public.passengers set saved_places = '{"not": "a list"}' where id = auth.uid();
  raise exception 'FAILED: saved places not a list';
exception when check_violation then raise notice 'ok - saved places must be a list';
end $$;
rollback;
