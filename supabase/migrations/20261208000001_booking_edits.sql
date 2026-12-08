-- Dispatchers can edit a booking's details from the console (build step 3).
-- Every edit is recorded in booking_events, and the route can't change once
-- the trip has started or ended (fares are corrected through fare_final).

create or replace function public.booking_changed_details(o public.bookings, n public.bookings)
returns jsonb language sql immutable as $$
  select coalesce(jsonb_object_agg(key, jsonb_build_object('from', old_val, 'to', new_val)), '{}'::jsonb)
  from (values
    ('passenger_name',  to_jsonb(o.passenger_name),  to_jsonb(n.passenger_name)),
    ('passenger_phone', to_jsonb(o.passenger_phone), to_jsonb(n.passenger_phone)),
    ('pickup_address',  to_jsonb(o.pickup_address),  to_jsonb(n.pickup_address)),
    ('dropoff_address', to_jsonb(o.dropoff_address), to_jsonb(n.dropoff_address)),
    ('stops',           o.stops,                     n.stops),
    ('pickup_time',     to_jsonb(o.pickup_time),     to_jsonb(n.pickup_time)),
    ('vehicle_type',    to_jsonb(o.vehicle_type),    to_jsonb(n.vehicle_type)),
    ('payment_method',  to_jsonb(o.payment_method),  to_jsonb(n.payment_method)),
    ('fare_estimate',   to_jsonb(o.fare_estimate),   to_jsonb(n.fare_estimate)),
    ('notes',           to_jsonb(o.notes),           to_jsonb(n.notes))
  ) as v(key, old_val, new_val)
  where old_val is distinct from new_val
$$;

create or replace function public.bookings_guard_details() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status in ('on_trip', 'completed', 'cancelled', 'no_show')
     and ((new.pickup_point, new.pickup_address, new.dropoff_point, new.dropoff_address, new.stops,
           new.pickup_time, new.vehicle_type)
          is distinct from
          (old.pickup_point, old.pickup_address, old.dropoff_point, old.dropoff_address, old.stops,
           old.pickup_time, old.vehicle_type)) then
    raise exception 'the route of a % booking cannot be changed', old.status using errcode = '23514';
  end if;
  return new;
end $$;

create trigger bookings_guard_details before update on public.bookings
  for each row execute function public.bookings_guard_details();

create or replace function public.bookings_audit_details() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_changes jsonb := public.booking_changed_details(old, new);
begin
  if v_changes <> '{}'::jsonb then
    insert into public.booking_events (booking_id, type, actor_id, payload)
    values (new.id, 'details_changed', auth.uid(), v_changes);
  end if;
  return new;
end $$;

create trigger bookings_audit_details after update on public.bookings
  for each row execute function public.bookings_audit_details();

-- Console search by phone number.
create index bookings_passenger_phone_idx on public.bookings (operator_id, passenger_phone);
