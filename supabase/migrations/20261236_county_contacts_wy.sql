-- Wyoming county contacts and non-emergency dispatch numbers.
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe,
-- after 20261235_county_contacts_wa_wi.sql.
--
-- Wyoming (23 counties):
--   phone          = county Road & Bridge department line, taken from each
--                    county's own website department page (CivicPlus/Wix/CMS
--                    county sites, checked December 2026). Big Horn County has
--                    no separate Road & Bridge line published; its Engineering
--                    Department line (307-568-2467) is used, which handles road
--                    permits and sign/road reports.
--   dispatch_phone = the county sheriff's office published non-emergency /
--                    dispatch line (from the statewide sheriff non-emergency
--                    directory and cross-checked with the Wyoming 211 sheriff
--                    listings and county websites where available).
-- Also adds the state DOT row S56 (WYDOT).
--
-- Safe to re-run.

alter table public.county_contacts add column if not exists dispatch_phone text;

insert into public.county_contacts (fips, county_name, state, office, phone, dispatch_phone, website, source_url) values
  ('56001', 'Albany County', 'WY', 'Albany County Road & Bridge', '(307) 742-2534', '(307) 721-2526', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56003', 'Big Horn County', 'WY', 'Big Horn County Road & Bridge', '(307) 568-2467', '(307) 568-2324', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56005', 'Campbell County', 'WY', 'Campbell County Road & Bridge', '(307) 682-4411', '(307) 682-7271', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56007', 'Carbon County', 'WY', 'Carbon County Road & Bridge', '(307) 324-9555', '(307) 324-2776', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56009', 'Converse County', 'WY', 'Converse County Road & Bridge', '(307) 358-3602', '(307) 358-4700', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56011', 'Crook County', 'WY', 'Crook County Road & Bridge', '(307) 283-1441', '(307) 283-1225', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56013', 'Fremont County', 'WY', 'Fremont County Road & Bridge', '(307) 332-1038', '(307) 332-5611', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56015', 'Goshen County', 'WY', 'Goshen County Road & Bridge', '(307) 532-3716', '(307) 532-4026', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56017', 'Hot Springs County', 'WY', 'Hot Springs County Road & Bridge', '(307) 864-3497', '(307) 864-2622', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56019', 'Johnson County', 'WY', 'Johnson County Road & Bridge', '(307) 684-2262', '(307) 684-5581', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56021', 'Laramie County', 'WY', 'Laramie County Road & Bridge', '(307) 633-4302', '(307) 637-6525', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56023', 'Lincoln County', 'WY', 'Lincoln County Road & Bridge', '(307) 877-2117', '(307) 885-5231', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56025', 'Natrona County', 'WY', 'Natrona County Road & Bridge', '(307) 235-9311', '(307) 235-9282', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56027', 'Niobrara County', 'WY', 'Niobrara County Road & Bridge', '(307) 334-2540', '(307) 334-2240', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56029', 'Park County', 'WY', 'Park County Road & Bridge', '(307) 527-8520', '(307) 527-8700', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56031', 'Platte County', 'WY', 'Platte County Road & Bridge', '(307) 322-3113', '(307) 322-2331', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56033', 'Sheridan County', 'WY', 'Sheridan County Road & Bridge', '(307) 674-2930', '(307) 672-2413', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56035', 'Sublette County', 'WY', 'Sublette County Road & Bridge', '(307) 367-6390', '(307) 367-4378', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56037', 'Sweetwater County', 'WY', 'Sweetwater County Road & Bridge', '(307) 922-5415', '(307) 875-1400', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56039', 'Teton County', 'WY', 'Teton County Road & Bridge', '(307) 733-7190', '(307) 733-2331', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56041', 'Uinta County', 'WY', 'Uinta County Road & Bridge', '(307) 783-1055', '(307) 783-1000', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56043', 'Washakie County', 'WY', 'Washakie County Road & Bridge', '(307) 347-4361', '(307) 347-2242', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('56045', 'Weston County', 'WY', 'Weston County Road & Bridge', '(307) 746-2642', '(307) 746-4441', null, 'https://www.wyomingcountycommissioners.org/counties'),
  ('S56', 'Wyoming DOT', 'WY', 'Wyoming DOT (WYDOT)', '(307) 777-4375', null, 'https://www.dot.state.wy.us', 'https://www.dot.state.wy.us/home/directory.html')
on conflict (fips) do nothing;

update public.county_contacts as c
set dispatch_phone = v.phone
from (values
  ('56001', '(307) 721-2526'),
  ('56003', '(307) 568-2324'),
  ('56005', '(307) 682-7271'),
  ('56007', '(307) 324-2776'),
  ('56009', '(307) 358-4700'),
  ('56011', '(307) 283-1225'),
  ('56013', '(307) 332-5611'),
  ('56015', '(307) 532-4026'),
  ('56017', '(307) 864-2622'),
  ('56019', '(307) 684-5581'),
  ('56021', '(307) 637-6525'),
  ('56023', '(307) 885-5231'),
  ('56025', '(307) 235-9282'),
  ('56027', '(307) 334-2240'),
  ('56029', '(307) 527-8700'),
  ('56031', '(307) 322-2331'),
  ('56033', '(307) 672-2413'),
  ('56035', '(307) 367-4378'),
  ('56037', '(307) 875-1400'),
  ('56039', '(307) 733-2331'),
  ('56041', '(307) 783-1000'),
  ('56043', '(307) 347-2242'),
  ('56045', '(307) 746-4441')
) as v(fips, phone)
where c.fips = v.fips and (c.dispatch_phone is null or c.dispatch_phone = '');
