-- Pricing (build step 7): surcharges and zones, one quote function for every
-- app, the trip meter and final fares, and dispatcher-approved fare changes.
--
-- The fare, everywhere (mirrored in packages/shared/src/pricing.ts meterFare):
--   metered = max(base + per_km * km + per_minute * min + waiting_per_minute * waiting_min, minimum)
--   fare    = round(metered * product(time/zone multipliers) + sum(fixed extras), 0.10)
-- Surcharges live in tariffs.surcharges:
--   {"name": "Night", "type": "multiplier", "value": 1.25, "from": "22:00", "to": "06:00"}
--   {"name": "Airport pickup", "type": "fixed", "value": 5, "zone": "Heathrow", "where": "pickup"}
-- "from"/"to" are local times in the operator's timezone (may wrap midnight);
-- "zone" names a row in zones; "where" is pickup (default), dropoff or either.

-- ---------------------------------------------------------------- context
-- Everything about the price except the distance and time: the tariff and the
-- surcharges that apply to this trip at this time.
create or replace function public.pricing_context(
  p_operator uuid, p_vehicle_type text,
  p_pickup extensions.geography, p_dropoff extensions.geography, p_at timestamptz
) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  t public.tariffs;
  v_tz text;
  v_local time;
  v_mult numeric := 1;
  v_extras jsonb := '[]';
  v_applied jsonb := '[]';
  s jsonb;
  v_applies boolean;
  v_from time;
  v_to time;
begin
  select * into t from public.tariffs
   where operator_id = p_operator and vehicle_type = p_vehicle_type and active
   order by created_at limit 1;
  if not found then
    return null;
  end if;
  select timezone into v_tz from public.operators where id = p_operator;
  v_local := (coalesce(p_at, now()) at time zone coalesce(v_tz, 'UTC'))::time;

  for s in select * from jsonb_array_elements(coalesce(t.surcharges, '[]')) loop
    v_applies := true;
    if s ? 'from' and s ? 'to' then
      v_from := (s ->> 'from')::time;
      v_to := (s ->> 'to')::time;
      v_applies := case when v_from <= v_to then v_local >= v_from and v_local < v_to
                        else v_local >= v_from or v_local < v_to end;
    end if;
    if v_applies and s ? 'zone' then
      v_applies := exists (
        select 1 from public.zones z
        where z.operator_id = p_operator and z.name = s ->> 'zone'
          and case coalesce(s ->> 'where', 'pickup')
                when 'pickup' then extensions.st_intersects(z.polygon, p_pickup)
                when 'dropoff' then p_dropoff is not null and extensions.st_intersects(z.polygon, p_dropoff)
                else extensions.st_intersects(z.polygon, p_pickup)
                     or (p_dropoff is not null and extensions.st_intersects(z.polygon, p_dropoff))
              end);
    end if;
    if v_applies then
      if s ->> 'type' = 'multiplier' then
        v_mult := v_mult * (s ->> 'value')::numeric;
        v_applied := v_applied || jsonb_build_object('name', s ->> 'name', 'multiplier', (s ->> 'value')::numeric);
      elsif s ->> 'type' = 'fixed' then
        v_extras := v_extras || jsonb_build_object('name', s ->> 'name', 'amount', (s ->> 'value')::numeric);
        v_applied := v_applied || jsonb_build_object('name', s ->> 'name', 'amount', (s ->> 'value')::numeric);
      end if;
    end if;
  end loop;

  return jsonb_build_object(
    'tariff_id', t.id, 'tariff_name', t.name, 'vehicle_type', t.vehicle_type,
    'base', t.base, 'per_km', t.per_km, 'per_minute', t.per_minute, 'minimum', t.minimum,
    'waiting_per_minute', t.waiting_per_minute,
    'multiplier', v_mult, 'extras', v_extras, 'surcharges', v_applied);
end $$;

create or replace function public.fare_total(p_ctx jsonb, p_km double precision, p_min double precision,
                                             p_waiting_min double precision default 0)
