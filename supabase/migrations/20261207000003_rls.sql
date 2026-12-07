-- Row Level Security (spec section 8): on for every table.
-- Passengers see only their own bookings, drivers only jobs offered or assigned
-- to them, dispatchers and admins everything in their operator.
-- Writes that change job state go through the SECURITY DEFINER RPCs in 0002.

alter table public.operators        enable row level security;
alter table public.profiles         enable row level security;
alter table public.vehicles         enable row level security;
alter table public.drivers          enable row level security;
alter table public.passengers       enable row level security;
alter table public.bookings         enable row level security;
alter table public.booking_events   enable row level security;
alter table public.offers           enable row level security;
alter table public.driver_locations enable row level security;
alter table public.tariffs          enable row level security;
alter table public.payments         enable row level security;
alter table public.zones            enable row level security;

-- Nothing is readable without signing in.
revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon, public;
revoke all on all sequences in schema public from anon;
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage on all sequences in schema public to authenticated;

-- Functions the apps may call. Trigger functions and internals stay ungranted.
grant execute on function
  public.auth_role(), public.auth_operator_id(), public.is_staff(uuid), public.is_admin(uuid),
  public.is_privileged(), public.booking_is_active(public.booking_status),
  public.passenger_can_see_driver(uuid), public.passenger_can_see_vehicle(uuid),
  public.driver_has_pending_offer(uuid), public.can_see_booking(uuid),
  public.booking_transition_allowed(public.booking_status, public.booking_status),
  public.driver_set_status(public.driver_status),
  public.driver_update_location(double precision, double precision, real, real, timestamptz),
  public.respond_to_offer(uuid, boolean),
  public.driver_advance_booking(uuid, public.booking_status, numeric),
  public.driver_release_booking(uuid, text),
  public.passenger_cancel_booking(uuid, text),
  public.dispatcher_assign_driver(uuid, uuid)
to authenticated;

-- ---------------------------------------------------------------- operators
create policy "members read their operator" on public.operators
  for select to authenticated using (id = public.auth_operator_id());
create policy "admins update their operator" on public.operators
  for update to authenticated using (public.is_admin(id)) with check (public.is_admin(id));

-- ---------------------------------------------------------------- profiles
create policy "read own profile" on public.profiles
  for select to authenticated using (id = auth.uid());
create policy "staff read operator profiles" on public.profiles
  for select to authenticated using (public.is_staff(operator_id));
create policy "passenger reads assigned driver" on public.profiles
  for select to authenticated using (public.passenger_can_see_driver(id));
create policy "update own profile" on public.profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
create policy "admins manage operator profiles" on public.profiles
  for update to authenticated using (public.is_admin(operator_id)) with check (public.is_admin(operator_id));

-- ---------------------------------------------------------------- drivers
create policy "driver reads self" on public.drivers
  for select to authenticated using (id = auth.uid());
create policy "staff read drivers" on public.drivers
  for select to authenticated using (public.is_staff(operator_id));
create policy "passenger reads assigned driver" on public.drivers
  for select to authenticated using (public.passenger_can_see_driver(id));
-- Dispatchers can force offline / change vehicle; status rules live in the RPCs.
create policy "staff update drivers" on public.drivers
  for update to authenticated using (public.is_staff(operator_id)) with check (public.is_staff(operator_id));
create policy "admins insert drivers" on public.drivers
  for insert to authenticated with check (public.is_admin(operator_id));
create policy "admins delete drivers" on public.drivers
  for delete to authenticated using (public.is_admin(operator_id));

-- ---------------------------------------------------------------- vehicles
create policy "operator members read vehicles" on public.vehicles
  for select to authenticated
  using (operator_id = public.auth_operator_id() and public.auth_role() in ('driver', 'dispatcher', 'admin'));
create policy "passenger reads assigned vehicle" on public.vehicles
  for select to authenticated using (public.passenger_can_see_vehicle(id));
create policy "admins manage vehicles" on public.vehicles
  for all to authenticated using (public.is_admin(operator_id)) with check (public.is_admin(operator_id));

