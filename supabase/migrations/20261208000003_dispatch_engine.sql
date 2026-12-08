-- Dispatch engine (spec section 4).
--
-- The engine lives in the database so that choosing a driver, creating the offer
-- and moving the booking happen under one set of row locks. A scheduler calls
-- dispatch_tick() every few seconds (pg_cron below, or the `dispatch` Edge
-- Function, which can re-rank the nearest drivers by road ETA first).
--
-- One tick:
--   1. expires offers past their deadline (booking back to pending, driver available);
--   2. moves bookings to 'unallocated' after max_offer_attempts failed offers or
--      unallocated_after_s in the queue (the dispatcher is alerted by the console);
--   3. offers every due booking to the best available driver.
-- A booking is due when it is pending and ASAP, or pre-booked and within
-- prebook_release_min of its pickup time.

-- ---------------------------------------------------------------- queue clock
-- When the booking (re)entered the dispatch queue. The two-minute clock and the
-- offer count restart when a dispatcher or driver puts a job back in the queue,
-- but not when an offer is declined or expires (offered -> pending).
alter table public.bookings add column queued_at timestamptz not null default now();
create index bookings_dispatch_queue on public.bookings (operator_id, queued_at) where status = 'pending';

create or replace function public.bookings_queue_clock() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'pending' and old.status not in ('pending', 'offered') then
    new.queued_at := clock_timestamp();
    new.offer_attempts := 0;
  end if;
  return new;
end $$;

create trigger bookings_queue_clock before update of status on public.bookings
  for each row execute function public.bookings_queue_clock();

-- ---------------------------------------------------------------- settings
create or replace function public.dispatch_settings(p_operator uuid)
returns table (auto_dispatch boolean, radius_m double precision, offer_timeout interval,
               max_attempts int, unallocated_after interval, prebook_release interval)
language sql stable security definer set search_path = '' as $$
  select coalesce((s ->> 'auto_dispatch')::boolean, true),
         coalesce((s ->> 'dispatch_radius_m')::double precision, 5000),
         make_interval(secs => coalesce((s ->> 'offer_timeout_s')::int, 20)),
         coalesce((s ->> 'max_offer_attempts')::int, 3),
         make_interval(secs => coalesce((s ->> 'unallocated_after_s')::int, 120)),
         make_interval(mins => coalesce((s ->> 'prebook_release_min')::int, 15))
  from (select settings as s from public.operators where id = p_operator) o
$$;

-- When the booking's dispatch clock started: queued, or released for a pre-booking.
create or replace function public.dispatch_started_at(b public.bookings, p_release interval)
returns timestamptz language sql immutable set search_path = '' as $$
  select greatest(b.queued_at, coalesce(b.pickup_time - p_release, b.queued_at))
$$;

-- ---------------------------------------------------------------- candidates
-- Drivers who could take the booking now, best first: available, a vehicle of
-- the booked type, a fix from the last 60 s, inside the radius, not already
-- offered this job since it was queued, and never taken off it. Ranked by distance in 250 m bands, then
-- by time since their last job, so the longest-waiting of several equally
-- close drivers gets the job. (The Edge Function applies the same rule to
-- road ETAs in 1-minute bands: supabase/functions/_shared/dispatch-ranking.ts.)
create or replace function public.dispatch_candidates(p_booking uuid, p_limit int default 5)
returns table (driver_id uuid, distance_m double precision, idle_s double precision,
               lat double precision, lng double precision, rank bigint)
language sql stable security definer set search_path = '' as $$
  with b as (
    select bk.*, s.radius_m
    from public.bookings bk
    cross join lateral public.dispatch_settings(bk.operator_id) s
    where bk.id = p_booking
  ), c as (
    select d.id,
           extensions.st_distance(d.current_location, b.pickup_point) as distance_m,
           extract(epoch from now() - d.last_job_completed_at)::double precision as idle_s,
           extensions.st_y(d.current_location::extensions.geometry) as lat,
           extensions.st_x(d.current_location::extensions.geometry) as lng
    from b
    join public.drivers d on d.operator_id = b.operator_id
    join public.vehicles v on v.id = d.vehicle_id
    where d.status = 'available'
      and v.active and v.vehicle_type = b.vehicle_type
      and d.location_updated_at > now() - interval '60 seconds'
      and extensions.st_dwithin(d.current_location, b.pickup_point, b.radius_m)
      and not exists (
        select 1 from public.offers o
        where o.booking_id = b.id and o.driver_id = d.id and o.created_at >= b.queued_at)
      -- nor a driver who had the job and handed it back (or was taken off it)
      and not exists (
        select 1 from public.booking_events e
        where e.booking_id = b.id and e.type = 'driver_unassigned' and e.payload ->> 'from' = d.id::text)
  )
  select id, distance_m, idle_s, lat, lng,
         row_number() over (order by floor(distance_m / 250), idle_s desc nulls first, distance_m, id)
  from c
  order by 6
  limit p_limit
$$;

-- ---------------------------------------------------------------- offer
-- Offer a booking to a driver: p_driver, or the best candidate when null.
-- Returns the new offer id, or null when nothing was offered (booking not due or
-- being handled by another tick, no eligible driver, driver just taken).
-- Lock order is booking then driver, everywhere, and SKIP LOCKED means two
-- schedulers running at once never wait on each other or double-offer.
create or replace function public.dispatch_offer(p_booking uuid, p_driver uuid default null)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_booking public.bookings;
  v_set record;
  v_driver uuid;
  v_offer uuid;
