-- County road-authority contacts for planned closures.
-- Run once in the Supabase SQL editor for project hbesqtcjkcjmzowhgowe,
-- after 20261221_accounts.sql.
--
-- One row per county (5-digit county FIPS) plus one per state highway
-- department ('S' + 2-digit state FIPS, e.g. S22 = Louisiana DOTD).
-- The app finds the crossing's county from its coordinates and shows the
-- phone number to call before a closure.
--
-- Seeded with Louisiana's 64 parishes and Louisiana DOTD. Other states can be
-- added the same way, or from the app by an approved account when a county
-- is not on file yet.

create table if not exists public.county_contacts (
  fips text primary key,
  county_name text not null,
  state text not null,
  office text not null default '',
  phone text not null default '',
  website text,
  source_url text,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid()
);

alter table public.county_contacts enable row level security;

drop policy if exists "county_contacts_select" on public.county_contacts;
create policy "county_contacts_select" on public.county_contacts for select
  using (true);

drop policy if exists "county_contacts_insert" on public.county_contacts;
create policy "county_contacts_insert" on public.county_contacts for insert
  with check (public.is_approved_poster());

drop policy if exists "county_contacts_update" on public.county_contacts;
create policy "county_contacts_update" on public.county_contacts for update
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "county_contacts_delete" on public.county_contacts;
create policy "county_contacts_delete" on public.county_contacts for delete
  using (public.is_admin());

grant select on public.county_contacts to anon, authenticated;
grant insert, update on public.county_contacts to authenticated;

