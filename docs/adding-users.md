# Adding an authorized user

The road-closure side lets a person create their own account row by signing in
with their email. Rows for a Gmail / non-.gov address always start as
**pending**, and only an admin can approve them. So adding someone is two
steps: they sign in once, then an admin approves them.

## One-time: make yourself an admin

Sign in once on the live app (https://railroad-crossings-app.vercel.app),
then run this in the Supabase SQL editor (project hbesqtcjkcjmzowhgowe):

```sql
update public.accounts
set is_admin = true, status = 'approved'
where email = 'you@example.com';
```

Reload the app. The **Account** panel now shows **Pending approvals**.

## Adding Clint Birchell (Track Source)

1. Send Clint the app link: https://railroad-crossings-app.vercel.app
2. He opens **Account**, enters **tracksourcellc@gmail.com**, picks
   **Closure company (Track Source, railroad contractors)**, types
   **Track Source** as the company, and taps **Send sign-in code**. He enters
   the code from his email and taps **Sign in**. His account row is created as
   pending.
3. As admin, open **Account** on the app: Clint appears under
   **Pending approvals** as *Closure company · Track Source*. Tap **Approve**.
   He can now post and edit planned closures.

## Or approve him from the SQL editor

After his first sign-in (his row exists then), run:

```sql
update public.accounts
set status = 'approved',
    account_type = 'contractor',
    company = 'Track Source'
where email = 'tracksourcellc@gmail.com';
```

(Leave `is_admin` off — he posts closures; he does not need to approve
accounts.)

## Note

A .gov or .us agency address is approved automatically on first sign-in, so
county and state staff need no approval step.
