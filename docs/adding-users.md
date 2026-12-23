# Adding an authorized user

Admins manage users right in the app: **Account → Add a user**.

## One-time setup (two things)

1. Make yourself an admin. Sign in once on the live app
   (https://railroad-crossings-app.vercel.app), then run this in the Supabase
   SQL editor (project hbesqtcjkcjmzowhgowe):

   ```sql
   update public.accounts
   set is_admin = true, status = 'approved'
   where email = 'you@example.com';
   ```

2. Add the Supabase service role key to Vercel, so the app can invite people
   and sign you in as them: Vercel project → Settings → Environment Variables
   → add `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Project Settings → API →
   service_role), then redeploy.

## Adding someone

1. Open **Account** on the app (as admin). Under **Add a user**, enter their
   email, pick **Closure company** or **State or county agency**, type the
   company name, and tap **Add user**.
2. No email is sent. Their account is created and approved right away. They
   sign in themselves on the app: enter their email, tap "First time signing
   in, or forgot your password?", enter the 6-digit code from their email, and
   choose a password.

A .gov or .us agency address is approved automatically on first sign-in too,
so county and state staff can sign in on their own with no invite.

## Seeing the app from their side

Under **All accounts**, tap **View as** next to a person. You are signed in as
them and see exactly what they see. A bar at the top of the screen shows
"Viewing as <their email>" with **Switch back to my account** to return to
your own login.

## Passwords

Signing in takes an email and a password. First-time users (and anyone who
forgot their password) tap "First time signing in, or forgot your password?",
get a 6-digit code by email, and choose a password after entering the code.
People you add under Add a user do the same the first time they sign in.

## Notes

- The admin check is enforced on the server: only a signed-in admin can add
  users or view as someone.
- If an email already has an account, adding it again is refused — use
  **All accounts** to find them.
- **Make this person an admin** lets someone else approve accounts and add
  users too.
