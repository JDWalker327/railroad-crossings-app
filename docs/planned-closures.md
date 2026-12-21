# Planned Road Closures

Crews post planned road closures for railroad work. Closures show on the map for everyone (drivers, EMS, agencies) and generate the notices crews have to send.

## One-time setup before testing

1. Open Supabase (project hbesqtcjkcjmzowhgowe) -> SQL Editor.
2. Run `supabase/migrations/20261220_planned_closures.sql`.
3. Run `supabase/migrations/20261221_accounts.sql`.
4. Run `supabase/migrations/20261222_county_contacts.sql` (county road-department contacts).
5. Run `supabase/migrations/20261223_county_contacts_tx.sql` (Texas county judges + TxDOT).
6. Run `supabase/migrations/20261224_county_contacts_tx_dispatch.sql` (Texas sheriff non-emergency dispatch numbers).

## How it works

- Toolbar button **Road Closures** opens the closure form and the active/upcoming closure list.
- Pick a crossing by DOT # or with "Find crossings near me" (no DOT # needed).
- Road type is auto-detected from the crossing's road name: `LA 423`, `TX 6`, `US 61`, `State Route 10` -> state highway; `CR 12`, `Parish Rd`, `Main St` -> county / local. The crew can override it.
- **State highway:** needs a permit and 30-day notice to the state highway department. The 30 days count from the date the department is notified; the form shows the earliest legal close date and warns when the chosen date is too early.
- **County / local road:** notify the county official of the closing, duration and detour, and let them know when it reopens.
- **Who to call:** once a crossing is picked, the form shows its county (looked up from the crossing's coordinates) and the road-authority phone number from the `county_contacts` table — the county road department for county / local roads, the state DOT for state highways. Tap the number to call. If a county is not on file yet, an approved account can add it right in the form. Louisiana's 64 parishes and DOTD are seeded by `supabase/migrations/20261222_county_contacts.sql`.
- Posting a closure generates the closure notice (copy or open in email). **Mark reopened** records the reopen time and generates the reopen notice.
- On the map, closures appear as an orange "road closed for work" pin (separate from the red 12-minute Blocked pins), with dates, detour and contact in the popup.
