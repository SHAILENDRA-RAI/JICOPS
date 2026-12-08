-- JICOPS train travel master data: 16 members, 3 journeys, 48 allocations.
-- Missing workbook values are deliberately stored as NULL. The workbook does not contain train class.
-- Raw phone numbers and PNR numbers are not stored in this feature's tables.

insert into public.travel_members (group_id, member_name)
select 'a2521461-074a-4143-99e1-36febb3b404e'::uuid, v.member_name
from (values
  ('Nakshatra Sharma', 'dc2366cebacd9a5afc2e7372dbfb9e45ddd068db25031c511fcc5cea93960a98'),
  ('Abhinandan Gupta', '727e471f0ee51d336d6f7319226299e22a95097e0a99d7dc1a22039567ae46da'),
  ('Harshpreet Kaur', '3a20b4e946b9c84f1d2aff8c137e9e81b89e18d98a35bf00510f083c9268495d'),
  ('Harshvardhan Singh Rathore', 'da3c070a0839681f225c2b1e510d2cdf746510576614a9b21303374cf9365212'),
  ('Isha Singhal', '404500e85c7ee1497610b19c3b5d2aff8c67483a8c428c37f1bd0d4aa1ae4851'),
  ('Kavya Suman', '8d1159a004ef3fac3580b0762252ce08082964fca2bcf964e8e1ed1c0c640c96'),
  ('Krishna Agarwal', 'e12288c7f0cf86528db04876f79212771860b5755898abe2313773ce9234e393'),
  ('Kunal Madan', '2791c13b814f8caf781c7935495a198bcb920eea8857d8327bc5141183ce4012'),
  ('Parth Sharma', 'c2742f1b38ec22a9b9e898cc9958ef5b7cfe97dbaa72535c7a4a3a5b40daabe5'),
  ('Priyanshu Sharma', '6a59cfb8ecd45470810639f1126b64484454626238aca48240413b7e1d4beeca'),
  ('Radhika Garg', 'b3aef33db819c437a6c755d26d5c5119539099b351327a683d16b70b97bafd49'),
  ('Shailendra Rai', '78e5f9e67562381fd96f3ebf6fec2aa1a929654b0a24d268a09ee81cd9e2cd18'),
  ('Priyanshi Jain', '655ba12c93632607ad3077bec762286c302124d4a8c775701d57ec375652ea44'),
  ('Devesh Kumar', 'acb7df3cd59c5fb07b14241e9445dc8551d9c7f81686787086f5efa23e245d28'),
  ('Krishna Kumawat', '89aa19a2ab9235c3773a5701b39eb0c7c91ca40eb68350b0fbbead9f84b90b75'),
  ('Jay Sharma', 'b928b2bb131b44fae9087df5f8ce5d916024682c726566bd4d24a208def3c1f0')
) as v(member_name, phone_sha256)
on conflict (group_id, member_name) do update
set member_name = excluded.member_name;

insert into private.travel_member_contact_keys (travel_member_id, group_id, phone_sha256)
select tm.id, tm.group_id, v.phone_sha256
from (values
  ('Nakshatra Sharma', 'dc2366cebacd9a5afc2e7372dbfb9e45ddd068db25031c511fcc5cea93960a98'),
  ('Abhinandan Gupta', '727e471f0ee51d336d6f7319226299e22a95097e0a99d7dc1a22039567ae46da'),
  ('Harshpreet Kaur', '3a20b4e946b9c84f1d2aff8c137e9e81b89e18d98a35bf00510f083c9268495d'),
  ('Harshvardhan Singh Rathore', 'da3c070a0839681f225c2b1e510d2cdf746510576614a9b21303374cf9365212'),
  ('Isha Singhal', '404500e85c7ee1497610b19c3b5d2aff8c67483a8c428c37f1bd0d4aa1ae4851'),
  ('Kavya Suman', '8d1159a004ef3fac3580b0762252ce08082964fca2bcf964e8e1ed1c0c640c96'),
  ('Krishna Agarwal', 'e12288c7f0cf86528db04876f79212771860b5755898abe2313773ce9234e393'),
  ('Kunal Madan', '2791c13b814f8caf781c7935495a198bcb920eea8857d8327bc5141183ce4012'),
  ('Parth Sharma', 'c2742f1b38ec22a9b9e898cc9958ef5b7cfe97dbaa72535c7a4a3a5b40daabe5'),
  ('Priyanshu Sharma', '6a59cfb8ecd45470810639f1126b64484454626238aca48240413b7e1d4beeca'),
  ('Radhika Garg', 'b3aef33db819c437a6c755d26d5c5119539099b351327a683d16b70b97bafd49'),
  ('Shailendra Rai', '78e5f9e67562381fd96f3ebf6fec2aa1a929654b0a24d268a09ee81cd9e2cd18'),
  ('Priyanshi Jain', '655ba12c93632607ad3077bec762286c302124d4a8c775701d57ec375652ea44'),
  ('Devesh Kumar', 'acb7df3cd59c5fb07b14241e9445dc8551d9c7f81686787086f5efa23e245d28'),
  ('Krishna Kumawat', '89aa19a2ab9235c3773a5701b39eb0c7c91ca40eb68350b0fbbead9f84b90b75'),
  ('Jay Sharma', 'b928b2bb131b44fae9087df5f8ce5d916024682c726566bd4d24a208def3c1f0')
) as v(member_name, phone_sha256)
join public.travel_members tm
  on tm.group_id = 'a2521461-074a-4143-99e1-36febb3b404e'::uuid
 and tm.member_name = v.member_name
