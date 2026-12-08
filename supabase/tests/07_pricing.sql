-- Pricing: surcharges, quotes, the trip meter, final fares, fare change requests.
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
-- A London wall-clock time today, as a timestamptz.
create or replace function pg_temp.london(p_time text) returns timestamptz language sql as $$
  select ((now() at time zone 'Europe/London')::date + p_time::time) at time zone 'Europe/London'
$$;

-- Seed surcharges (06_passenger.sql clears them).
update tariffs set surcharges =
  '[{"name": "Night (22:00-06:00)", "type": "multiplier", "value": 1.25, "from": "22:00", "to": "06:00"},
    {"name": "Airport pickup", "type": "fixed", "value": 5.00, "zone": "Heathrow"}]'
where name = 'Standard';

\set op '''00000000-0000-0000-0000-000000000001'''
\set sam '''20000000-0000-0000-0000-000000000001'''
\set b2 '''50000000-0000-0000-0000-000000000002'''
\set kx_tate '''[{"lat": 51.532, "lng": -0.124}, {"lat": 51.5076, "lng": -0.0994}]'''

-- ---------------------------------------------------------------- the formula
-- Same numbers as "meterFare parity" in packages/shared/src/pricing.test.ts.
select pg_temp.check(fare_total('{"base":3.5,"per_km":1.6,"per_minute":0.3,"minimum":8,"waiting_per_minute":0.4,"multiplier":1.25,"extras":[{"name":"Airport pickup","amount":5}]}',
                                4.1637, 9.99, 2.5) = 22.7, 'fare: night multiplier, airport extra and waiting time');
select pg_temp.check(fare_total('{"base":3.5,"per_km":1.6,"per_minute":0.3,"minimum":8,"waiting_per_minute":0.4,"multiplier":1,"extras":[]}',
                                0.5, 1, 0) = 8.0, 'fare: minimum');
select pg_temp.check(fare_total('{"base":4.5,"per_km":2.0,"per_minute":0.35,"minimum":10,"waiting_per_minute":0.45,"multiplier":1.5,"extras":[{"name":"a","amount":2.5},{"name":"b","amount":1}]}',
                                12.345, 31.2, 7) = 68.4, 'fare: MPV, two extras');
select pg_temp.check(fare_total('{"base":3.5,"per_km":1.6,"per_minute":0.3,"minimum":8,"waiting_per_minute":0.4,"multiplier":2,"extras":[{"name":"x","amount":1}]}',
                                0, 0, 0) = 17.0, 'fare: minimum applies before multipliers and extras');

-- ---------------------------------------------------------------- surcharges
select pg_temp.check((pricing_context(:op, 'saloon', 'SRID=4326;POINT(-0.124 51.532)', null, pg_temp.london('12:00')) ->> 'multiplier')::numeric = 1,
                     'midday: no night rate');
select pg_temp.check((pricing_context(:op, 'saloon', 'SRID=4326;POINT(-0.124 51.532)', null, pg_temp.london('23:30')) ->> 'multiplier')::numeric = 1.25,
                     '23:30: night rate');
select pg_temp.check((pricing_context(:op, 'saloon', 'SRID=4326;POINT(-0.124 51.532)', null, pg_temp.london('05:59')) ->> 'multiplier')::numeric = 1.25,
                     'night rate wraps past midnight');
select pg_temp.check((pricing_context(:op, 'saloon', 'SRID=4326;POINT(-0.124 51.532)', null, pg_temp.london('06:00')) ->> 'multiplier')::numeric = 1,
                     'and ends at 06:00');
select pg_temp.check((pricing_context(:op, 'saloon', 'SRID=4326;POINT(-0.4543 51.4700)', null, pg_temp.london('12:00')) -> 'extras' -> 0 ->> 'amount')::numeric = 5,
                     'pickup at Heathrow: airport extra');