-- Seed: Louisiana parishes (FIPS 22xxx) and Louisiana DOTD (S22).
insert into public.county_contacts (fips, county_name, state, office, phone, source_url) values
  ('22001', 'Acadia Parish', 'LA', 'Acadia Parish Road Department', '337-788-8861', 'http://www.appj.org/road-maintenance'),
  ('22003', 'Allen Parish', 'LA', 'Allen Parish Department of Public Works', '337-639-4328', 'https://www.allenparishpolicejury.com/roads_bridges_drainage/index.php'),
  ('22005', 'Ascension Parish', 'LA', 'Ascension Parish Department of Public Works', '225-450-1200', 'http://ascensionparish.net/departments/public-works'),
  ('22007', 'Assumption Parish', 'LA', 'Assumption Parish Public Works Department', '985-369-7742', 'http://assumptionoep.com/231/Roads-and-Bridges'),
  ('22009', 'Avoyelles Parish', 'LA', 'Avoyelles Parish Police Jury Road & Bridge Department', '318-964-2142', 'https://www.avoypj.org/general-9'),
  ('22011', 'Beauregard Parish', 'LA', 'Beauregard Parish Public Works Department', '337-462-0675', 'https://www.beauparish.org/PublicWorks.htm'),
  ('22013', 'Bienville Parish', 'LA', 'Bienville Parish Road Department', '318-263-2019', 'https://www.bienvilleparish.org/services/departments/road-department'),
  ('22015', 'Bossier Parish', 'LA', 'Bossier Parish Highway Department', '318-965-3752', 'http://bossierparishla.gov/police-jury/divisions/highway-department'),
  ('22017', 'Caddo Parish', 'LA', 'Caddo Parish Public Works', '318-226-6930', 'https://caddo.gov/public-works'),
  ('22019', 'Calcasieu Parish', 'LA', 'Calcasieu Parish Engineering / Public Works', '337-721-3700', 'https://www.calcasieu.gov/services/engineering-and-public-works/public-works'),
  ('22021', 'Caldwell Parish', 'LA', 'Caldwell Parish Police Jury Road Supervisor', '318-649-2681', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22023', 'Cameron Parish', 'LA', 'Cameron Parish Public Works', '337-775-5718', 'http://cameronpj.org/departments-and-services/public-works'),
  ('22025', 'Catahoula Parish', 'LA', 'Catahoula Parish Police Jury', '318-744-5435', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22027', 'Claiborne Parish', 'LA', 'Claiborne Parish Highway Department', '318-927-2932', 'https://www.claiborneparish.org/highway.php'),
  ('22029', 'Concordia Parish', 'LA', 'Concordia Parish Police Jury Road Supervisor', '318-757-8340', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22031', 'De Soto Parish', 'LA', 'DeSoto Parish Road Department', '318-872-2131', 'https://www.desotoppj.com/Departments/roads'),
  ('22033', 'East Baton Rouge Parish', 'LA', 'East Baton Rouge Parish Department of Public Works', '225-389-3246', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22035', 'East Carroll Parish', 'LA', 'East Carroll Parish Department of Public Works', '318-559-2878', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22037', 'East Feliciana Parish', 'LA', 'East Feliciana Parish Public Works Department', '225-683-8577', 'https://efparish.org/roads-and-bridges'),
  ('22039', 'Evangeline Parish', 'LA', 'Evangeline Parish Police Jury', '337-363-5651', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22041', 'Franklin Parish', 'LA', 'Franklin Parish Police Jury', '318-439-0420', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22043', 'Grant Parish', 'LA', 'Grant Parish Public Works', '318-899-5755', 'http://gppj.org/public-works'),
  ('22045', 'Iberia Parish', 'LA', 'Iberia Parish Public Works Department', '337-364-8474', 'https://www.iberiaparishgovernment.com/department/public-works'),
  ('22047', 'Iberville Parish', 'LA', 'Iberville Parish Public Works Department', '225-687-5148', 'https://ibervilleparish.com/departments/public-works'),
  ('22049', 'Jackson Parish', 'LA', 'Jackson Parish Road Department', '318-259-5661', 'https://www.jacksonparishpolicejury.org/roaddepartment'),
  ('22051', 'Jefferson Parish', 'LA', 'Jefferson Parish Department of Streets', '504-349-5800', 'https://www.jeffparish.gov/472/Streets'),
  ('22053', 'Jefferson Davis Parish', 'LA', 'Jefferson Davis Parish Road Department', '337-824-6290', 'https://www.jdppj.net/roads-bridges/'),
  ('22055', 'Lafayette Parish', 'LA', 'Lafayette Parish Government', '337-291-8137', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22057', 'Lafourche Parish', 'LA', 'Lafourche Parish Department of Public Works', '985-537-7603', 'https://www.lafourchegov.org/department/public-works'),
  ('22059', 'La Salle Parish', 'LA', 'LaSalle Parish Police Jury Road Supervisor', '318-452-7409', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22061', 'Lincoln Parish', 'LA', 'Lincoln Parish Public Works', '318-251-5100', 'https://www.lincolnparish.gov/publicworks'),
  ('22063', 'Livingston Parish', 'LA', 'Livingston Parish Public Works Department', '225-686-3030', 'https://www.livingstonparishla.gov/publicWorks'),
  ('22065', 'Madison Parish', 'LA', 'Madison Parish Road Department', '318-574-3451', 'https://www.madisonparish.org/departments/road-department'),
  ('22067', 'Morehouse Parish', 'LA', 'Morehouse Parish Highway Department', '318-281-5920', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22069', 'Natchitoches Parish', 'LA', 'Natchitoches Parish Department of Public Works', '318-357-2200', 'http://npgov.org/department/public-works'),
  ('22071', 'Orleans Parish', 'LA', 'Orleans Parish Department of Public Works', '504-658-1095', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22073', 'Ouachita Parish', 'LA', 'Ouachita Parish Public Works', '318-387-2383', 'https://www.oppj.org/departments/public_works/contact.php'),
  ('22075', 'Plaquemines Parish', 'LA', 'Plaquemines Parish Engineering and Public Works Department', '504-934-6116', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22077', 'Pointe Coupee Parish', 'LA', 'Pointe Coupee Parish Police Jury', '225-638-9556', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22079', 'Rapides Parish', 'LA', 'Rapides Parish Public Works Department', '318-473-6660', 'https://rppj.com/departments/public-works'),
  ('22081', 'Red River Parish', 'LA', 'Red River Parish Police Jury Road Department', '(318) 932-6523', 'https://rrppj.org/Divisions/Division.aspx?Name=Road%20Department'),
  ('22083', 'Richland Parish', 'LA', 'Richland Parish Police Jury', '318-728-2061', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22085', 'Sabine Parish', 'LA', 'Sabine Parish Road Department', '(318) 256-6231', 'http://www.sabineparishpolicejury.com/Divisions/Division.aspx?Name=Road%20Department'),
  ('22087', 'St. Bernard Parish', 'LA', 'St. Bernard Parish Government', '504-278-4200', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22089', 'St. Charles Parish', 'LA', 'St. Charles Parish Department of Public Works', '(985) 783-5102', 'https://www.stcharlesparish.gov/departments/public-works'),
  ('22091', 'St. Helena Parish', 'LA', 'St. Helena Parish Public Works Department', '(225) 222-6443', 'https://www.sthelenaparish.la.gov/'),
  ('22093', 'St. James Parish', 'LA', 'St. James Parish Government', '225-562-2260', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22095', 'St. John the Baptist Parish', 'LA', 'St. John the Baptist Parish Public Works', '(985) 652-4815', 'https://www.sjbparish.gov/Departments/Public-Works'),
  ('22097', 'St. Landry Parish', 'LA', 'St. Landry Parish Public Works', '(337) 407-0950', 'http://stlandrypg.org/contact'),
  ('22099', 'St. Martin Parish', 'LA', 'St. Martin Parish Government Road Supervisor', '337-394-2200', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22101', 'St. Mary Parish', 'LA', 'St. Mary Parish Public Works Department', '337-828-4100', 'https://stmaryparishla.gov/public-works-department'),
  ('22103', 'St. Tammany Parish', 'LA', 'St. Tammany Parish Department of Public Works', '985-898-2557', 'https://www.sttammany.gov/departments/public_works'),
  ('22105', 'Tangipahoa Parish', 'LA', 'Tangipahoa Parish Public Works', '985-748-3211', 'http://www.tangipahoa.org/government/public-works'),
  ('22107', 'Tensas Parish', 'LA', 'Tensas Parish Police Jury Road Supervisor', '318-766-3726', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22109', 'Terrebonne Parish', 'LA', 'Terrebonne Parish Consolidated Government', '985-873-6734', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22111', 'Union Parish', 'LA', 'Union Parish Road Maintenance', '318-245-3044', 'https://uppj.org/departments'),
  ('22113', 'Vermilion Parish', 'LA', 'Vermilion Parish Public Works Department', '337-898-4330', 'https://vermilionparishpolicejury.com/2012CONTACTS.html'),
  ('22115', 'Vernon Parish', 'LA', 'Vernon Parish Public Works Department', '337-239-9933', 'https://www.vppjla.com/?page_id=41'),
  ('22117', 'Washington Parish', 'LA', 'Washington Parish Government', '985-839-7825', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22119', 'Webster Parish', 'LA', 'Webster Parish Police Jury', '318-377-7564', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22121', 'West Baton Rouge Parish', 'LA', 'West Baton Rouge Parish Roads Department', '225-336-2414', 'https://wbrgovernment.org/172/Roads'),
  ('22123', 'West Carroll Parish', 'LA', 'West Carroll Parish Police Jury', '318-428-3390', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('22125', 'West Feliciana Parish', 'LA', 'West Feliciana Parish Roads and Bridges', '225-635-6126', 'https://www.wfparish.org/roads-and-bridges'),
  ('22127', 'Winn Parish', 'LA', 'Winn Parish Police Jury Road Superintendent', '318-628-6812', 'http://perba.dotd.louisiana.gov/WELCOME.NSF/LAPN'),
  ('S22', 'Louisiana DOTD', 'LA', 'Louisiana DOTD Headquarters Right-of-Way Permits', '225-379-1927', 'https://dotd.la.gov/about/office-of-project-delivery/engineering/road-design/right-of-way-permits/permit-contacts')
on conflict (fips) do nothing;