begin
  select * into v_booking from public.bookings where id = p_booking for update skip locked;
  if not found or v_booking.status <> 'pending' then
    return null;
  end if;
  select * into v_set from public.dispatch_settings(v_booking.operator_id);
  if v_booking.pickup_time > now() + v_set.prebook_release then
    return null;  -- pre-booked, not released yet
  end if;

  select d.id into v_driver
  from public.dispatch_candidates(p_booking, 50) c
  join public.drivers d on d.id = c.driver_id
  where p_driver is null or d.id = p_driver
  order by c.rank
  limit 1
  for update of d skip locked;
  -- The candidate list was read before the lock: check the driver is still free.
  if v_driver is null
     or (select status from public.drivers where id = v_driver) <> 'available' then
    return null;
  end if;

  insert into public.offers (booking_id, driver_id, expires_at)
  values (p_booking, v_driver, now() + v_set.offer_timeout)
  returning id into v_offer;
  update public.drivers set status = 'offered' where id = v_driver;
  update public.bookings set status = 'offered', offer_attempts = offer_attempts + 1
   where id = p_booking;
  insert into public.booking_events (booking_id, type, payload)
  values (p_booking, 'offer_sent', jsonb_build_object(
    'offer_id', v_offer, 'driver_id', v_driver, 'attempt', v_booking.offer_attempts + 1,
    'expires_at', now() + v_set.offer_timeout));
  return v_offer;
end $$;

-- Declined and expired offers go in the booking's audit trail, whichever path
-- ended them (driver's answer, a late answer, the tick, a manual assign).
create or replace function public.offers_audit() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.status in ('declined', 'expired') and old.status = 'pending' then
    insert into public.booking_events (booking_id, type, actor_id, payload)
    values (new.booking_id, 'offer_' || new.status,
            case when new.status = 'declined' then auth.uid() end,
            jsonb_build_object('offer_id', new.id, 'driver_id', new.driver_id));
  end if;
  return new;
end $$;

create trigger offers_audit after update of status on public.offers
  for each row execute function public.offers_audit();

-- ---------------------------------------------------------------- tick
-- Offers past their deadline: expire them. Safe to run at any time.
create or replace function public.dispatch_expire_offers() returns int
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  n int := 0;
begin
  for r in
    select o.id, o.booking_id, o.driver_id from public.offers o
    where o.status = 'pending' and o.expires_at < now()
    order by o.expires_at
    for update skip locked
  loop
    update public.offers set status = 'expired', responded_at = now() where id = r.id;
    update public.drivers set status = 'available' where id = r.driver_id and status = 'offered';
    update public.bookings set status = 'pending' where id = r.booking_id and status = 'offered';
    n := n + 1;
  end loop;
  return n;
end $$;

-- Bookings due for an offer, earliest pickup first.
create or replace function public.dispatch_due_bookings(p_limit int default 100)
returns setof uuid
language sql stable security definer set search_path = '' as $$
  select b.id
  from public.bookings b
  cross join lateral public.dispatch_settings(b.operator_id) s
  where b.status = 'pending' and s.auto_dispatch
    and (b.pickup_time is null or b.pickup_time <= now() + s.prebook_release)
  order by coalesce(b.pickup_time, b.queued_at), b.number
  limit p_limit
$$;

-- p_offer = false runs only the housekeeping (expiry, unallocated): the Edge
-- Function does that, then makes the offers itself with ETA ranking.
create or replace function public.dispatch_tick(p_offer boolean default true)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_expired int;
  v_unallocated int := 0;
  v_offered int := 0;
  r record;
begin
  v_expired := public.dispatch_expire_offers();

  -- Out of attempts or out of time: hand over to the dispatcher.
  for r in
    select b.id, b.offer_attempts >= s.max_attempts as out_of_attempts
    from public.bookings b
    cross join lateral public.dispatch_settings(b.operator_id) s
    where b.status = 'pending' and s.auto_dispatch
      and (b.offer_attempts >= s.max_attempts
           or now() >= public.dispatch_started_at(b, s.prebook_release) + s.unallocated_after)
    for update of b skip locked
  loop
    update public.bookings set status = 'unallocated' where id = r.id;
    insert into public.booking_events (booking_id, type, payload)
    values (r.id, 'dispatch_alert', jsonb_build_object(
      'reason', case when r.out_of_attempts then 'max_offers' else 'timeout' end));
    v_unallocated := v_unallocated + 1;
  end loop;

  if p_offer then
    for r in select id from public.dispatch_due_bookings(200) as id loop
      if public.dispatch_offer(r.id) is not null then
        v_offered := v_offered + 1;
      end if;
    end loop;
  end if;

  return jsonb_build_object('expired', v_expired, 'unallocated', v_unallocated, 'offered', v_offered);
end $$;

-- ---------------------------------------------------------------- grants
-- Only the scheduler (service role) runs the engine. Supabase grants execute
-- on new functions to anon and authenticated by default, so revoke explicitly.
revoke execute on function
  public.bookings_queue_clock(),
  public.offers_audit(),
  public.dispatch_settings(uuid),
  public.dispatch_started_at(public.bookings, interval),
  public.dispatch_candidates(uuid, int),
  public.dispatch_offer(uuid, uuid),
  public.dispatch_expire_offers(),
  public.dispatch_due_bookings(int),
  public.dispatch_tick(boolean)
from public, anon, authenticated;
grant execute on function
  public.dispatch_candidates(uuid, int),
  public.dispatch_offer(uuid, uuid),
  public.dispatch_due_bookings(int),
  public.dispatch_tick(boolean)
to service_role;

-- ---------------------------------------------------------------- schedule
-- Every 5 seconds with pg_cron (Supabase: enabled here; it is a no-op where the
-- extension is not installed, such as the plain-Postgres test runner).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('cabdesk-dispatch', '5 seconds', 'select public.dispatch_tick()');
  end if;
end $$;