select pg_temp.check(jsonb_array_length(pricing_context(:op, 'saloon', 'SRID=4326;POINT(-0.124 51.532)', 'SRID=4326;POINT(-0.4543 51.4700)',
                                                        pg_temp.london('12:00')) -> 'extras') = 0,
                     'drop-off at Heathrow: no pickup extra');
select pg_temp.check((pricing_context(:op, 'mpv', 'SRID=4326;POINT(-0.4543 51.4700)', null, pg_temp.london('23:30')) ->> 'multiplier')::numeric = 1,
                     'surcharges belong to their tariff (MPV has none)');
select pg_temp.check(pricing_context(:op, 'limo', 'SRID=4326;POINT(-0.124 51.532)', null, now()) is null, 'no tariff: no price');

-- ---------------------------------------------------------------- quotes
select fare_total('{"base":3.5,"per_km":1.6,"per_minute":0.3,"minimum":8,"waiting_per_minute":0.4,"multiplier":1,"extras":[]}',
                  r.distance_km, r.duration_min) + 5 as heathrow
from approximate_route('[{"lat": 51.4700, "lng": -0.4543}, {"lat": 51.4723, "lng": -0.4880}]') r \gset
begin;
select pg_temp.act_as('30000000-0000-0000-0000-000000000003');
select pg_temp.check((select fare from quote_fares(:kx_tate, pg_temp.london('12:00')) where vehicle_type = 'saloon') = 13.2,
                     'quote at midday: 13.20');
select pg_temp.check((select fare from quote_fares(:kx_tate, pg_temp.london('23:30')) where vehicle_type = 'saloon') = 16.4,
                     'same trip at 23:30: night rate, 16.40');
select pg_temp.check((select surcharges -> 0 ->> 'name' from quote_fares(:kx_tate, pg_temp.london('23:30')) where vehicle_type = 'saloon')
                     = 'Night (22:00-06:00)', 'quote names the surcharge');
select pg_temp.check((select fare from quote_fares('[{"lat": 51.4700, "lng": -0.4543}, {"lat": 51.4723, "lng": -0.4880}]', pg_temp.london('12:00'))
                      where vehicle_type = 'saloon')
                     = :heathrow,
                     'Heathrow pickup: the metered fare plus the 5.00 airport extra');
select passenger_create_booking(gen_random_uuid(), '{"address": "King''s Cross", "lat": 51.532, "lng": -0.124}',
  '{"address": "Tate Modern", "lat": 51.5076, "lng": -0.0994}', '[]', 'saloon', pg_temp.london('23:30') + interval '1 day') as b \gset
reset role;
select pg_temp.check((select fare_estimate from bookings where id = :'b') = 16.4, 'pre-booking for 23:30 is priced at the night rate');
rollback;

begin;
select pg_temp.act_as('10000000-0000-0000-0000-000000000002');
select pg_temp.check((select count(*) from quote_fares(:kx_tate, null)) = 3, 'dispatchers get quotes too (console)');
reset role;
select pg_temp.check(not has_function_privilege('anon', 'public.quote_fares(jsonb, timestamptz)', 'execute'), 'not signed out');
rollback;

-- ---------------------------------------------------------------- the meter
begin;
-- Sam has booking 2 (Oxford Street -> Paddington, estimate 12.40, cash).
select pg_temp.act_as(:sam);
select driver_advance_booking(:b2, 'driver_arrived');
select pg_temp.check(driver_trip_pricing(:b2) ->> 'tariff_name' = 'Standard', 'driver gets the trip''s pricing for the meter');
select driver_advance_booking(:b2, 'on_trip');
reset role;
-- Arrived 15 minutes ago, set off 8 minutes ago: 7 min wait, 3 free, 4 charged.
update booking_events set created_at = now() - interval '15 minutes' where booking_id = :b2 and type = 'status_changed' and payload ->> 'to' = 'driver_arrived';
update booking_events set created_at = now() - interval '8 minutes' where booking_id = :b2 and type = 'status_changed' and payload ->> 'to' = 'on_trip';
-- GPS trail along Oxford Street to Paddington, one fix every 48 s.
insert into driver_locations (driver_id, point, recorded_at)
select :sam, extensions.st_setsrid(extensions.st_makepoint(-0.1340 - 0.0419 * g / 10.0, 51.5165 - 0.0011 * g / 10.0), 4326)::extensions.geography,
       now() - interval '8 minutes' + make_interval(secs => 48 * g)