on conflict (travel_member_id) do update
set group_id = excluded.group_id,
    phone_sha256 = excluded.phone_sha256;

insert into public.travel_journeys (
  group_id, journey_sequence, train_name, train_number,
  source_station, source_station_code,
  destination_station, destination_station_code,
  journey_date, departure_time, arrival_time, arrival_date
)
select 'a2521461-074a-4143-99e1-36febb3b404e'::uuid, v.journey_sequence, v.train_name, v.train_number,
       v.source_station, v.source_station_code,
       v.destination_station, v.destination_station_code,
       v.journey_date, v.departure_time, v.arrival_time, v.arrival_date
from (values
  (1, 'JP BDTS EXP', '19723', 'Jaipur', 'JP', 'Bandra Terminus', 'BDTS', date '2026-12-09', time '08:20', time '05:10', date '2026-12-10'),
  (2, 'SAURASHTRA JANTA', '19217', 'Bandra Terminus', 'BDTS', 'Ahmedabad', 'ADI', date '2026-12-14', time '13:35', time '22:10', date '2026-12-14'),
  (3, 'SBIB BSB SF EXP', '12205', 'Sabarmati', 'SBIB', 'Jaipur', 'JP', date '2026-12-15', time '05:20', time '14:40', date '2026-12-15')
) as v(
  journey_sequence, train_name, train_number,
  source_station, source_station_code,
  destination_station, destination_station_code,
  journey_date, departure_time, arrival_time, arrival_date
)
on conflict (group_id, journey_sequence) do update
set train_name = excluded.train_name,
    train_number = excluded.train_number,
    source_station = excluded.source_station,
    source_station_code = excluded.source_station_code,
    destination_station = excluded.destination_station,
    destination_station_code = excluded.destination_station_code,
    journey_date = excluded.journey_date,
    departure_time = excluded.departure_time,
    arrival_time = excluded.arrival_time,
    arrival_date = excluded.arrival_date;

