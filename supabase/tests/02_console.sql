-- Console map support: plain coordinates track the PostGIS columns.
create or replace function pg_temp.check(p_ok boolean, p_msg text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then raise exception 'FAILED: %', p_msg; end if;
  raise notice 'ok - %', p_msg;
end $$;

begin;
select pg_temp.check((select abs(lat - 51.5155) < 1e-9 and abs(lng + 0.1419) < 1e-9
                      from drivers where id = '20000000-0000-0000-0000-000000000001'),
                     'driver lat/lng match current_location');
set local role authenticated;
select set_config('request.jwt.claim.sub', '20000000-0000-0000-0000-000000000001', true);
select driver_update_location(51.6, -0.2);
reset role;
select pg_temp.check((select lat = 51.6 and lng = -0.2 from drivers where id = '20000000-0000-0000-0000-000000000001'),
                     'lat/lng follow a location update');
select pg_temp.check((select abs(pickup_lat - 51.5320) < 1e-9 and abs(dropoff_lng + 0.0994) < 1e-9
                      from bookings where id = '50000000-0000-0000-0000-000000000001'),
                     'booking pickup/dropoff lat/lng');
select pg_temp.check((select count(*) = 0 from bookings where dropoff_point is null and dropoff_lat is not null),
                     'no dropoff means null dropoff lat/lng');
rollback;