from generate_series(0, 10) g;
-- Fixes from before the trip don't count.
insert into driver_locations (driver_id, point, recorded_at)
values (:sam, 'SRID=4326;POINT(-0.10 51.50)', now() - interval '12 minutes');
select pg_temp.act_as(:sam);
select pg_temp.check((driver_trip_pricing(:b2) ->> 'waiting_min')::numeric = 4, 'waiting time: 7 minutes at the pickup, 3 free');
select driver_advance_booking(:b2, 'completed');
reset role;
select meter from bookings where id = :b2 \gset
select pg_temp.check((:'meter'::jsonb ->> 'source') = 'gps' and (:'meter'::jsonb ->> 'points')::int = 11, 'meter from the GPS trail (11 fixes)');
select pg_temp.check((:'meter'::jsonb ->> 'distance_km')::numeric between 2.85 and 3.0, 'distance driven ~2.9 km');
select pg_temp.check((:'meter'::jsonb ->> 'duration_min')::numeric = 8, 'trip time 8 minutes');
select pg_temp.check((select fare_final from bookings where id = :b2)
                     = fare_total(:'meter'::jsonb -> 'pricing', (:'meter'::jsonb ->> 'distance_km')::float8, 8, 4),
                     'final fare = tariff applied to distance, time and waiting');
-- ~3.50 + 2.9 km x 1.60 + 8 min x 0.30 + 4 min waiting x 0.40 = ~12.20 (x 1.25 at night)
select pg_temp.check((select fare_final between 12 and 15.5 from bookings where id = :b2), 'which comes to about 12.20 by day');
rollback;

begin;
-- Completed from the offline queue a while after the tap: priced to the tap.
select pg_temp.act_as(:sam);
select driver_advance_booking(:b2, 'driver_arrived');
select driver_advance_booking(:b2, 'on_trip');
reset role;
update booking_events set created_at = now() - interval '20 minutes' where booking_id = :b2 and type = 'status_changed' and payload ->> 'to' = 'on_trip';
update booking_events set created_at = now() - interval '21 minutes' where booking_id = :b2 and type = 'status_changed' and payload ->> 'to' = 'driver_arrived';
insert into driver_locations (driver_id, point, recorded_at)
select :sam, extensions.st_setsrid(extensions.st_makepoint(-0.1340 - 0.004 * g, 51.5165), 4326)::extensions.geography,
       now() - interval '20 minutes' + make_interval(mins => g)
from generate_series(0, 10) g;
select pg_temp.act_as(:sam);
select driver_advance_booking(:b2, 'completed', now() - interval '10 minutes');
reset role;
select pg_temp.check((select (meter ->> 'duration_min')::numeric from bookings where id = :b2) = 10, 'delivered late: time stops at the tap');
rollback;

begin;
select pg_temp.act_as(:sam);
select driver_advance_booking(:b2, 'driver_arrived');
select driver_advance_booking(:b2, 'on_trip');
select driver_advance_booking(:b2, 'completed', now() + interval '1 hour');
reset role;
select pg_temp.check((select meter ->> 'source' from bookings where id = :b2) = 'estimate', 'no GPS trail: the meter falls back');
select pg_temp.check((select fare_final from bookings where id = :b2) = 12.40, 'to the quoted estimate');
select pg_temp.check((select (meter ->> 'ended_at')::timestamptz <= now() from bookings where id = :b2), 'a tap time in the future is clamped to now');
rollback;

