# Blocked Crossings (temporary feature branch)

Crowdsourced "train blocking this crossing" reports.

## What is on this branch

- `blocked-crossings.js` — the whole feature (report form, saved crossings, alerts, map popup buttons).
- `index.html` — "Blocked" toolbar button, modal markup, script tag.
- `app.js` — adds report/confirm buttons to the nearest-crossings and map popups, and a Blocked badge in lookup results.
- `sw.js` — cache v26, includes the new script.
- `style.css` — styles for the modal, banner and buttons.
- `supabase/migrations/20261219_crossing_reports.sql` — the table this needs.

## One-time setup before testing

1. Open Supabase (project hbesqtcjkcjmzowhgowe) → SQL Editor.
2. Run `supabase/migrations/20261219_crossing_reports.sql`.

## How it works

- A report lasts 12 minutes. "Still blocked" pushes the timer out again.
- "Cleared" ends a report early.
- Saved crossings are stored on the device (localStorage). When a saved crossing gets a report, the app shows a banner and, if notifications are allowed, a browser notification.
- Reports are anonymous and tied to a random device id. There is no account requirement.
- A crossing with no report is shown as "No report" — never as "clear".
