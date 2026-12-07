-- Demo data: one operator in London, staff, six drivers, three passengers,
-- a tariff, two zones and bookings in several states.
-- Every demo login uses the password: password123

insert into public.operators (id, name, currency, timezone, licence_number)
values ('00000000-0000-0000-0000-000000000001', 'CabDesk Demo Cabs', 'GBP', 'Europe/London', 'PHV-DEMO-0001');

-- ---------------------------------------------------------------- auth users
-- The on_auth_user_created trigger creates profiles / drivers / passengers rows.
with u(id, email, phone, name, role) as (values
  ('10000000-0000-0000-0000-000000000001'::uuid, 'admin@cabdesk.test',    '+447700900001', 'Alex Admin',     'admin'),
  ('10000000-0000-0000-0000-000000000002'::uuid, 'dispatch@cabdesk.test', '+447700900002', 'Dana Dispatch',  'dispatcher'),
  ('20000000-0000-0000-0000-000000000001'::uuid, 'driver1@cabdesk.test',  '+447700900101', 'Sam Okafor',     'driver'),
  ('20000000-0000-0000-0000-000000000002'::uuid, 'driver2@cabdesk.test',  '+447700900102', 'Priya Shah',     'driver'),
  ('20000000-0000-0000-0000-000000000003'::uuid, 'driver3@cabdesk.test',  '+447700900103', 'Tom Walsh',      'driver'),
  ('20000000-0000-0000-0000-000000000004'::uuid, 'driver4@cabdesk.test',  '+447700900104', 'Maria Costa',    'driver'),
  ('20000000-0000-0000-0000-000000000005'::uuid, 'driver5@cabdesk.test',  '+447700900105', 'Kofi Mensah',    'driver'),
  ('20000000-0000-0000-0000-000000000006'::uuid, 'driver6@cabdesk.test',  '+447700900106', 'Ewa Nowak',      'driver'),
  ('30000000-0000-0000-0000-000000000001'::uuid, 'rider1@cabdesk.test',   '+447700900201', 'Jamie Lee',      'passenger'),
  ('30000000-0000-0000-0000-000000000002'::uuid, 'rider2@cabdesk.test',   '+447700900202', 'Chris Byrne',    'passenger'),
  ('30000000-0000-0000-0000-000000000003'::uuid, 'rider3@cabdesk.test',   '+447700900203', 'Noor Haddad',    'passenger')
)
insert into auth.users (
  instance_id, id, aud, role, email, phone, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
)
select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email, phone,
       extensions.crypt('password123', extensions.gen_salt('bf')), now(),
       jsonb_build_object('provider', 'email', 'providers', jsonb_build_array('email'),
                          'role', role, 'operator_id', '00000000-0000-0000-0000-000000000001'),
       jsonb_build_object('name', name), now(), now(), '', '', '', ''
from u;

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select gen_random_uuid(), id, id::text,
       jsonb_build_object('sub', id::text, 'email', email, 'email_verified', true),
       'email', now(), now(), now()
from auth.users where email like '%@cabdesk.test';

