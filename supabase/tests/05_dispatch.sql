-- Dispatch engine: candidates, ranking, offers, expiry, retries, unallocated, pre-books.
-- Seed: booking 1 (saloon, King's Cross) is pending. Available saloon drivers in
-- range: Priya (2, ~3.2 km) and Maria (4, ~3.9 km). Kofi (5, executive) is on a
-- trip, Ahmed (3) drives an MPV, Sam (1) is busy, Ewa (6) is offline.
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
create or replace function pg_temp.tick() returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  r := public.dispatch_tick();
  reset role;
  return r;
end $$;
create or replace function pg_temp.offered_to(p_booking uuid) returns uuid language sql as $$
  select driver_id from public.offers where booking_id = p_booking and status = 'pending'
$$;
-- Pretend the current offer ran out of time.
create or replace function pg_temp.expire_offer(p_booking uuid) returns void language sql as $$
  update public.offers set expires_at = now() - interval '1 second'
  where booking_id = p_booking and status = 'pending'
$$;

\set b1 '''50000000-0000-0000-0000-000000000001'''
\set b4 '''50000000-0000-0000-0000-000000000004'''
\set b6 '''50000000-0000-0000-0000-000000000006'''
\set sam   '''20000000-0000-0000-0000-000000000001'''
\set priya '''20000000-0000-0000-0000-000000000002'''
\set ahmed '''20000000-0000-0000-0000-000000000003'''
\set maria '''20000000-0000-0000-0000-000000000004'''
\set ewa   '''20000000-0000-0000-0000-000000000006'''

-- ---------------------------------------------------------------- who may run it
begin;
select pg_temp.act_as('10000000-0000-0000-0000-000000000002');  -- dispatcher
do $$ begin
  perform public.dispatch_tick();
  raise exception 'FAILED: a signed-in user ran the dispatch engine';
exception when insufficient_privilege then raise notice 'ok - only the service role runs the engine';
end $$;
rollback;
begin;
select pg_temp.act_as('20000000-0000-0000-0000-000000000002');  -- driver
do $$ begin
  perform public.dispatch_offer('50000000-0000-0000-0000-000000000001', auth.uid());
  raise exception 'FAILED: a driver offered themselves a job';
exception when insufficient_privilege then raise notice 'ok - drivers cannot offer themselves jobs';
end $$;
rollback;

-- ---------------------------------------------------------------- the offer cycle
begin;
select pg_temp.check((select array_agg(driver_id order by rank) from dispatch_candidates(:b1, 5))
                     = array[:priya, :maria]::uuid[], 'candidates: available saloons in range, nearest first');

select pg_temp.check((pg_temp.tick() ->> 'offered')::int = 1, 'tick makes one offer (booking 1; the pre-book is not due)');
select pg_temp.check(pg_temp.offered_to(:b1) = :priya, 'offered to the nearest driver');
select pg_temp.check((select status = 'offered' and offer_attempts = 1 from bookings where id = :b1), 'booking offered, attempt 1');
select pg_temp.check((select status = 'offered' from drivers where id = :priya), 'driver marked offered');
select pg_temp.check((select expires_at - created_at = interval '20 seconds' from offers where booking_id = :b1 and status = 'pending'),
                     'offer expires after 20 seconds');
select pg_temp.check(exists (select 1 from booking_events where booking_id = :b1 and type = 'offer_sent'
                                                            and payload ->> 'driver_id' = :priya), 'offer_sent event written');
select pg_temp.check((select status from bookings where id = :b4) = 'pending', 'pre-book for tomorrow not offered');
select pg_temp.check((select status from bookings where id = :b6) = 'unallocated', 'unallocated job left for the dispatcher');
select pg_temp.check((pg_temp.tick() ->> 'offered')::int = 0, 'a second tick does not offer the job again');

-- Priya declines: next tick goes to Maria, not back to Priya.
select pg_temp.act_as(:priya);
select respond_to_offer((select id from offers where booking_id = '50000000-0000-0000-0000-000000000001' and status = 'pending'), false);
reset role;
select pg_temp.check((select status from drivers where id = :priya) = 'available', 'decline frees the driver');
select pg_temp.check((select actor_id from booking_events where booking_id = :b1 and type = 'offer_declined') = :priya,
                     'decline recorded in the timeline, by the driver');
select pg_temp.tick();
select pg_temp.check(pg_temp.offered_to(:b1) = :maria, 'after a decline the next driver gets the offer');
select pg_temp.check((select offer_attempts from bookings where id = :b1) = 2, 'attempt 2');

-- Maria lets it run out.
select pg_temp.expire_offer(:b1);
select pg_temp.check((pg_temp.tick() ->> 'expired')::int = 1, 'tick expires the overdue offer');
select pg_temp.check((select status from offers where booking_id = :b1 and driver_id = :maria) = 'expired', 'offer marked expired');
select pg_temp.check((select status from drivers where id = :maria) = 'available', 'driver available again after expiry');
select pg_temp.check(exists (select 1 from booking_events where booking_id = :b1 and type = 'offer_expired'), 'offer_expired event written');
select pg_temp.check((select status from bookings where id = :b1) = 'pending', 'nobody else in range: booking waits in the queue');

-- A third driver comes online nearby and lets it expire too: three failures -> unallocated.
update drivers set status = 'available', vehicle_id = '40000000-0000-0000-0000-000000000006',
       current_location = 'SRID=4326;POINT(-0.1250 51.5300)', location_updated_at = now()
 where id = :ewa;
select pg_temp.tick();
select pg_temp.check(pg_temp.offered_to(:b1) = :ewa, 'new driver nearby gets the offer');
select pg_temp.expire_offer(:b1);
select pg_temp.check((pg_temp.tick() ->> 'unallocated')::int = 1, 'third failed offer: booking goes unallocated');
select pg_temp.check((select status from bookings where id = :b1) = 'unallocated', 'booking unallocated');
select pg_temp.check((select payload ->> 'reason' from booking_events where booking_id = :b1 and type = 'dispatch_alert') = 'max_offers',
                     'dispatcher alerted: max offers');

-- Dispatcher returns it to the queue: the count restarts, earlier drivers may be offered again.
update bookings set status = 'pending' where id = :b1;
select pg_temp.check((select offer_attempts from bookings where id = :b1) = 0, 'return to queue resets the attempts');
select pg_temp.tick();
select pg_temp.check(pg_temp.offered_to(:b1) = :ewa, 'and auto dispatch starts again (Ewa is now nearest)');
select pg_temp.act_as(:ewa);
select pg_temp.check(respond_to_offer((select id from offers where booking_id = '50000000-0000-0000-0000-000000000001' and status = 'pending'), true)
                     = 'accepted', 'driver accepts');
reset role;
select pg_temp.check((select status = 'accepted' and driver_id = :ewa from bookings where id = :b1), 'booking assigned');
select pg_temp.check((select status from drivers where id = :ewa) = 'busy', 'driver busy');

-- Ewa hands it back: she is never offered it again.
select pg_temp.act_as(:ewa);
select driver_release_booking('50000000-0000-0000-0000-000000000001', 'flat tyre');
reset role;
select pg_temp.tick();
select pg_temp.check(pg_temp.offered_to(:b1) = :priya, 'a driver who handed the job back is skipped');
rollback;

-- ---------------------------------------------------------------- eligibility
begin;
update drivers set location_updated_at = now() - interval '61 seconds' where id = :priya;
select pg_temp.check(not exists (select 1 from dispatch_candidates(:b1, 5) where driver_id = :priya), 'no fix for 60 s: not offered');
update drivers set location_updated_at = now(), current_location = 'SRID=4326;POINT(-0.3000 51.6000)' where id = :priya;
select pg_temp.check(not exists (select 1 from dispatch_candidates(:b1, 5) where driver_id = :priya), 'outside the radius: not offered');
update operators set settings = settings || '{"dispatch_radius_m": 20000}';
select pg_temp.check(exists (select 1 from dispatch_candidates(:b1, 5) where driver_id = :priya), 'radius comes from the operator settings');
update bookings set vehicle_type = 'mpv' where id = :b1;
select pg_temp.check((select array_agg(driver_id) from dispatch_candidates(:b1, 5)) = array[:ahmed]::uuid[], 'vehicle type must match');
rollback;

begin;
-- Equally close drivers: the one waiting longest since a job goes first.
update drivers set current_location = 'SRID=4326;POINT(-0.1250 51.5290)', location_updated_at = now() where id in (:priya, :maria);
update drivers set current_location = 'SRID=4326;POINT(-0.1251 51.5291)' where id = :maria;
update drivers set last_job_completed_at = now() - interval '5 minutes' where id = :priya;
update drivers set last_job_completed_at = now() - interval '50 minutes' where id = :maria;
select pg_temp.check((select driver_id from dispatch_candidates(:b1, 5) where rank = 1) = :maria,
                     'within the same 250 m band, longest idle first');
rollback;

begin;
-- One driver, two jobs: only one offer, never two at once.
insert into bookings (operator_id, passenger_name, pickup_address, pickup_point, source)
values ('00000000-0000-0000-0000-000000000001', 'Second job', 'St Pancras', 'SRID=4326;POINT(-0.1260 51.5310)', 'phone');
update drivers set status = 'offline' where id = :maria;
select pg_temp.check((pg_temp.tick() ->> 'offered')::int = 1, 'two jobs, one driver: one offer');
select pg_temp.check((select count(*) from offers where driver_id = :priya and status = 'pending') = 1, 'driver holds a single offer');
rollback;

-- ---------------------------------------------------------------- timers and settings
begin;
update bookings set queued_at = now() - interval '121 seconds' where id = :b1;
update drivers set status = 'offline' where id in (:priya, :maria);
select pg_temp.tick();
select pg_temp.check((select status from bookings where id = :b1) = 'unallocated', 'two minutes without a driver: unallocated');
select pg_temp.check((select payload ->> 'reason' from booking_events where booking_id = :b1 and type = 'dispatch_alert') = 'timeout',
                     'dispatcher alerted: timeout');
rollback;

begin;
update bookings set pickup_time = now() + interval '16 minutes' where id = :b4;
select pg_temp.tick();
select pg_temp.check((select status from bookings where id = :b4) = 'pending', 'pre-book 16 min out: still held');
update bookings set pickup_time = now() + interval '14 minutes' where id = :b4;
select pg_temp.tick();
select pg_temp.check(pg_temp.offered_to(:b4) = :ahmed, 'pre-book released 15 min before pickup and offered (MPV)');
rollback;

begin;
-- Released pre-book's two-minute clock starts at release, not at booking time.
update bookings set pickup_time = now() + interval '14 minutes' where id = :b4;
update drivers set status = 'offline' where id = :ahmed;
select pg_temp.tick();
select pg_temp.check((select status from bookings where id = :b4) = 'pending', 'pre-book booked yesterday is not unallocated on release');
rollback;

begin;
update operators set settings = settings || '{"auto_dispatch": false}';
select pg_temp.check(pg_temp.tick() = '{"expired": 0, "offered": 0, "unallocated": 0}', 'auto dispatch off: the engine leaves jobs alone');
rollback;

begin;
update operators set settings = settings || '{"offer_timeout_s": 45}';
select pg_temp.tick();
select pg_temp.check((select expires_at - created_at = interval '45 seconds' from offers where booking_id = :b1 and status = 'pending'),
                     'offer timeout comes from the operator settings');
rollback;

begin;
-- A dispatcher assigning by hand while an offer is out wins; the offer is withdrawn.
select pg_temp.tick();
select pg_temp.act_as('10000000-0000-0000-0000-000000000002');
select dispatcher_assign_driver('50000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000004');
reset role;
select pg_temp.check((select status from offers where booking_id = :b1 and driver_id = :priya) = 'expired', 'manual assign withdraws the offer');
select pg_temp.check((select status from drivers where id = :priya) = 'available', 'offered driver freed');
select pg_temp.check((select status = 'accepted' and driver_id = :maria from bookings where id = :b1), 'manual assign sticks');
select pg_temp.check(exists (select 1 from booking_events where booking_id = :b1 and type = 'offer_expired'
                                                            and payload ->> 'driver_id' = :priya), 'withdrawn offer recorded');
select pg_temp.check((pg_temp.tick() ->> 'offered')::int = 0, 'engine leaves an assigned job alone');
rollback;