insert into public.travel_allocations (
  group_id, travel_member_id, journey_id,
  coach_number, seat_number, berth_type, train_class
)
select 'a2521461-074a-4143-99e1-36febb3b404e'::uuid, tm.id, tj.id, v.coach_number, v.seat_number, v.berth_type, null
from (values
  ('Nakshatra Sharma', 1, NULL, NULL, NULL),
  ('Nakshatra Sharma', 2, 'B4', '17', 'Lower Berth'),
  ('Nakshatra Sharma', 3, 'B2', '17', 'Lower Berth'),
  ('Abhinandan Gupta', 1, 'M1', '80', 'Side Upper Berth'),
  ('Abhinandan Gupta', 2, 'B4', '64', 'Side Upper Berth'),
  ('Abhinandan Gupta', 3, 'B2', '40', 'Side Upper Berth'),
  ('Harshpreet Kaur', 1, 'M2', '22', 'Upper Berth'),
  ('Harshpreet Kaur', 2, 'B4', '21', 'Middle Berth'),
  ('Harshpreet Kaur', 3, 'B2', '14', 'Upper Berth'),
  ('Harshvardhan Singh Rathore', 1, 'M2', '19', 'Upper Berth'),
  ('Harshvardhan Singh Rathore', 2, 'B4', '22', 'Upper Berth'),
  ('Harshvardhan Singh Rathore', 3, 'B2', '22', 'Upper Berth'),
  ('Isha Singhal', 1, 'M1', '67', 'Upper Berth'),
  ('Isha Singhal', 2, 'B4', '62', 'Upper Berth'),
  ('Isha Singhal', 3, 'B2', '6', 'Upper Berth'),
  ('Kavya Suman', 1, NULL, NULL, NULL),
  ('Kavya Suman', 2, 'B4', '20', 'Lower Berth'),
  ('Kavya Suman', 3, 'B2', '19', 'Upper Berth'),
  ('Krishna Agarwal', 1, 'M2', '11', 'Upper Berth'),
  ('Krishna Agarwal', 2, 'B4', '25', 'Lower Berth'),
  ('Krishna Agarwal', 3, 'B2', '18', 'Middle Berth'),
  ('Kunal Madan', 1, 'M1', '78', 'Upper Berth'),
  ('Kunal Madan', 2, 'B4', '19', 'Upper Berth'),
  ('Kunal Madan', 3, 'B2', '20', 'Lower Berth'),
  ('Parth Sharma', 1, 'M1', '77', 'Middle Berth'),
  ('Parth Sharma', 2, 'B4', '58', 'Middle Berth'),
  ('Parth Sharma', 3, 'B2', '8', 'Side Upper Berth'),
  ('Priyanshu Sharma', 1, 'M1', '75', 'Upper Berth'),
  ('Priyanshu Sharma', 2, 'B4', '59', 'Upper Berth'),
  ('Priyanshu Sharma', 3, 'B2', '5', 'Middle Berth'),
  ('Radhika Garg', 1, 'M2', '13', 'Middle Berth'),
  ('Radhika Garg', 2, 'B4', '18', 'Middle Berth'),
  ('Radhika Garg', 3, 'B2', '21', 'Middle Berth'),
  ('Shailendra Rai', 1, 'M2', '21', 'Middle Berth'),
  ('Shailendra Rai', 2, 'B4', '23', 'Side Lower Berth'),
  ('Shailendra Rai', 3, 'B2', '23', 'Side Lower Berth'),
  ('Priyanshi Jain', 1, 'M2', '18', 'Middle Berth'),
  ('Priyanshi Jain', 2, 'B4', '24', 'Side Upper Berth'),
  ('Priyanshi Jain', 3, 'B2', '24', 'Side Upper Berth'),
  ('Devesh Kumar', 1, NULL, NULL, NULL),
  ('Devesh Kumar', 2, NULL, NULL, NULL),
  ('Devesh Kumar', 3, NULL, NULL, NULL),
  ('Krishna Kumawat', 1, NULL, NULL, NULL),
  ('Krishna Kumawat', 2, NULL, NULL, NULL),
  ('Krishna Kumawat', 3, NULL, NULL, NULL),
  ('Jay Sharma', 1, NULL, NULL, NULL),
  ('Jay Sharma', 2, NULL, NULL, NULL),
  ('Jay Sharma', 3, NULL, NULL, NULL)
) as v(member_name, journey_sequence, coach_number, seat_number, berth_type)
join public.travel_members tm
  on tm.group_id = 'a2521461-074a-4143-99e1-36febb3b404e'::uuid
 and tm.member_name = v.member_name
join public.travel_journeys tj
  on tj.group_id = 'a2521461-074a-4143-99e1-36febb3b404e'::uuid
 and tj.journey_sequence = v.journey_sequence
on conflict (travel_member_id, journey_id) do update
set coach_number = excluded.coach_number,
    seat_number = excluded.seat_number,
    berth_type = excluded.berth_type,
    train_class = excluded.train_class,
    updated_at = now();

do $verify$
declare
  v_members integer;
  v_journeys integer;
  v_allocations integer;
  v_contacts integer;
  v_missing integer;
begin
  select count(*) into v_members from public.travel_members where group_id = 'a2521461-074a-4143-99e1-36febb3b404e'::uuid;
  select count(*) into v_journeys from public.travel_journeys where group_id = 'a2521461-074a-4143-99e1-36febb3b404e'::uuid;
  select count(*) into v_allocations from public.travel_allocations where group_id = 'a2521461-074a-4143-99e1-36febb3b404e'::uuid;
  select count(*) into v_contacts from private.travel_member_contact_keys where group_id = 'a2521461-074a-4143-99e1-36febb3b404e'::uuid;
  select count(*) into v_missing from public.travel_allocations
    where group_id = 'a2521461-074a-4143-99e1-36febb3b404e'::uuid and (coach_number is null or seat_number is null or berth_type is null);

  if v_members <> 16 or v_journeys <> 3 or v_allocations <> 48 or v_contacts <> 16 or v_missing <> 11 then
    raise exception 'JICOPS travel seed validation failed: members %, journeys %, allocations %, phone hashes %, missing %',
      v_members, v_journeys, v_allocations, v_contacts, v_missing;
  end if;
end;
$verify$;
