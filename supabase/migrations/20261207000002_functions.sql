-- Helpers, the booking state machine, audit trail and the RPCs the apps call.
-- Apps never write booking status or driver status directly except through
-- these functions (drivers, passengers) or RLS-checked updates (dispatchers);
-- the state machine trigger validates every transition whoever makes it.

-- ---------------------------------------------------------------- identity helpers
-- SECURITY DEFINER so RLS policies can call them without recursing into profiles' own RLS.
create or replace function public.auth_role() returns public.user_role
language sql stable security definer set search_path = '' as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.auth_operator_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select operator_id from public.profiles where id = auth.uid()
$$;

create or replace function public.is_staff(p_operator uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and operator_id = p_operator and role in ('dispatcher', 'admin')
  )
$$;

create or replace function public.is_admin(p_operator uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and operator_id = p_operator and role = 'admin'
  )
$$;

-- True when the caller is a database owner / service role rather than an app user.
create or replace function public.is_privileged() returns boolean
language sql stable set search_path = '' as $$
  select current_user not in ('authenticated', 'anon')
$$;

-- Active = a driver is attached and the trip is not over.
create or replace function public.booking_is_active(s public.booking_status) returns boolean
language sql immutable as $$
  select s in ('accepted', 'driver_arrived', 'on_trip')
$$;

-- Passenger may see the driver/vehicle of their own active booking.
create or replace function public.passenger_can_see_driver(p_driver uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.bookings
    where passenger_id = auth.uid() and driver_id = p_driver
      and status in ('accepted', 'driver_arrived', 'on_trip')
  )
$$;

create or replace function public.passenger_can_see_vehicle(p_vehicle uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.bookings b join public.drivers d on d.id = b.driver_id
    where b.passenger_id = auth.uid() and d.vehicle_id = p_vehicle
      and b.status in ('accepted', 'driver_arrived', 'on_trip')
  )
$$;

create or replace function public.driver_has_pending_offer(p_booking uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.offers
    where booking_id = p_booking and driver_id = auth.uid() and status = 'pending'
  )
$$;

create or replace function public.can_see_booking(p_booking uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.bookings b
    where b.id = p_booking
      and (b.passenger_id = auth.uid()
           or b.driver_id = auth.uid()
           or public.is_staff(b.operator_id))
  ) or public.driver_has_pending_offer(p_booking)
$$;

-- ---------------------------------------------------------------- new user -> profile
-- Role and operator come from app_metadata (settable only with the service key),
-- never from user_metadata, so nobody can sign themselves up as a dispatcher.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_role public.user_role := coalesce((new.raw_app_meta_data ->> 'role')::public.user_role, 'passenger');
  v_operator uuid := (new.raw_app_meta_data ->> 'operator_id')::uuid;
begin
  if v_operator is null then
    -- v1 is single-operator: attach to the only operator if there is exactly one.
    select id into v_operator from public.operators
    where (select count(*) from public.operators) = 1;
  end if;

  insert into public.profiles (id, operator_id, role, name, phone, email)
  values (new.id, v_operator, v_role,
          new.raw_user_meta_data ->> 'name',
          coalesce(new.phone, new.raw_user_meta_data ->> 'phone'),
          new.email);

  if v_role = 'passenger' then
    insert into public.passengers (id) values (new.id);
  elsif v_role = 'driver' then
    insert into public.drivers (id, operator_id) values (new.id, v_operator);
  end if;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Users may edit their own name/phone/push token but not their role or operator.
create or replace function public.guard_profile_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.role, new.operator_id) is distinct from (old.role, old.operator_id)
     and not public.is_privileged()
     and not public.is_admin(old.operator_id) then
    raise exception 'only an admin can change role or operator' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger profiles_guard before update on public.profiles
  for each row execute function public.guard_profile_update();

