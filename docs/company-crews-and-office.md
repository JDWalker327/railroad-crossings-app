# Company crews and the railroad-office view

Run `supabase/migrations/20261238_company_teams.sql` once in the Supabase SQL
editor, then redeploy.

## Track Source (or any closure company)

1. In **Account → Add a user**, add each tech with account type **Closure
   company** and the **same company name** (e.g. Track Source).
2. Make the owner a **company lead** — either tick **Company lead** when adding
   them, or tap **Make company lead** next to them under **All accounts**.
3. The company lead opens **Account** and sees **My company's crew**: each
   person at the company, how many closures they posted and how many permits
   they requested. Tapping a person lists their closures (road, DOT number,
   subdivision, dates, permit status).

## Rail 1 office (billing view)

1. Add the office users with account type **Railroad office** and company
   name **Rail 1** (for example `billing@rail1.com`).
2. They open **Account → Closures by subdivision**, type a subdivision
   (e.g. Livonia Sub), pick a date, and see every crossing closed on that
   subdivision that day — with the permit status for each.
3. Railroad office accounts can never post or change closures.

New closures store the subdivision and milepost of the crossing when posted.
The migration fills those in for closures from the last 90 days.