-- ---------------------------------------------------------------- passengers
create policy "passenger reads self" on public.passengers
  for select to authenticated using (id = auth.uid());
create policy "passenger updates self" on public.passengers
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());
create policy "staff read passengers" on public.passengers
  for select to authenticated
  using (exists (select 1 from public.profiles p where p.id = passengers.id and public.is_staff(p.operator_id)));
-- Stripe customer ids are set by Edge Functions with the service key only.
revoke update (stripe_customer_id) on public.passengers from authenticated;

-- ---------------------------------------------------------------- bookings
create policy "passenger reads own bookings" on public.bookings
  for select to authenticated using (passenger_id = auth.uid());
create policy "driver reads assigned bookings" on public.bookings
  for select to authenticated using (driver_id = auth.uid());
create policy "driver reads offered bookings" on public.bookings
  for select to authenticated using (public.driver_has_pending_offer(id));
create policy "staff read operator bookings" on public.bookings
  for select to authenticated using (public.is_staff(operator_id));

create policy "passenger creates own booking" on public.bookings
  for insert to authenticated
  with check (
    passenger_id = auth.uid()
    and operator_id = public.auth_operator_id()
    and source in ('app', 'web')
    and status = 'pending'
    and driver_id is null
    and fare_final is null
  );
create policy "staff create operator bookings" on public.bookings
  for insert to authenticated with check (public.is_staff(operator_id));
create policy "staff update operator bookings" on public.bookings
  for update to authenticated using (public.is_staff(operator_id)) with check (public.is_staff(operator_id));
create policy "admins delete bookings" on public.bookings
  for delete to authenticated using (public.is_admin(operator_id));

-- ---------------------------------------------------------------- booking_events (read-only audit trail)
create policy "read events of visible bookings" on public.booking_events
  for select to authenticated using (public.can_see_booking(booking_id));
revoke insert, update, delete on public.booking_events from authenticated;

-- ---------------------------------------------------------------- offers
create policy "driver reads own offers" on public.offers
  for select to authenticated using (driver_id = auth.uid());
create policy "staff manage offers" on public.offers
  for all to authenticated
  using (exists (select 1 from public.bookings b where b.id = offers.booking_id and public.is_staff(b.operator_id)))
  with check (exists (select 1 from public.bookings b where b.id = offers.booking_id and public.is_staff(b.operator_id)));

-- ---------------------------------------------------------------- driver_locations (written via driver_update_location)
create policy "staff read location history" on public.driver_locations
  for select to authenticated
  using (exists (select 1 from public.drivers d where d.id = driver_locations.driver_id and public.is_staff(d.operator_id)));
create policy "driver reads own history" on public.driver_locations
  for select to authenticated using (driver_id = auth.uid());
revoke insert, update, delete on public.driver_locations from authenticated;

-- ---------------------------------------------------------------- tariffs and zones (everyone in the operator reads; passengers need them for estimates)
create policy "operator members read tariffs" on public.tariffs
  for select to authenticated using (operator_id = public.auth_operator_id());
create policy "admins manage tariffs" on public.tariffs
  for all to authenticated using (public.is_admin(operator_id)) with check (public.is_admin(operator_id));

create policy "operator members read zones" on public.zones
  for select to authenticated using (operator_id = public.auth_operator_id());
create policy "admins manage zones" on public.zones
  for all to authenticated using (public.is_admin(operator_id)) with check (public.is_admin(operator_id));

-- ---------------------------------------------------------------- payments (written by Stripe Edge Functions with the service key)
create policy "passenger reads own payments" on public.payments
  for select to authenticated
  using (exists (select 1 from public.bookings b where b.id = payments.booking_id and b.passenger_id = auth.uid()));
create policy "staff read operator payments" on public.payments
  for select to authenticated
  using (exists (select 1 from public.bookings b where b.id = payments.booking_id and public.is_staff(b.operator_id)));
revoke insert, update, delete on public.payments from authenticated;

-- ---------------------------------------------------------------- realtime
-- Console map + job board, driver offers, passenger tracking. RLS applies to Realtime too.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table
      public.bookings, public.booking_events, public.offers, public.drivers;
  end if;
end $$;
