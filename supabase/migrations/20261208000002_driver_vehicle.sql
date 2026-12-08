-- Drivers choose their vehicle at the start of a shift (spec section 6).

create or replace function public.driver_set_vehicle(p_vehicle uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_driver public.drivers;
begin
  select * into v_driver from public.drivers where id = auth.uid() for update;
  if not found then
    raise exception 'not a driver' using errcode = '42501';
  end if;
  if v_driver.status in ('offered', 'busy') then
    raise exception 'finish the current job before changing vehicle' using errcode = '55000';
  end if;
  if p_vehicle is not null then
    perform 1 from public.vehicles
     where id = p_vehicle and operator_id = v_driver.operator_id and active;
    if not found then
      raise exception 'vehicle not found' using errcode = 'P0002';
    end if;
    -- One driver per car while on shift.
    perform 1 from public.drivers
     where vehicle_id = p_vehicle and id <> v_driver.id and status <> 'offline';
    if found then
      raise exception 'that vehicle is in use by another driver' using errcode = '55000';
    end if;
  end if;
  update public.drivers set vehicle_id = p_vehicle where id = v_driver.id;
end $$;

grant execute on function public.driver_set_vehicle(uuid) to authenticated;

-- Going online needs a vehicle, so dispatch can match vehicle types.
create or replace function public.driver_set_status(p_status public.driver_status)
returns public.driver_status
language plpgsql security definer set search_path = '' as $$
declare
  v_driver public.drivers;
begin
  if p_status not in ('offline', 'available') then
    raise exception 'drivers can only go online or offline' using errcode = '42501';
  end if;
  select * into v_driver from public.drivers where id = auth.uid() for update;
  if not found then
    raise exception 'not a driver' using errcode = '42501';
  end if;
  if v_driver.status in ('offered', 'busy') then
    raise exception 'finish or decline the current job first' using errcode = '55000';
  end if;
  if p_status = 'available' and v_driver.vehicle_id is null then
    raise exception 'choose a vehicle before going online' using errcode = '55000';
  end if;
  update public.drivers set status = p_status where id = v_driver.id;
  return p_status;
end $$;
