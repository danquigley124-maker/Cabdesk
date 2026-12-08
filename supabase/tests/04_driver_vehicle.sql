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
-- Ewa (driver 6) is offline with vehicle 6.
select pg_temp.act_as('20000000-0000-0000-0000-000000000006');
do $$ begin
  perform public.driver_set_vehicle('40000000-0000-0000-0000-000000000002');  -- Priya's, and Priya is online
  raise exception 'FAILED: took a car another driver is using';
exception when object_not_in_prerequisite_state then raise notice 'ok - cannot take a car in use';
end $$;
select driver_set_vehicle(null);
do $$ begin
  perform public.driver_set_status('available');
  raise exception 'FAILED: went online without a vehicle';
exception when object_not_in_prerequisite_state then raise notice 'ok - need a vehicle to go online';
end $$;
select driver_set_vehicle('40000000-0000-0000-0000-000000000006');
select pg_temp.check(driver_set_status('available') = 'available', 'online after choosing a vehicle');
reset role;
select pg_temp.check((select vehicle_id from drivers where id = '20000000-0000-0000-0000-000000000006')
                     = '40000000-0000-0000-0000-000000000006', 'vehicle recorded');
rollback;

begin;
select pg_temp.act_as('20000000-0000-0000-0000-000000000001');  -- Sam, busy on a job
do $$ begin
  perform public.driver_set_vehicle('40000000-0000-0000-0000-000000000006');
  raise exception 'FAILED: changed vehicle mid-job';
exception when object_not_in_prerequisite_state then raise notice 'ok - no vehicle change mid-job';
end $$;
rollback;
