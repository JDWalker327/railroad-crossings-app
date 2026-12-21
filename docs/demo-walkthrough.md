# Demo walkthrough

Live app: https://railroad-crossings-app.vercel.app

A 6-8 minute run-through for showing the app to a partner. Open it on a phone
as well as a laptop; the install banner and the "Find crossings near me"
button both work better on a phone.

## Before the demo

- Sign in once on the device you will demo from. Accounts with a .gov / .us
  email are approved automatically; any other email needs an admin to approve
  it, or run this in the Supabase SQL editor (project hbesqtcjkcjmzowhgowe):
  ```
  update public.accounts set is_admin = true, status = 'approved'
  where email = 'you@example.com';
  ```
- The tables are clean right now: one cancelled test closure (DOT #742518G,
  Faulk Street, Texas) and four expired blocked-crossing reports. Nothing
  active shows on the map at the start.
- Check the county lookup for the county you plan to demo (Tooele, UT was
  verified: county office (435) 843-3140, dispatch (435) 882-5600).

## The flow

1. **Open the map.** Nationwide crossings, search by DOT # (try 742518G) or
   "Find crossings near me". Popups show the road, railroad and nearest
   crossings.
2. **Blocked Crossings (crowdsourced).** From a crossing card, report it as
   blocked. A report lasts 12 minutes; "Still blocked" pushes the timer out,
   "Cleared" ends it early. Reports are anonymous (device id, no account).
   Save a crossing to get a banner and a phone notification when someone
   reports it.
3. **Road Closures (planned work).** The Road Closures button opens the
   closure form and the active / upcoming list.
   - Pick the crossing by DOT # or "Find crossings near me".
   - Choose road type: state highway or county / local road.
   - **County contact lookup** fills in the responsible office and its phone
     (tap to call) plus the official page link, and the county sheriff's
     non-emergency dispatch line. 1,675 rows cover all 1,652 counties in the
     23 states, plus one state DOT row per state.
   - **Draw detour on map**: tap the turn-off, each turn, and where it rejoins
     the road; the detour text is written from the tapped route.
   - **State highways**: permit status and the 30-day notice check, counted
     from the date the state highway department was notified.
   - **Notices**: Closure notice and Reopen notice are generated as text ready
     to send.
4. **Access tiers.** Public / drivers: view only. Agency: view and
   acknowledge. Contractor / agency (approved): post and edit closures. Admin:
   approve or deny pending accounts.

## Talking points

- The blocked-crossing report is live in under a minute and needs no account.
- Every closure carries the right authority's number and a dispatch number,
  so a driver or dispatcher can call from the same screen.
- Detour and notice text come out of the same form, so the notice matches what
  is on the map.
- The app installs to the home screen (PWA) while the store builds are pending.
