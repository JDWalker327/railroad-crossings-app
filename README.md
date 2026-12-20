# Railroad Crossings App

A mobile-friendly dashboard for browsing nationwide railroad crossings and looking up Union Pacific crossings, backed by [Supabase](https://supabase.com/).

## PWA install support

The app now ships with a web app manifest, app icons, and a service worker so it can be installed directly from the browser while native app-store approvals are pending.

- The app now shows a dismissible install banner with **Install**, **Not now**, and **How** actions.
- If install prompting is unavailable, the banner still provides fallback guidance: open the browser menu and choose **Add to Home Screen** (or in iPhone Safari use **Share → Add to Home Screen**).
- The **How** panel includes step-by-step instructions for both **Install on Android** and **Install on iPhone**.
- **Already installed users** – once launched from the home screen in standalone mode, the install prompt/help banner stays hidden.

### Build / run notes for PWA behavior

- The site is still plain HTML + CSS + JavaScript with no build step.
- The service worker only registers on `http://localhost` or HTTPS origins, so use a local static server (`python3 -m http.server 8080`, `npx serve .`, Vercel, or GitHub Pages). It will not register from `file://`.
- Cached assets are limited to the app shell and icons. Supabase/API requests are not aggressively cached, so live data behavior stays unchanged.

### Limitations versus store apps

- Browser install is not the same as App Store / Play Store distribution or discovery.
- iOS installation must be started from Safari and has more platform limits than a native Capacitor build.
- Browser-installed PWAs may have reduced background execution, push/notification support, and device integration compared with store apps.

## Viewing the App

### Option 1 – Live (Vercel production)

The production origin used by the Android Play wrapper is:

```
https://railroad-crossings-app.vercel.app/
```

Use this URL for production verification (and as `APP_URL` for Stripe serverless environment variables).

### Option 2 – Live fallback (GitHub Pages)

```
https://jdwalker327.github.io/railroad-crossings-app/
```

### Option 3 – Local preview

Because the app is plain HTML + CSS + JavaScript (no build step), you can run it locally with any static file server.

**Python 3** (comes pre-installed on most systems):
```bash
cd railroad-crossings-app
python3 -m http.server 8080
```
Then open **http://localhost:8080** in your browser.

**Node.js / npx:**
```bash
npx serve .
```

> **Note:** The data tables require an active Supabase connection.  
> Supabase credentials are already embedded in `app.js` and work from any origin, so both the live site and your local preview will load real data.

---

## Trial window (server-side)

\`/api/trial-window\` keeps the 14-day free-trial start date server-side
(signed HttpOnly cookie per device + a RevenueCat subscriber attribute per
email), so cleared or evicted browser storage no longer restarts the window.

Environment variables (Vercel project settings):

- \`TRIAL_SIGNING_SECRET\` — required. Any random string of 16+ characters
  used to sign the trial cookie. Until it is set, the endpoint returns 503
  and the app falls back to the old local-storage behavior.
- \`REVENUECAT_SECRET_API_KEY\` — optional. The project secret key from the
  RevenueCat dashboard (Project settings → Secret API key). Enables the
  per-email trial ledger so a user who clears site data and re-enters the
  same email does not get a new window.


## Deploying to Production

"Production" for app-store parity is the Vercel origin (`https://railroad-crossings-app.vercel.app/`), since the Android app wrapper points there.

### Pre-merge checklist

Before promoting, confirm:

- [ ] You have previewed the changes locally (`python3 -m http.server 8080`) or in the PR's branch URL and the app behaves as expected
- [ ] The live Supabase data still loads correctly (DOT and subdivision lookups both return rows)
- [ ] No JavaScript console errors appear in the browser DevTools (F12 → Console)
- [ ] The table is readable on both a desktop browser and a mobile screen width

### Step-by-step promotion

1. **Open the pull request** on GitHub  
   `https://github.com/JDWalker327/railroad-crossings-app/pulls`

2. **Mark it Ready for Review**  
   If the PR is still in *Draft* status, click **"Ready for review"** near the bottom of the PR page. This is required before it can be merged.

3. **Merge into `main`**  
   Click **"Merge pull request"** → **"Confirm merge"**.  
   There is no automated test gate — merging is immediate.

4. **Wait for Vercel to redeploy** (~1–2 minutes)  
   Watch the deployment in your Vercel project dashboard (**Deployments** tab for `railroad-crossings-app`).  
   If your repo has Vercel GitHub Deployments enabled, the same status is also visible at:  
   `https://github.com/JDWalker327/railroad-crossings-app/deployments`

5. **Verify the live site**  
   Open `https://railroad-crossings-app.vercel.app/` and do a hard-refresh (**Ctrl + Shift + R** / **Cmd + Shift + R**) to bypass any browser cache.

### Rolling back

Vercel serves the latest deployed commit. To roll back:

1. Revert the merge commit on GitHub (`https://github.com/JDWalker327/railroad-crossings-app/commits/main` → find the merge commit → **"Revert"**)
2. Merge the auto-generated revert PR
3. Vercel redeploys automatically within ~1–2 minutes

## Android / Google Play release sync (TWA)

The Play app (`com.rail1.crossings`) should track the same production origin as web:

- Origin/host: `https://railroad-crossings-app.vercel.app`
- Start path: `/`
- TWA config source in this repo: `twa-manifest.json`

Current release metadata in `twa-manifest.json`:

- `appVersionCode`: `2`
- `appVersionName`: `1.0.1`

For each Play upload, increment both values (`appVersionCode` must always increase).

### Build signed Android App Bundle (AAB)

The Android wrapper project is not checked into this repo. Build it from a local Bubblewrap workspace.

1. Install Bubblewrap CLI (one-time, or use `npx`):  
   `npm i -g @bubblewrap/cli`
2. Create (or reuse) a local wrapper workspace, then initialize it once:  
   `mkdir -p /tmp/railroad-crossings-twa && cd /tmp/railroad-crossings-twa`  
   `bubblewrap init --manifest=https://railroad-crossings-app.vercel.app/manifest.webmanifest`
3. In that workspace's `twa-manifest.json`, align these tracked values from this repo's `twa-manifest.json`: `host`, `webManifestUrl`, `startUrl`, `packageId`, `appVersionCode`, `appVersionName`, `name`, `launcherName`.
4. Configure signing in the wrapper workspace before building (set keystore path, alias, and passwords in that workspace's `twa-manifest.json`, or provide them when Bubblewrap prompts).
5. Build release bundle from the wrapper workspace:  
   `bubblewrap build`
6. Bubblewrap outputs the `.aab` path at completion (typically under `app-release-bundle/`).

### Signing + app links prerequisites

- Keep your Play upload keystore available locally before step 3.
- Set `PLAY_APP_SIGNING_SHA256` in Vercel Project Environment Variables to your real **Play app signing certificate** SHA-256 fingerprint (Play Console → App Integrity).
- `vercel.json` rewrites `/.well-known/assetlinks.json` to `api/assetlinks`, which serves the production Digital Asset Links JSON from `PLAY_APP_SIGNING_SHA256`.
- Verify `https://railroad-crossings-app.vercel.app/.well-known/assetlinks.json` returns the expected package + fingerprint before rollout.

### Play Console upload + rollout checklist

1. Upload the generated `.aab` to **Internal testing** first.
2. Verify install/update path from existing Play users.
3. Verify in-app navigation: launch, back button, modal open/close, external links (Google Maps/Facebook/Play).
4. Verify deep links/app links open in-app after Digital Asset Links validation.
5. Verify loading/offline behavior (initial load, retry after reconnect, cached shell update).
6. Promote to production rollout once internal testing passes.

---

## Screenshots

| Desktop (1280 px) | Mobile (375 px) |
|---|---|
| ![Desktop view](https://github.com/user-attachments/assets/b18e281a-fa4c-48ac-a444-1a48aebe79d7) | ![Mobile view](https://github.com/user-attachments/assets/d0034bce-54df-4c58-886b-dceb95ec8269) |

On mobile, the header controls stack vertically and all buttons/inputs are sized for touch (≥ 44 px). The data table scrolls horizontally so no columns are hidden.

---

## Project Structure

```
index.html   – Page markup
style.css    – All styles, including responsive breakpoints
app.js       – Supabase queries and DOM rendering
sw.js        – Service worker for app-shell caching
manifest.webmanifest – PWA install metadata
twa-manifest.json – Trusted Web Activity config used for Play wrapper sync
.well-known/assetlinks.json.example – Template only (not the deployed app-links endpoint)
vercel.json  – Vercel rewrites (routes `/.well-known/assetlinks.json` to `api/assetlinks`)
api/         – Node/Vercel serverless functions for Stripe billing + generated app links (see below)
```

## Stripe billing setup

The app itself (`index.html`/`app.js`) is static and can be hosted on GitHub Pages, but GitHub Pages cannot run server code. The **Subscribe** and **Manage Subscription** buttons call a small serverless API under `api/` that must be deployed to a Node-capable host such as [Vercel](https://vercel.com) (Vercel auto-detects any `api/*.js` file as a serverless function and can also serve the static files, so you can point your production domain at Vercel).

### How it fits with RevenueCat

- RevenueCat remains the **source of truth for entitlements** — `app.js` still calls `Purchases.getSharedInstance().getCustomerInfo()` to decide whether to unlock Pro features. Nothing in this repo changes that.
- The user's **email address** is used as the single identifier tying everything together: it's sent to Stripe as the Checkout customer email, stored as `metadata.app_user_id` on the Stripe subscription/customer, and used as the RevenueCat App User ID (`Purchases.configure(...)` / `Purchases.logIn(...)`).
- In the RevenueCat dashboard, make sure the Stripe integration is connected (**Project Settings → Integrations → Stripe**) so RevenueCat picks up subscription events for that customer automatically.

### Required environment variables

Set these on your serverless host (e.g. Vercel → Project → Settings → Environment Variables). **Never commit real values** — a local `.env` is git-ignored for convenience.

| Variable | Used by | Description |
|---|---|---|
| `STRIPE_SECRET_KEY` | server only | Stripe secret key (`sk_live_...` / `sk_test_...`). Never sent to the browser. |
| `STRIPE_PRICE_MONTHLY` | server only | Price ID (`price_...`) for the $2.99/month plan. If the price already has a default trial configured in Stripe, that trial is used as-is; otherwise the checkout session applies a 14-day trial automatically. |
| `STRIPE_WEBHOOK_SECRET` | server only | Signing secret (`whsec_...`) for verifying `api/stripe-webhook`. |
| `APP_URL` | server only | Base URL of the deployed app (e.g. `https://yourdomain.com`, or `http://localhost:3000` for local dev), used to build Stripe Checkout/Billing Portal success/cancel/return URLs. |
| `PLAY_APP_SIGNING_SHA256` | server only | SHA-256 fingerprint of the **Play app signing certificate** used by `api/assetlinks` for `/.well-known/assetlinks.json`. |
| `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | reserved | Stripe publishable key, safe to expose client-side. Not required today since checkout/portal are fully redirect-based (no Stripe.js on the client), but reserved for future use — do not put the secret key here. |

### API endpoints

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/create-checkout-session` | POST `{ "email": "user@example.com" }` | Creates a Stripe Checkout session for the monthly plan and returns `{ "url": "..." }` to redirect to. |
| `/api/create-portal-session` | POST `{ "email": "user@example.com" }` | Looks up the Stripe customer by email and returns `{ "url": "..." }` for the Billing Portal. |
| `/api/stripe-webhook` | POST (Stripe-signed) | Verifies and logs subscription lifecycle events for local diagnostics. RevenueCat's own Stripe integration remains responsible for entitlement sync. |

All endpoints validate the email and return a JSON `{ "error": "..." }` with a 4xx/5xx status on invalid input, missing configuration, or Stripe failures — the frontend surfaces these messages in the paywall's status area.

### Local testing

1. Install dependencies: `npm install`
2. Run the app with a tool that can also serve the `api/` functions locally, e.g. [Vercel CLI](https://vercel.com/docs/cli): `npx vercel dev`
3. Create a `.env` file (git-ignored) with the variables above, using Stripe **test mode** keys and a **test** price ID.
4. Forward Stripe webhook events to your local server with the [Stripe CLI](https://stripe.com/docs/stripe-cli):
   ```bash
   stripe listen --forward-to localhost:3000/api/stripe-webhook
   ```
   Copy the `whsec_...` value it prints into `STRIPE_WEBHOOK_SECRET`.
5. Open the app, click **Subscribe**, enter an email and a [Stripe test card](https://stripe.com/docs/testing) (e.g. `4242 4242 4242 4242`), and confirm you're redirected back to `APP_URL`.
6. Click **Manage Subscription** with the same email to confirm the Billing Portal opens.

## Features

- **Railroad browsing** – Browse `public.railroads` with Class I quick-filter tabs and an Other Railroads dropdown
- **Lookup mode** – Search any UP crossing by DOT number or subdivision name
- **Google Maps links** – Open crossing coordinates directly in Google Maps when lat/lon are available
- **Responsive design** – Usable on screens from 320 px wide up to large desktop displays
- **Crossings Map** – Interactive Leaflet map with railroad filter and crossing markers (see below)

---

## Map Feature

Click the **🗺️ Map** button in the app toolbar to open the interactive crossings map.

### Filtering by railroad

The map filter bar lets you narrow visible crossings in two ways:

| Control | What it does |
|---|---|
| **Class I tabs** (BNSF, CN, CPKC, CSX, NS, Union Pacific) | Shows only that railroad's crossings as colored circle markers. Each railroad has a unique color. |
| **Class II dropdown** | Select any non-Class-I carrier from the dropdown to show its crossings. |
| **Show All** button | Resets to all crossings (up to the 5 000-row fetch limit). |

The map automatically fits its view to the visible markers and shows a legend with the selected railroad's color when a filter is active.

### Rendering reliability note

A prior blank-map issue was caused by modal sizing timing during Leaflet initialization. The map now:
- initializes with an OpenStreetMap tile layer and attribution,
- defers `invalidateSize()` until after modal layout has painted, and
- uses an explicit modal/map container height so tiles render reliably on open.

### Track lines

When a railroad is selected, the map is also ready to render **track geometry** (polylines) in the same highlight color. Track GeoJSON data is not yet included in this repo; the extension point is the `getTrackGeometry(railroadKey)` function in `app.js`.

**To add real track data:**
1. Host (or bundle) a GeoJSON FeatureCollection with the shape below.
2. Replace the stub in `getTrackGeometry` with a `fetch()` call or import.

Expected GeoJSON shape:
```json
{
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "geometry": { "type": "LineString", "coordinates": [[-118.3, 34.1], [-117.9, 34.0]] },
      "properties": { "railroad_key": "up", "subdivision": "Sunset" }
    }
  ]
}
```


## Accounts & closure approvals

Posting planned road closures is limited to approved accounts. Viewing closures stays public — drivers, EMS, agencies and residents need no account.

- **Account types:** closure company (`contractor`) and state / county agency (`agency`). Agency accounts with a `.gov` or `.us` email are approved automatically; every other request waits for an admin.
- **Sign-in:** Supabase Auth (email one-time code, or the emailed sign-in link). No passwords.
- **Who can post:** only approved accounts (and admins). The same rule is enforced by the database, so it cannot be bypassed from the browser.

### One-time setup

1. Run `supabase/migrations/20261221_accounts.sql` in the Supabase SQL editor (after `20261220_planned_closures.sql`).
2. Supabase dashboard → Authentication → URL Configuration: set **Site URL** to `https://railroad-crossings-app.vercel.app` and add `https://railroad-crossings-app.vercel.app/**` to the **Redirect URLs** (plus `https://jdwalker327.github.io/railroad-crossings-app/**` if you use GitHub Pages). Without this, emailed sign-in links go to `localhost` and fail.
3. Supabase dashboard → Authentication → Email Templates → Magic Link: include `{{ .Token }}` in the template so the email shows the 6-digit code the in-app code field uses. (The emailed link also works.)
4. Open the app, tap **Account**, and sign in once with your own email.
5. Make yourself admin (Supabase SQL editor):
   `update public.accounts set is_admin = true, status = 'approved' where email = 'you@example.com';`
6. Pending requests now show under **Account → Pending approvals** (Approve / Deny).