-- ---------------------------------------------------------------- fleet
insert into public.vehicles (id, operator_id, plate, make, model, colour, seats, vehicle_type) values
  ('40000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'LD21 ABC', 'Toyota',   'Prius+',  'Silver', 4, 'saloon'),
  ('40000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'LD22 DEF', 'Skoda',    'Octavia', 'Black',  4, 'saloon'),
  ('40000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001', 'LD23 GHI', 'Ford',     'Galaxy',  'Blue',   6, 'mpv'),
  ('40000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001', 'LD20 JKL', 'Kia',      'Niro EV', 'White',  4, 'saloon'),
  ('40000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000001', 'LD24 MNO', 'Mercedes', 'E-Class', 'Black',  4, 'executive'),
  ('40000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000001', 'LD19 PQR', 'Toyota',   'Corolla', 'Grey',   4, 'saloon');

-- Drivers spread around central London; statuses set after bookings below.
update public.drivers d set
  vehicle_id = v.vehicle_id,
  rating = v.rating,
  status = v.status::public.driver_status,
  current_location = extensions.st_setsrid(extensions.st_makepoint(v.lng, v.lat), 4326)::extensions.geography,
  location_updated_at = case when v.status = 'offline' then now() - interval '3 hours' else now() end,
  last_job_completed_at = now() - v.idle
from (values
  ('20000000-0000-0000-0000-000000000001'::uuid, '40000000-0000-0000-0000-000000000001'::uuid, 4.92, 'available', 51.5155, -0.1419, interval '25 minutes'),
  ('20000000-0000-0000-0000-000000000002'::uuid, '40000000-0000-0000-0000-000000000002'::uuid, 4.85, 'available', 51.5033, -0.1196, interval '8 minutes'),
  ('20000000-0000-0000-0000-000000000003'::uuid, '40000000-0000-0000-0000-000000000003'::uuid, 4.78, 'available', 51.5308, -0.1238, interval '40 minutes'),
  ('20000000-0000-0000-0000-000000000004'::uuid, '40000000-0000-0000-0000-000000000004'::uuid, 4.97, 'available', 51.4975, -0.1357, interval '15 minutes'),
  ('20000000-0000-0000-0000-000000000005'::uuid, '40000000-0000-0000-0000-000000000005'::uuid, 4.88, 'available', 51.5136, -0.0890, interval '5 minutes'),
  ('20000000-0000-0000-0000-000000000006'::uuid, '40000000-0000-0000-0000-000000000006'::uuid, 4.70, 'offline',   51.4613, -0.1156, interval '3 hours')
) as v(driver_id, vehicle_id, rating, status, lat, lng, idle)
where d.id = v.driver_id;

-- ---------------------------------------------------------------- pricing
insert into public.tariffs (operator_id, name, vehicle_type, base, per_km, per_minute, minimum, waiting_per_minute, surcharges) values
  ('00000000-0000-0000-0000-000000000001', 'Standard',  'saloon',    3.50, 1.60, 0.30,  8.00, 0.40,
   '[{"name": "Night (22:00-06:00)", "type": "multiplier", "value": 1.25, "from": "22:00", "to": "06:00"},
     {"name": "Airport pickup", "type": "fixed", "value": 5.00, "zone": "Heathrow"}]'),
  ('00000000-0000-0000-0000-000000000001', 'MPV',       'mpv',       4.50, 2.00, 0.35, 10.00, 0.45, '[]'),
  ('00000000-0000-0000-0000-000000000001', 'Executive', 'executive', 6.00, 2.60, 0.45, 15.00, 0.60, '[]');

insert into public.zones (operator_id, name, polygon) values
  ('00000000-0000-0000-0000-000000000001', 'Central',
   'SRID=4326;POLYGON((-0.19 51.49, -0.07 51.49, -0.07 51.535, -0.19 51.535, -0.19 51.49))'),
  ('00000000-0000-0000-0000-000000000001', 'Heathrow',
   'SRID=4326;POLYGON((-0.50 51.455, -0.41 51.455, -0.41 51.485, -0.50 51.485, -0.50 51.455))');

-- ---------------------------------------------------------------- bookings
-- Pending ASAP app booking
insert into public.bookings (id, operator_id, passenger_id, passenger_name, passenger_phone,
  pickup_address, pickup_point, dropoff_address, dropoff_point, source, payment_method, fare_estimate)
values ('50000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001', 'Jamie Lee', '+447700900201',
  'King''s Cross Station, London N1C 4AX', 'SRID=4326;POINT(-0.1240 51.5320)',
  'Tate Modern, Bankside, London SE1 9TG', 'SRID=4326;POINT(-0.0994 51.5076)',
  'app', 'card', 14.80);

-- Phone booking, already accepted by Sam
insert into public.bookings (id, operator_id, passenger_name, passenger_phone,
  pickup_address, pickup_point, dropoff_address, dropoff_point, source, payment_method,
  fare_estimate, status, driver_id, created_by)
values ('50000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001',
  'Mrs Patel', '+447700900301',
  '10 Oxford Street, London W1D 1AW', 'SRID=4326;POINT(-0.1340 51.5165)',
  'Paddington Station, London W2 1HQ', 'SRID=4326;POINT(-0.1759 51.5154)',
  'phone', 'cash', 12.40, 'accepted', '20000000-0000-0000-0000-000000000001',
  '10000000-0000-0000-0000-000000000002');

-- On trip with Kofi
insert into public.bookings (id, operator_id, passenger_id, passenger_name, passenger_phone,
  pickup_address, pickup_point, dropoff_address, dropoff_point, source, payment_method,
  fare_estimate, status, driver_id)
values ('50000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000002', 'Chris Byrne', '+447700900202',
  'Bank Station, London EC3V 3LA', 'SRID=4326;POINT(-0.0886 51.5133)',
  'Canary Wharf, London E14 5AB', 'SRID=4326;POINT(-0.0235 51.5054)',
  'app', 'card', 18.90, 'accepted', '20000000-0000-0000-0000-000000000005');
update public.bookings set status = 'driver_arrived' where id = '50000000-0000-0000-0000-000000000003';
update public.bookings set status = 'on_trip'        where id = '50000000-0000-0000-0000-000000000003';

-- Pre-booked airport run tomorrow morning
insert into public.bookings (id, operator_id, passenger_id, passenger_name, passenger_phone,
  pickup_address, pickup_point, dropoff_address, dropoff_point, pickup_time, vehicle_type,
  source, payment_method, fare_estimate, notes)
values ('50000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000003', 'Noor Haddad', '+447700900203',
  '221 Baker Street, London NW1 6XE', 'SRID=4326;POINT(-0.1586 51.5238)',
  'Heathrow Terminal 5, TW6 2GA', 'SRID=4326;POINT(-0.4880 51.4723)',
  date_trunc('day', now()) + interval '1 day 6 hours 30 minutes', 'mpv',
  'app', 'card', 62.00, '2 large suitcases');

-- Completed yesterday, paid by card with a tip
insert into public.bookings (id, operator_id, passenger_id, passenger_name, passenger_phone,
  pickup_address, pickup_point, dropoff_address, dropoff_point, source, payment_method,
  fare_estimate, status, driver_id, created_at)
values ('50000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-000000000001',
  '30000000-0000-0000-0000-000000000001', 'Jamie Lee', '+447700900201',
  'Camden Market, London NW1 8AF', 'SRID=4326;POINT(-0.1465 51.5414)',
  'King''s Cross Station, London N1C 4AX', 'SRID=4326;POINT(-0.1240 51.5320)',
  'app', 'card', 9.60, 'accepted', '20000000-0000-0000-0000-000000000002', now() - interval '1 day');
update public.bookings set status = 'driver_arrived' where id = '50000000-0000-0000-0000-000000000005';
update public.bookings set status = 'on_trip'        where id = '50000000-0000-0000-0000-000000000005';
update public.bookings set status = 'completed', fare_final = 10.20 where id = '50000000-0000-0000-0000-000000000005';
insert into public.payments (booking_id, stripe_payment_intent, amount, tip, status)
values ('50000000-0000-0000-0000-000000000005', 'pi_demo_000001', 10.20, 1.50, 'succeeded');

-- Unallocated (nobody took it) - should be flashing on the console
insert into public.bookings (id, operator_id, passenger_name, passenger_phone,
  pickup_address, pickup_point, dropoff_address, dropoff_point, source, payment_method, fare_estimate)
values ('50000000-0000-0000-0000-000000000006', '00000000-0000-0000-0000-000000000001',
  'Mr Green', '+447700900302',
  'Brixton Station, London SW9 8HE', 'SRID=4326;POINT(-0.1145 51.4627)',
  'Clapham Junction, London SW11 2QP', 'SRID=4326;POINT(-0.1703 51.4643)',
  'phone', 'cash', 11.30);
update public.bookings set status = 'unallocated', offer_attempts = 3
where id = '50000000-0000-0000-0000-000000000006';
