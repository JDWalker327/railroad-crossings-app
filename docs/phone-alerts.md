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

## iPhone app (App Store build)

The iPhone app uses Apple push (APNs) instead of web push. One-time setup:

1. Run `supabase/migrations/20261251_device_tokens.sql` in the Supabase SQL editor.
2. Apple Developer portal -> Keys -> "+" -> name it "Railroad Crossings Push",
   tick **Apple Push Notifications service (APNs)**, continue and download the
   `.p8` file (it can only be downloaded once). Note the **Key ID** and your
   **Team ID** (top right of the portal).
3. In Vercel -> Settings -> Environment Variables add:
   - `APNS_KEY_P8` = the .p8 file, base64-encoded
     (PowerShell: `[Convert]::ToBase64String([IO.File]::ReadAllBytes("AuthKey_XXXXXXXXXX.p8"))`)
   - `APNS_KEY_ID` = the Key ID
   - `APNS_TEAM_ID` = your Team ID
   Then redeploy.
4. GitHub repo -> Actions -> "iOS TestFlight Build" -> Run workflow. The build
   now turns on Push Notifications for the App ID, adds the entitlement, and
   bundles the push module. Install the new build from TestFlight.
5. In the iPhone app, sign in and allow notifications when asked.

The workflow itself (capability, entitlement, plugin, bundling) is already set
up - steps 1-3 are the only manual ones.