-- ---------------------------------------------------------------- booking state machine
create or replace function public.booking_transition_allowed(
  p_from public.booking_status, p_to public.booking_status
) returns boolean language sql immutable as $$
  select case p_from
    when 'pending'        then p_to in ('offered', 'accepted', 'cancelled', 'unallocated')
    when 'offered'        then p_to in ('pending', 'accepted', 'cancelled', 'unallocated')
    when 'unallocated'    then p_to in ('pending', 'offered', 'accepted', 'cancelled')
    when 'accepted'       then p_to in ('driver_arrived', 'pending', 'cancelled')
    when 'driver_arrived' then p_to in ('on_trip', 'no_show', 'pending', 'cancelled')
    when 'on_trip'        then p_to in ('completed')
    else false  -- completed, cancelled, no_show are terminal
  end
$$;

create or replace function public.bookings_before_insert() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.operator_id is null then
    new.operator_id := public.auth_operator_id();
  end if;
  -- Sequential per-operator number; the row lock serialises concurrent inserts.
  update public.operators set next_booking_number = next_booking_number + 1
  where id = new.operator_id
  returning next_booking_number - 1 into new.number;
  if new.number is null then
    raise exception 'unknown operator %', new.operator_id;
  end if;
  new.created_by := coalesce(new.created_by, auth.uid());
  if new.status <> 'pending' and not (new.status = 'accepted' and new.driver_id is not null) then
    raise exception 'new bookings start pending (or accepted with a driver)' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger bookings_before_insert before insert on public.bookings
  for each row execute function public.bookings_before_insert();

create or replace function public.bookings_before_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status is distinct from old.status then
    if not public.booking_transition_allowed(old.status, new.status) then
      raise exception 'invalid booking transition % -> %', old.status, new.status
        using errcode = '23514';
    end if;
    -- Back in the dispatch queue: detach the driver.
    if new.status in ('pending', 'offered', 'unallocated') then
      new.driver_id := null;
    end if;
    if new.status = 'accepted' and new.driver_id is null then
      raise exception 'accepted booking needs a driver' using errcode = '23514';
    end if;
  elsif new.driver_id is distinct from old.driver_id
        and not public.booking_is_active(new.status) then
    raise exception 'driver can only be changed on an active booking (use reassign)'
      using errcode = '23514';
  end if;
  new.updated_at := now();
  return new;
end $$;

create trigger bookings_before_update before update on public.bookings
  for each row execute function public.bookings_before_update();

-- Audit trail + keep driver.status and offers consistent with the booking.
create or replace function public.bookings_after_write() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_actor uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    insert into public.booking_events (booking_id, type, actor_id, payload)
    values (new.id, 'created', v_actor,
            jsonb_build_object('status', new.status, 'source', new.source, 'driver_id', new.driver_id));
    if new.driver_id is not null then
      update public.drivers set status = 'busy' where id = new.driver_id;
    end if;
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into public.booking_events (booking_id, type, actor_id, payload)
    values (new.id, 'status_changed', v_actor,
            jsonb_build_object('from', old.status, 'to', new.status,
                               'driver_id', coalesce(new.driver_id, old.driver_id),
                               'reason', new.cancel_reason));
  end if;
  if new.driver_id is distinct from old.driver_id then
    insert into public.booking_events (booking_id, type, actor_id, payload)
    values (new.id, case when new.driver_id is null then 'driver_unassigned' else 'driver_assigned' end,
            v_actor, jsonb_build_object('from', old.driver_id, 'to', new.driver_id));
  end if;
  if new.fare_final is distinct from old.fare_final then
    insert into public.booking_events (booking_id, type, actor_id, payload)
    values (new.id, 'fare_changed', v_actor,
            jsonb_build_object('from', old.fare_final, 'to', new.fare_final));
  end if;

  -- Old driver released (job ended, cancelled, or reassigned away).
  if old.driver_id is not null
     and (new.driver_id is distinct from old.driver_id or not public.booking_is_active(new.status)) then
    update public.drivers
       set status = case when status = 'offline' then 'offline'::public.driver_status else 'available' end,
           last_job_completed_at = case when new.status = 'completed' then now() else last_job_completed_at end
     where id = old.driver_id
       and not exists (  -- unless they still have another active job
         select 1 from public.bookings
         where driver_id = old.driver_id and id <> new.id
           and status in ('accepted', 'driver_arrived', 'on_trip'));
  end if;
  -- New driver now busy.
  if new.driver_id is not null and public.booking_is_active(new.status)
     and new.driver_id is distinct from old.driver_id then
    update public.drivers set status = 'busy' where id = new.driver_id;
  end if;

  -- Leaving 'offered' any way other than through the offer itself: expire it.
  if old.status = 'offered' and new.status <> 'offered' then
    with expired as (
      update public.offers set status = 'expired', responded_at = now()
      where booking_id = new.id and status = 'pending'
      returning driver_id
    )
    update public.drivers d set status = 'available'
    from expired e where d.id = e.driver_id and d.status = 'offered';
  end if;
  return new;
