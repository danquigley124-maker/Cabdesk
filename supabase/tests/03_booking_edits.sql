-- Dispatcher edits to bookings are audited and limited by trip state.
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

begin;
select pg_temp.act_as('10000000-0000-0000-0000-000000000002');  -- dispatcher
-- phone booking created from the console
insert into bookings (operator_id, passenger_name, passenger_phone, pickup_address, pickup_point,
                      source, payment_method, fare_estimate)
values ('00000000-0000-0000-0000-000000000001', 'Ms Doe', '+447700900999', 'Euston Station',
        'SRID=4326;POINT(-0.1337 51.5282)', 'phone', 'cash', 9.80);
select pg_temp.check((select number from bookings where passenger_phone = '+447700900999') = 7,
                     'console booking gets the next number');
select pg_temp.check((select created_by from bookings where passenger_phone = '+447700900999')
                     = '10000000-0000-0000-0000-000000000002', 'created_by is the dispatcher');

update bookings set pickup_time = now() + interval '2 hours', notes = 'Ring on arrival', fare_estimate = 11.20
 where id = '50000000-0000-0000-0000-000000000001';
select pg_temp.check(
  (select payload ?& array['pickup_time', 'notes', 'fare_estimate'] and not payload ? 'stops'
     and actor_id = '10000000-0000-0000-0000-000000000002'
   from booking_events where booking_id = '50000000-0000-0000-0000-000000000001' and type = 'details_changed'),
  'edits are audited with only the changed fields and the actor');
select pg_temp.check((select (payload -> 'notes' ->> 'to') = 'Ring on arrival' from booking_events
                      where booking_id = '50000000-0000-0000-0000-000000000001' and type = 'details_changed'),
                     'audit keeps from/to values');

update bookings set status = 'cancelled', cancel_reason = 'Customer called to cancel'
 where id = '50000000-0000-0000-0000-000000000001';
select pg_temp.check((select payload ->> 'reason' from booking_events
                      where booking_id = '50000000-0000-0000-0000-000000000001' and type = 'status_changed'
                      order by id desc limit 1) = 'Customer called to cancel', 'cancel reason in the trail');

do $$ begin
  update public.bookings set pickup_address = 'Elsewhere' where id = '50000000-0000-0000-0000-000000000003';
  raise exception 'FAILED: changed the route of a trip in progress';
exception when check_violation then raise notice 'ok - route locked once the trip starts';
end $$;

update bookings set fare_final = 11.00 where id = '50000000-0000-0000-0000-000000000005';
select pg_temp.check(exists (select 1 from booking_events where booking_id = '50000000-0000-0000-0000-000000000005'
                             and type = 'fare_changed'), 'final fare can be corrected after completion');
rollback;

begin;
select pg_temp.act_as('20000000-0000-0000-0000-000000000003');  -- a driver
do $$ begin
  insert into public.bookings (operator_id, passenger_name, pickup_address, pickup_point, source)
  values ('00000000-0000-0000-0000-000000000001', 'x', 'y', 'SRID=4326;POINT(0 51)', 'dispatcher');
  raise exception 'FAILED: driver created a booking';
exception when insufficient_privilege then raise notice 'ok - drivers cannot create bookings';
end $$;
rollback;