-- ---------------------------------------------------------------- fare changes
begin;
select pg_temp.act_as(:sam);
select driver_advance_booking(:b2, 'driver_arrived');
select driver_advance_booking(:b2, 'on_trip');
select driver_advance_booking(:b2, 'completed');
select driver_request_fare_adjustment(:b2, 18.50, 'Congestion charge and a long wait in traffic') as adj \gset
select pg_temp.check((select fare_final from bookings where id = :b2) = 12.40, 'asking does not change the fare');
select pg_temp.check((select count(*) from fare_adjustments) = 1, 'driver sees their request');
select pg_temp.check(driver_request_fare_adjustment(:b2, 17, 'Congestion charge only') = :'adj', 'asking again updates the same request');
do $$ begin
  update public.bookings set fare_final = 99 where id = '50000000-0000-0000-0000-000000000002';
  if found then raise exception 'FAILED: driver set the fare directly'; end if;
  raise notice 'ok - drivers cannot set the fare themselves';
end $$;
do $$ begin
  perform public.dispatcher_decide_fare_adjustment((select id from public.fare_adjustments limit 1), true);
  raise exception 'FAILED: driver approved their own request';
exception when no_data_found then raise notice 'ok - drivers cannot approve their own request';
end $$;

select pg_temp.act_as('30000000-0000-0000-0000-000000000001');
select pg_temp.check((select count(*) from fare_adjustments) = 0, 'passengers do not see fare requests');

select pg_temp.act_as('10000000-0000-0000-0000-000000000002');
select pg_temp.check((select requested_fare = 17 and reason = 'Congestion charge only' and current_fare = 12.40 from fare_adjustments),
                     'dispatcher sees the request');
select dispatcher_decide_fare_adjustment(:'adj', true, 'OK, C-charge');
select pg_temp.check((select fare_final from bookings where id = :b2) = 17, 'approved: final fare changed');
select dispatcher_decide_fare_adjustment(:'adj', false);
select pg_temp.check((select status from fare_adjustments where id = :'adj') = 'approved', 'deciding twice changes nothing');
reset role;
select pg_temp.check((select array_agg(type order by id) from booking_events where booking_id = :b2
                      and type in ('fare_adjustment_requested', 'fare_changed', 'fare_adjustment_approved'))
                     = '{fare_changed,fare_adjustment_requested,fare_adjustment_requested,fare_changed,fare_adjustment_approved}',
                     'requests, decision and fare change in the timeline');
rollback;

begin;
select pg_temp.act_as(:sam);
do $$ begin
  perform public.driver_request_fare_adjustment('50000000-0000-0000-0000-000000000005', 20, 'Not my trip');
  raise exception 'FAILED: asked to change another driver''s fare';
exception when no_data_found then raise notice 'ok - only your own completed trips';
end $$;
do $$ begin
  perform public.driver_request_fare_adjustment('50000000-0000-0000-0000-000000000002', 20, 'Still going');
  raise exception 'FAILED: asked before the trip was finished';
exception when no_data_found then raise notice 'ok - only after the trip';
end $$;
rollback;

begin;
select pg_temp.act_as(:sam);
select driver_advance_booking(:b2, 'driver_arrived');
select driver_advance_booking(:b2, 'on_trip');
select driver_advance_booking(:b2, 'completed');
select driver_request_fare_adjustment(:b2, 30, 'Passenger was sick in the car') as adj \gset
select pg_temp.act_as('10000000-0000-0000-0000-000000000002');
select dispatcher_decide_fare_adjustment(:'adj', false, 'Use the cleaning fee process');
select pg_temp.check((select fare_final from bookings where id = :b2) = 12.40, 'rejected: fare unchanged');
select pg_temp.check((select decision_note from fare_adjustments where id = :'adj') = 'Use the cleaning fee process', 'with the dispatcher''s note');
rollback;