end $$;

create trigger bookings_after_write after insert or update on public.bookings
  for each row execute function public.bookings_after_write();

-- ---------------------------------------------------------------- driver RPCs
create or replace function public.driver_set_status(p_status public.driver_status)
returns public.driver_status
language plpgsql security definer set search_path = '' as $$
declare
  v_current public.driver_status;
begin
  if p_status not in ('offline', 'available') then
    raise exception 'drivers can only go online or offline' using errcode = '42501';
  end if;
  select status into v_current from public.drivers where id = auth.uid() for update;
  if not found then
    raise exception 'not a driver' using errcode = '42501';
  end if;
  if v_current in ('offered', 'busy') then
    raise exception 'finish or decline the current job first' using errcode = '55000';
  end if;
  update public.drivers set status = p_status where id = auth.uid();
  return p_status;
end $$;

create or replace function public.driver_update_location(
  p_lat double precision, p_lng double precision,
  p_heading real default null, p_speed real default null,
  p_recorded_at timestamptz default now()
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_point extensions.geography := extensions.st_setsrid(extensions.st_makepoint(p_lng, p_lat), 4326)::extensions.geography;
begin
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'invalid coordinates' using errcode = '22023';
  end if;
  -- Ignore out-of-order fixes (retries on flaky networks) for the live position.
  update public.drivers
     set current_location = v_point, heading = p_heading, location_updated_at = p_recorded_at
   where id = auth.uid()
     and (location_updated_at is null or location_updated_at <= p_recorded_at);
  if not exists (select 1 from public.drivers where id = auth.uid()) then
    raise exception 'not a driver' using errcode = '42501';
  end if;
  insert into public.driver_locations (driver_id, point, heading, speed, recorded_at)
  values (auth.uid(), v_point, p_heading, p_speed, p_recorded_at);
end $$;

-- Accept or decline an offer. Idempotent: repeating the same answer returns the
-- current offer status instead of failing.
create or replace function public.respond_to_offer(p_offer uuid, p_accept boolean)
returns public.offer_status
language plpgsql security definer set search_path = '' as $$
declare
  v_offer public.offers;
begin
  select * into v_offer from public.offers where id = p_offer for update;
  if not found or v_offer.driver_id <> auth.uid() then
    raise exception 'offer not found' using errcode = 'P0002';
  end if;
  if v_offer.status <> 'pending' then
    return v_offer.status;
  end if;

  if v_offer.expires_at < now() then
    update public.offers set status = 'expired', responded_at = now() where id = p_offer;
    update public.drivers set status = 'available' where id = v_offer.driver_id and status = 'offered';
    update public.bookings set status = 'pending' where id = v_offer.booking_id and status = 'offered';
    return 'expired';
  end if;

  perform 1 from public.bookings where id = v_offer.booking_id for update;

  if p_accept then
    update public.offers set status = 'accepted', responded_at = now() where id = p_offer;
    update public.bookings set status = 'accepted', driver_id = v_offer.driver_id
     where id = v_offer.booking_id;
    return 'accepted';
  else
    update public.offers set status = 'declined', responded_at = now() where id = p_offer;
    update public.drivers set status = 'available' where id = v_offer.driver_id and status = 'offered';
    update public.bookings set status = 'pending' where id = v_offer.booking_id and status = 'offered';
    return 'declined';
  end if;
end $$;

-- Driver moves their own job along: driver_arrived -> on_trip -> completed, or no_show.
-- Idempotent: asking for the status the booking already has is a no-op.
create or replace function public.driver_advance_booking(
  p_booking uuid, p_status public.booking_status, p_fare numeric default null
) returns public.booking_status
language plpgsql security definer set search_path = '' as $$
declare
  v_booking public.bookings;
begin
  if p_status not in ('driver_arrived', 'on_trip', 'completed', 'no_show') then
    raise exception 'drivers cannot set status %', p_status using errcode = '42501';
  end if;
  select * into v_booking from public.bookings where id = p_booking for update;
  if not found or v_booking.driver_id is distinct from auth.uid() then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  if v_booking.status = p_status then
    return p_status;
  end if;
  update public.bookings
     set status = p_status,
         fare_final = case when p_status = 'completed' then coalesce(p_fare, fare_final, fare_estimate)
                           else fare_final end
   where id = p_booking;
  return p_status;
end $$;

-- Driver hands a job back (breakdown, can't reach pickup): booking returns to the queue.
create or replace function public.driver_release_booking(p_booking uuid, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.bookings set status = 'pending', cancel_reason = p_reason
   where id = p_booking and driver_id = auth.uid()
     and status in ('accepted', 'driver_arrived');
  if not found then
    raise exception 'booking not found or already under way' using errcode = 'P0002';
  end if;
end $$;

-- ---------------------------------------------------------------- passenger RPCs
create or replace function public.passenger_cancel_booking(p_booking uuid, p_reason text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.bookings set status = 'cancelled', cancel_reason = p_reason
   where id = p_booking and passenger_id = auth.uid()
     and status in ('pending', 'offered', 'unallocated', 'accepted', 'driver_arrived');
  if not found then
    raise exception 'booking not found or cannot be cancelled' using errcode = 'P0002';
  end if;
  -- Cancellation fee after the grace period is applied by the payments step.
end $$;

-- ---------------------------------------------------------------- dispatcher RPCs
-- Manual assign / reassign. Works from any non-terminal pre-trip state.
create or replace function public.dispatcher_assign_driver(p_booking uuid, p_driver uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_booking public.bookings;
begin
  select * into v_booking from public.bookings where id = p_booking for update;
  if not found or not public.is_staff(v_booking.operator_id) then
    raise exception 'booking not found' using errcode = 'P0002';
  end if;
  perform 1 from public.drivers
   where id = p_driver and operator_id = v_booking.operator_id and status <> 'offline'
   for update;
  if not found then
    raise exception 'driver not found or offline' using errcode = 'P0002';
  end if;

  if v_booking.status in ('pending', 'offered', 'unallocated') then
    update public.bookings set status = 'accepted', driver_id = p_driver where id = p_booking;
  elsif v_booking.status in ('accepted', 'driver_arrived') then
    -- Reassign: back through pending so the audit trail shows the handover.
    update public.bookings set status = 'pending' where id = p_booking;
    update public.bookings set status = 'accepted', driver_id = p_driver where id = p_booking;
  else
    raise exception 'cannot assign a % booking', v_booking.status using errcode = '23514';
  end if;
end $$;

-- ---------------------------------------------------------------- housekeeping
-- Run daily (pg_cron or a scheduled Edge Function).
create or replace function public.purge_old_locations() returns bigint
language sql security definer set search_path = '' as $$
  with deleted as (
    delete from public.driver_locations l
    using public.drivers d, public.operators o
    where d.id = l.driver_id and o.id = d.operator_id
      and l.recorded_at < now() - make_interval(days => coalesce((o.settings ->> 'location_retention_days')::int, 90))
    returning 1
  )
  select count(*) from deleted
$$;