returns numeric language sql immutable set search_path = '' as $$
  select round(
    greatest(
      (p_ctx ->> 'base')::numeric
      + (p_ctx ->> 'per_km')::numeric * greatest(p_km, 0)::numeric
      + (p_ctx ->> 'per_minute')::numeric * greatest(p_min, 0)::numeric
      + (p_ctx ->> 'waiting_per_minute')::numeric * greatest(p_waiting_min, 0)::numeric,
      (p_ctx ->> 'minimum')::numeric)
    * (p_ctx ->> 'multiplier')::numeric
    + coalesce((select sum((e ->> 'amount')::numeric) from jsonb_array_elements(p_ctx -> 'extras') e), 0),
    1)
$$;

create or replace function public.point_of(p jsonb) returns extensions.geography
language sql immutable set search_path = '' as $$
  select extensions.st_setsrid(extensions.st_makepoint((p ->> 'lng')::float8, (p ->> 'lat')::float8), 4326)::extensions.geography
$$;

-- ---------------------------------------------------------------- quotes
-- The price of a trip for every car the caller's operator offers, at a pickup
-- time (null = now). Used by the passenger app, the console and the booking RPC.
create or replace function public.quote_fares(p_points jsonb, p_pickup_time timestamptz default null)
returns table (vehicle_type text, tariff_name text, fare numeric, distance_km double precision,
               duration_min double precision, surcharges jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_route record;
  v_operator uuid := public.auth_operator_id();
  v_first jsonb := p_points -> 0;
  v_last jsonb := p_points -> (jsonb_array_length(p_points) - 1);
begin
  if v_operator is null then
    raise exception 'not signed in to an operator' using errcode = '42501';
  end if;
  if jsonb_typeof(p_points) <> 'array' or jsonb_array_length(p_points) not between 2 and 5
     or exists (select 1 from jsonb_array_elements(p_points) p
                where not coalesce((p ->> 'lat')::double precision between -90 and 90
                               and (p ->> 'lng')::double precision between -180 and 180, false)) then
    raise exception 'need a pickup, a drop-off and up to 3 stops' using errcode = '22023';
  end if;
  select * into v_route from public.approximate_route(p_points);
  return query
    select c.vt, c.ctx ->> 'tariff_name', public.fare_total(c.ctx, v_route.distance_km, v_route.duration_min),
           v_route.distance_km, v_route.duration_min, c.ctx -> 'surcharges'
    from (
      select t.vehicle_type as vt,
             public.pricing_context(v_operator, t.vehicle_type, public.point_of(v_first), public.point_of(v_last),
                                    coalesce(p_pickup_time, now())) as ctx
      from (select distinct tr.vehicle_type from public.tariffs tr where tr.operator_id = v_operator and tr.active) t
    ) c
    order by 3;
end $$;

-- Kept for app builds that call it; same as quote_fares for now.
create or replace function public.passenger_quote(p_points jsonb)
returns table (vehicle_type text, tariff_name text, fare numeric, distance_km double precision, duration_min double precision)
language sql stable security definer set search_path = '' as $$
  select q.vehicle_type, q.tariff_name, q.fare, q.distance_km, q.duration_min from public.quote_fares(p_points, null) q
$$;

-- Passenger bookings price with surcharges at the requested pickup time.
create or replace function public.passenger_create_booking(
  p_client_ref uuid,
  p_pickup jsonb,
  p_dropoff jsonb,
  p_stops jsonb default '[]',
  p_vehicle_type text default 'saloon',
  p_pickup_time timestamptz default null,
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
  select id into v_id from public.bookings where passenger_id = auth.uid() and client_ref = p_client_ref;
  if found then
    return v_id;
  end if;
  if p_source not in ('app', 'web') then
    raise exception 'invalid source' using errcode = '22023';
  end if;
  if p_payment_method <> 'cash' then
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
  if p_pickup_time is null and (
       select count(*) from public.bookings
       where passenger_id = auth.uid() and pickup_time is null
         and status in ('pending', 'offered', 'unallocated', 'accepted', 'driver_arrived', 'on_trip')) >= 2 then
    raise exception 'you already have 2 cars on the way' using errcode = '55000';
  end if;

  select q.fare into v_fare from public.quote_fares(v_points, p_pickup_time) q where q.vehicle_type = p_vehicle_type;
  if v_fare is null then
    raise exception 'vehicle type % is not available', p_vehicle_type using errcode = '22023';
  end if;

  insert into public.bookings (
    operator_id, passenger_id, passenger_name, passenger_phone,
    pickup_address, pickup_point, dropoff_address, dropoff_point, stops,
    pickup_time, vehicle_type, notes, source, fare_estimate, payment_method, client_ref, created_by)
  values (
    v_profile.operator_id, auth.uid(), v_profile.name, v_profile.phone,
    btrim(p_pickup ->> 'address'), public.point_of(p_pickup),
    btrim(p_dropoff ->> 'address'), public.point_of(p_dropoff),
    coalesce((select jsonb_agg(jsonb_build_object('address', btrim(s ->> 'address'),
                                                  'lat', (s ->> 'lat')::float8, 'lng', (s ->> 'lng')::float8))
              from jsonb_array_elements(p_stops) s), '[]'),
    p_pickup_time, p_vehicle_type, nullif(btrim(p_notes), ''), p_source, v_fare, p_payment_method,
    p_client_ref, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------- the meter
alter table public.bookings add column meter jsonb;   -- how the final fare was worked out

-- When the booking last entered a status (from the audit trail).
create or replace function public.status_entered_at(p_booking uuid, p_status public.booking_status)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select max(created_at) from public.booking_events
  where booking_id = p_booking and type = 'status_changed' and payload ->> 'to' = p_status::text
$$;

-- Pricing for a trip in progress: the tariff and surcharges as at the start of
-- the trip, plus chargeable waiting time at the pickup (beyond the operator's
-- free_waiting_min, default 3). The driver app runs its meter from this.
create or replace function public.trip_pricing(p_booking public.bookings)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_start timestamptz := coalesce(public.status_entered_at(p_booking.id, 'on_trip'), now());
  v_arrived timestamptz := public.status_entered_at(p_booking.id, 'driver_arrived');
  v_free numeric;
  v_wait double precision := 0;
begin
  select coalesce((settings ->> 'free_waiting_min')::numeric, 3) into v_free
    from public.operators where id = p_booking.operator_id;
  if v_arrived is not null and v_arrived < v_start then
    v_wait := greatest(0, extract(epoch from v_start - v_arrived) / 60 - v_free);
  end if;
  return public.pricing_context(p_booking.operator_id, p_booking.vehicle_type, p_booking.pickup_point,
                                p_booking.dropoff_point, v_start)
         || jsonb_build_object('trip_started_at', v_start, 'waiting_min', round(v_wait::numeric, 2));
end $$;

create or replace function public.driver_trip_pricing(p_booking uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select public.trip_pricing(b) from public.bookings b
  where b.id = p_booking and b.driver_id = auth.uid() and b.status in ('accepted', 'driver_arrived', 'on_trip')
$$;

-- Distance and time actually driven, from the driver's location trail between
-- the start of the trip and p_end. Falls back to the route estimate when the
-- trail is too thin (no signal, location turned off).
create or replace function public.trip_meter(p_booking public.bookings, p_end timestamptz)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_pricing jsonb := public.trip_pricing(p_booking);
  v_start timestamptz := (v_pricing ->> 'trip_started_at')::timestamptz;
  v_points int;
  v_km double precision;
  v_min double precision := greatest(0, extract(epoch from p_end - v_start) / 60);
  v_route record;
  v_fare numeric;
  v_source text := 'gps';
begin
  select count(*), coalesce(extensions.st_length(
           extensions.st_makeline(point::extensions.geometry order by recorded_at)::extensions.geography) / 1000, 0)
    into v_points, v_km
  from public.driver_locations
  where driver_id = p_booking.driver_id and recorded_at between v_start and p_end;

  if v_points < 2 or v_km < 0.05 then
    v_source := 'estimate';
  end if;
  v_fare := public.fare_total(v_pricing, v_km, v_min, (v_pricing ->> 'waiting_min')::double precision);
  if v_source = 'estimate' then
    -- No usable trail: charge what was quoted, or price the planned route.
    select * into v_route from public.approximate_route(
      jsonb_build_array(jsonb_build_object('lat', p_booking.pickup_lat, 'lng', p_booking.pickup_lng))
      || coalesce(p_booking.stops, '[]')
      || case when p_booking.dropoff_lat is null then '[]'::jsonb
              else jsonb_build_array(jsonb_build_object('lat', p_booking.dropoff_lat, 'lng', p_booking.dropoff_lng)) end);
    v_km := v_route.distance_km;
    v_fare := coalesce(p_booking.fare_estimate,
                       public.fare_total(v_pricing, v_km, v_route.duration_min, (v_pricing ->> 'waiting_min')::double precision));
  end if;
  return jsonb_build_object(
    'source', v_source, 'points', v_points,
    'distance_km', round(v_km::numeric, 3), 'duration_min', round(v_min::numeric, 2),
    'waiting_min', v_pricing -> 'waiting_min', 'fare', v_fare,
    'started_at', v_start, 'ended_at', p_end, 'pricing', v_pricing);
end $$;

-- Driver moves their own job along. On completion the fare is worked out here
-- from the meter, not sent by the app. p_at is when the driver tapped (the
-- offline queue may deliver it later); it is clamped to the trip and now().
drop function public.driver_advance_booking(uuid, public.booking_status, numeric);
create function public.driver_advance_booking(
  p_booking uuid, p_status public.booking_status, p_at timestamptz default null
) returns public.booking_status
language plpgsql security definer set search_path = '' as $$
declare
  v_booking public.bookings;
  v_meter jsonb;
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
  if p_status = 'completed' and v_booking.status = 'on_trip' then
    v_meter := public.trip_meter(v_booking,
      least(now(), greatest(coalesce(p_at, now()),
                            coalesce(public.status_entered_at(p_booking, 'on_trip'), now()))));
    update public.bookings set status = 'completed', fare_final = (v_meter ->> 'fare')::numeric, meter = v_meter
     where id = p_booking;
  else
    update public.bookings set status = p_status where id = p_booking;
  end if;
  return p_status;
end $$;

-- ---------------------------------------------------------------- fare changes
-- Drivers can't set their own fare; they ask, a dispatcher decides.
create table public.fare_adjustments (
  id             uuid primary key default gen_random_uuid(),
  booking_id     uuid not null references public.bookings(id) on delete cascade,
  operator_id    uuid not null references public.operators(id),
  requested_by   uuid not null references public.profiles(id),
  current_fare   numeric(10,2),
  requested_fare numeric(10,2) not null check (requested_fare >= 0 and requested_fare < 10000),
  reason         text not null check (char_length(reason) between 3 and 300),
  status         text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  decided_by     uuid references public.profiles(id),
  decided_at     timestamptz,
  decision_note  text check (char_length(decision_note) <= 300),
  created_at     timestamptz not null default now()
);
create index on public.fare_adjustments (booking_id, created_at);
create unique index fare_adjustments_one_pending on public.fare_adjustments (booking_id) where status = 'pending';
create index fare_adjustments_pending on public.fare_adjustments (operator_id) where status = 'pending';

alter table public.fare_adjustments enable row level security;
create policy "driver reads own requests" on public.fare_adjustments
  for select to authenticated using (requested_by = auth.uid());
create policy "staff read operator requests" on public.fare_adjustments
  for select to authenticated using (public.is_staff(operator_id));
revoke all on public.fare_adjustments from anon;
revoke insert, update, delete on public.fare_adjustments from authenticated;
grant select on public.fare_adjustments to authenticated;
alter publication supabase_realtime add table public.fare_adjustments;

-- Within 24 hours of the trip. Asking again replaces a pending request.
create or replace function public.driver_request_fare_adjustment(p_booking uuid, p_fare numeric, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_booking public.bookings;
  v_id uuid;
begin
  select * into v_booking from public.bookings where id = p_booking for update;
  if not found or v_booking.driver_id is distinct from auth.uid() or v_booking.status <> 'completed'
     or v_booking.updated_at < now() - interval '24 hours' then
    raise exception 'booking not found or too late to change' using errcode = 'P0002';
  end if;
  if p_fare is null or p_fare < 0 or p_fare >= 10000 or p_fare = v_booking.fare_final then
    raise exception 'enter the fare you think is right' using errcode = '22023';
  end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'give a reason' using errcode = '22023';
  end if;
  update public.fare_adjustments set requested_fare = round(p_fare, 2), reason = btrim(p_reason), created_at = now()
   where booking_id = p_booking and status = 'pending'
  returning id into v_id;
  if v_id is null then
    insert into public.fare_adjustments (booking_id, operator_id, requested_by, current_fare, requested_fare, reason)
    values (p_booking, v_booking.operator_id, auth.uid(), v_booking.fare_final, round(p_fare, 2), btrim(p_reason))
    returning id into v_id;
  end if;
  insert into public.booking_events (booking_id, type, actor_id, payload)
  values (p_booking, 'fare_adjustment_requested', auth.uid(),
          jsonb_build_object('from', v_booking.fare_final, 'to', round(p_fare, 2), 'reason', btrim(p_reason)));
  return v_id;
end $$;

create or replace function public.dispatcher_decide_fare_adjustment(p_adjustment uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_adj public.fare_adjustments;
begin
  select * into v_adj from public.fare_adjustments where id = p_adjustment for update;
  if not found or not public.is_staff(v_adj.operator_id) then
    raise exception 'request not found' using errcode = 'P0002';
  end if;
  if v_adj.status <> 'pending' then
    return;   -- already decided (e.g. by another dispatcher): nothing to do
  end if;
  update public.fare_adjustments
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = auth.uid(), decided_at = now(), decision_note = nullif(btrim(p_note), '')
   where id = p_adjustment;
  if p_approve then
    update public.bookings set fare_final = v_adj.requested_fare where id = v_adj.booking_id;
  end if;
  insert into public.booking_events (booking_id, type, actor_id, payload)
  values (v_adj.booking_id, case when p_approve then 'fare_adjustment_approved' else 'fare_adjustment_rejected' end,
          auth.uid(), jsonb_build_object('fare', v_adj.requested_fare, 'note', nullif(btrim(p_note), '')));
end $$;

-- ---------------------------------------------------------------- grants
revoke execute on function
  public.pricing_context(uuid, text, extensions.geography, extensions.geography, timestamptz),
  public.fare_total(jsonb, double precision, double precision, double precision),
  public.point_of(jsonb),
  public.quote_fares(jsonb, timestamptz),
  public.status_entered_at(uuid, public.booking_status),
  public.trip_pricing(public.bookings),
  public.driver_trip_pricing(uuid),
  public.trip_meter(public.bookings, timestamptz),
  public.driver_advance_booking(uuid, public.booking_status, timestamptz),
  public.driver_request_fare_adjustment(uuid, numeric, text),
  public.dispatcher_decide_fare_adjustment(uuid, boolean, text)
from public, anon, authenticated;
grant execute on function
  public.quote_fares(jsonb, timestamptz),
  public.driver_trip_pricing(uuid),
  public.driver_advance_booking(uuid, public.booking_status, timestamptz),
  public.driver_request_fare_adjustment(uuid, numeric, text),
  public.dispatcher_decide_fare_adjustment(uuid, boolean, text)
to authenticated;
