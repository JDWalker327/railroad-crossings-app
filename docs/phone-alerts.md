# Phone alerts and the app icon badge

Web push notifications arrive when the app is closed, and the app icon badge
shows the number of unread closure alerts.

## One-time setup

1. Run `supabase/migrations/20261249_closure_assignment.sql` and
   `supabase/migrations/20261250_push_subscriptions.sql` in the Supabase SQL editor.
2. In Vercel -> Settings -> Environment Variables add:
   - `SUPABASE_SERVICE_ROLE_KEY` (if not already there)
   - `VAPID_PUBLIC_KEY` = `BPC1g0oqiTD7To3DqV65QQDVOWN42JCfoIbCFUiM_eqRy-VkGi_DwBrnMZuBOKqc790BQ59TaWGn5ZTRjJFV3JY`
   - `VAPID_PRIVATE_KEY` = (the private key that matches it)
3. Redeploy.

## Turning it on (each person)

Account -> **Turn on phone alerts**. The phone asks to allow notifications.

Works in the Android app and in Chrome on Android. On iPhone, add the site to
the home screen (Safari, iOS 16.4+) and turn alerts on there. The iPhone app
build (App Store) does not support web push - it needs native push.
