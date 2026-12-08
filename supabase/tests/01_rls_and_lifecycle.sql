-- RLS and booking lifecycle tests. Runs against the seeded database.
-- Each block runs in a transaction that is rolled back, so blocks are independent.

create or replace function pg_temp.act_as(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', coalesce(p_user::text, ''), true);
  execute 'set local role ' || case when p_user is null then 'anon' else 'authenticated' end;
end $$;

create or replace function pg_temp.check(p_ok boolean, p_msg text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then raise exception 'FAILED: %', p_msg; end if;
  raise notice 'ok - %', p_msg;
end $$;

\set admin      '''10000000-0000-0000-0000-000000000001'''
\set dispatch   '''10000000-0000-0000-0000-000000000002'''
\set driver1    '''20000000-0000-0000-0000-000000000001'''
\set driver2    '''20000000-0000-0000-0000-000000000002'''
\set driver3    '''20000000-0000-0000-0000-000000000003'''
\set driver4    '''20000000-0000-0000-0000-000000000004'''
\set driver5    '''20000000-0000-0000-0000-000000000005'''
\set rider1     '''30000000-0000-0000-0000-000000000001'''
\set rider2     '''30000000-0000-0000-0000-000000000002'''
\set rider3     '''30000000-0000-0000-0000-000000000003'''
\set b_pending  '''50000000-0000-0000-0000-000000000001'''
\set b_phone    '''50000000-0000-0000-0000-000000000002'''
\set b_ontrip   '''50000000-0000-0000-0000-000000000003'''
\set b_prebook  '''50000000-0000-0000-0000-000000000004'''

-- ------------------------------------------------------------ seed sanity
begin;
select pg_temp.check((select array_agg(number order by number) from bookings) = '{1,2,3,4,5,6}', 'booking numbers are sequential');
select pg_temp.check((select count(*) from profiles) = 11, 'auth trigger created 11 profiles');
select pg_temp.check((select status from drivers where id = :driver1) = 'busy', 'driver with accepted job is busy');
select pg_temp.check((select status from drivers where id = :driver2) = 'available', 'driver who completed a job is available');
select pg_temp.check((select count(*) from booking_events where booking_id = :b_ontrip) = 3, 'audit trail: created + 2 transitions');
rollback;

-- ------------------------------------------------------------ anon sees nothing
begin;
select pg_temp.act_as(null);
do $$ begin
  perform 1 from public.bookings;
  raise exception 'FAILED: anon could read bookings';
exception when insufficient_privilege then raise notice 'ok - anon cannot read bookings';
end $$;
rollback;

-- ------------------------------------------------------------ passenger visibility
begin;
select pg_temp.act_as(:rider1);
select pg_temp.check((select count(*) from bookings) = 2, 'passenger sees only own 2 bookings');
select pg_temp.check((select count(*) from drivers) = 0, 'passenger without active trip sees no drivers');
select pg_temp.check((select count(*) from profiles) = 1, 'passenger sees only own profile');
select pg_temp.check((select count(*) from payments) = 1, 'passenger sees own payment');
select pg_temp.check((select count(*) from tariffs) = 3, 'passenger can read tariffs for estimates');
select pg_temp.check((select count(*) from driver_locations) = 0, 'passenger cannot read location history');
rollback;

begin;
select pg_temp.act_as(:rider2);
select pg_temp.check((select count(*) from drivers) = 1, 'passenger on a trip sees their driver');
select pg_temp.check((select plate from vehicles) = 'LD24 MNO', 'passenger on a trip sees the vehicle');
select pg_temp.check((select count(*) from profiles) = 1, 'passenger cannot read the driver''s profile (phone, email)');
rollback;

-- ------------------------------------------------------------ passenger writes
begin;
select pg_temp.act_as(:rider1);
do $$ begin
  insert into public.bookings (operator_id, passenger_id, pickup_address, pickup_point, source, fare_estimate)
  values ('00000000-0000-0000-0000-000000000001', auth.uid(), 'Somewhere', 'SRID=4326;POINT(-0.1 51.5)', 'app', 0.01);
  raise exception 'FAILED: passenger inserted a booking with their own fare';
exception when insufficient_privilege then raise notice 'ok - passengers book through passenger_create_booking only';
end $$;
do $$ begin
  insert into public.bookings (operator_id, passenger_id, pickup_address, pickup_point, source, status, driver_id)
  values ('00000000-0000-0000-0000-000000000001', auth.uid(), 'X', 'SRID=4326;POINT(-0.1 51.5)', 'app',
          'accepted', '20000000-0000-0000-0000-000000000003');
  raise exception 'FAILED: passenger self-assigned a driver';
exception when insufficient_privilege then raise notice 'ok - passenger cannot self-assign a driver';
end $$;
do $$ begin
  update public.profiles set role = 'admin' where id = auth.uid();
  raise exception 'FAILED: passenger promoted themself';
exception when insufficient_privilege then raise notice 'ok - passenger cannot change own role';
end $$;
with u as (update bookings set fare_final = 0 where id = :b_pending returning 1)
select pg_temp.check((select count(*) from u) = 0, 'passenger cannot update booking rows directly');
do $$ begin
  insert into public.booking_events (booking_id, type) values ('50000000-0000-0000-0000-000000000001', 'forged');
  raise exception 'FAILED: passenger wrote an audit event';
exception when insufficient_privilege then raise notice 'ok - audit trail is read-only';
end $$;
rollback;

begin;
select pg_temp.act_as(:rider3);
select passenger_cancel_booking(:b_prebook, 'plans changed');
select pg_temp.check((select status from bookings where id = :b_prebook) = 'cancelled', 'passenger cancels own booking');
do $$ begin
  perform public.passenger_cancel_booking('50000000-0000-0000-0000-000000000001', 'not mine');
  raise exception 'FAILED: cancelled someone else''s booking';
exception when no_data_found then raise notice 'ok - passenger cannot cancel another passenger''s booking';
end $$;
rollback;

-- ------------------------------------------------------------ driver visibility
begin;
select pg_temp.act_as(:driver3);
select pg_temp.check((select count(*) from bookings) = 0, 'driver with no jobs sees no bookings');
select pg_temp.check((select count(*) from drivers) = 1, 'driver sees only own driver row');
select pg_temp.check((select count(*) from vehicles) = 6, 'driver can pick from operator vehicles');
do $$ begin
  perform public.driver_advance_booking('50000000-0000-0000-0000-000000000002', 'driver_arrived');
  raise exception 'FAILED: driver moved someone else''s job';
exception when no_data_found then raise notice 'ok - driver cannot advance another driver''s job';
end $$;
with u as (update drivers set status = 'busy' where id = auth.uid() returning 1)
select pg_temp.check((select count(*) from u) = 0, 'driver cannot write own status directly');
rollback;

begin;
select pg_temp.act_as(:driver1);
do $$ begin
  perform public.driver_set_status('offline');
  raise exception 'FAILED: busy driver went offline';
exception when object_not_in_prerequisite_state then raise notice 'ok - busy driver cannot go offline';
end $$;
rollback;

-- ------------------------------------------------------------ location updates
begin;
select pg_temp.act_as(:driver3);
select driver_update_location(51.52, -0.12, 90, 8.5, now());
select driver_update_location(51.00, -0.50, 0, 0, now() - interval '1 minute');  -- late retry
reset role;
select pg_temp.check(abs(extensions.st_y(current_location::extensions.geometry) - 51.52) < 1e-9,
                     'out-of-order fix does not move the live position')
  from drivers where id = :driver3;
select pg_temp.check((select count(*) from driver_locations where driver_id = :driver3) = 2, 'both fixes kept in history');
rollback;

-- ------------------------------------------------------------ offer: decline then accept, then full job
begin;
-- The dispatch engine (service role) offers booking 1 to driver 3.
insert into offers (id, booking_id, driver_id, expires_at)
values ('60000000-0000-0000-0000-000000000001', :b_pending, :driver3, now() + interval '20 seconds');
update bookings set status = 'offered' where id = :b_pending;
update drivers set status = 'offered' where id = :driver3;

select pg_temp.act_as(:driver3);
select pg_temp.check((select count(*) from bookings) = 1, 'offered driver can see the offered booking');
select pg_temp.check(respond_to_offer('60000000-0000-0000-0000-000000000001', false) = 'declined', 'driver declines');
select pg_temp.check((select count(*) from bookings) = 0, 'after declining the booking is hidden again');
reset role;
select pg_temp.check((select status from bookings where id = :b_pending) = 'pending', 'declined booking returns to pending');
select pg_temp.check((select status from drivers where id = :driver3) = 'available', 'declining driver is available');

insert into offers (id, booking_id, driver_id, expires_at)
values ('60000000-0000-0000-0000-000000000002', :b_pending, :driver4, now() + interval '20 seconds');
update bookings set status = 'offered', offer_attempts = 2 where id = :b_pending;
update drivers set status = 'offered' where id = :driver4;

select pg_temp.act_as(:driver4);
select pg_temp.check(respond_to_offer('60000000-0000-0000-0000-000000000002', true) = 'accepted', 'driver accepts');
select pg_temp.check(respond_to_offer('60000000-0000-0000-0000-000000000002', true) = 'accepted', 'accept is idempotent');
select driver_advance_booking(:b_pending, 'driver_arrived');
select driver_advance_booking(:b_pending, 'on_trip');
select driver_advance_booking(:b_pending, 'completed');
select pg_temp.check(driver_advance_booking(:b_pending, 'completed') = 'completed', 'complete is idempotent');
reset role;
select pg_temp.check((select fare_final from bookings where id = :b_pending) = 14.80, 'no GPS trail: final fare is the estimate');
select pg_temp.check((select status from drivers where id = :driver4) = 'available', 'driver available after completing');
select pg_temp.check((select last_job_completed_at > now() - interval '1 minute' from drivers where id = :driver4), 'last job time updated');
select pg_temp.check(
  (select array_agg(payload ->> 'to' order by id) from booking_events
    where booking_id = :b_pending and type = 'status_changed')
  = '{offered,pending,offered,accepted,driver_arrived,on_trip,completed}', 'full audit trail of transitions');
do $$ begin
  update public.bookings set status = 'pending' where id = '50000000-0000-0000-0000-000000000001';
  raise exception 'FAILED: reopened a completed booking';
exception when check_violation then raise notice 'ok - completed is terminal';
end $$;
rollback;

-- ------------------------------------------------------------ expired offer
begin;
insert into offers (id, booking_id, driver_id, expires_at)
values ('60000000-0000-0000-0000-000000000003', :b_pending, :driver3, now() - interval '1 second');
update bookings set status = 'offered' where id = :b_pending;
update drivers set status = 'offered' where id = :driver3;
select pg_temp.act_as(:driver3);
select pg_temp.check(respond_to_offer('60000000-0000-0000-0000-000000000003', true) = 'expired', 'late accept is refused as expired');
reset role;
select pg_temp.check((select status from bookings where id = :b_pending) = 'pending', 'expired offer returns booking to queue');
rollback;

-- ------------------------------------------------------------ dispatcher
begin;
select pg_temp.act_as(:dispatch);
select pg_temp.check((select count(*) from bookings) = 6, 'dispatcher sees every operator booking');
select pg_temp.check((select count(*) from drivers) = 6, 'dispatcher sees every driver');
select dispatcher_assign_driver(:b_phone, :driver3);  -- reassign from driver 1
reset role;
select pg_temp.check((select driver_id from bookings where id = :b_phone) = :driver3, 'booking reassigned');
select pg_temp.check((select status from drivers where id = :driver1) = 'available', 'old driver freed');
select pg_temp.check((select status from drivers where id = :driver3) = 'busy', 'new driver busy');
select pg_temp.check(exists (select 1 from booking_events where booking_id = :b_phone and type = 'driver_unassigned')
                 and exists (select 1 from booking_events where booking_id = :b_phone and type = 'driver_assigned'
                             and payload ->> 'to' = '20000000-0000-0000-0000-000000000003'),
                     'reassignment is in the audit trail');
rollback;

begin;
select pg_temp.act_as(:dispatch);
do $$ begin
  update public.bookings set status = 'cancelled' where id = '50000000-0000-0000-0000-000000000003';
  raise exception 'FAILED: cancelled a trip in progress';
exception when check_violation then raise notice 'ok - trip in progress cannot be cancelled';
end $$;
do $$ begin
  update public.profiles set role = 'admin' where id = auth.uid();
  raise exception 'FAILED: dispatcher promoted themself';
exception when insufficient_privilege then raise notice 'ok - dispatcher cannot promote themself';
end $$;
rollback;

begin;
select pg_temp.act_as(:admin);
with u as (update profiles set role = 'dispatcher' where id = :driver3 returning 1)
select pg_temp.check((select count(*) from u) = 1, 'admin can change roles in their operator');
rollback;
