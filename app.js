console.log("app start");

function escHtml(val) {
  if (val == null) return "";
  return String(val)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function hasLatLon(lat, lon) {
  return (
    lat != null &&
    lon != null &&
    String(lat).trim().length > 0 &&
    String(lon).trim().length > 0
  );
}

function googleMapsUrl(lat, lon) {
  return `https://www.google.com/maps?q=${encodeURIComponent(lat)},${encodeURIComponent(lon)}`;
}

function googleMapsDirectionsUrl(lat, lon) {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(lat)},${encodeURIComponent(lon)}`;
}

function firstDefinedPropertyValue(obj, keys) {
  for (const key of keys) {
    const value = obj && obj[key];
    if (value != null && String(value).trim() !== "") {
      return String(value).trim();
    }
  }
  return "N/A";
}

const MAP_MILEPOST_KEYS = ["mile_post_num", "milepost", "MILEPOST", "mp", "mile_post"];
const MAP_SUBDIVISION_KEYS = ["subdivision", "subdivision_name", "sub", "SUBDIVISION"];

function formatMapMarkerInfoText(props = {}, escapeValues = false) {
  const milepostValue = firstDefinedPropertyValue(props, MAP_MILEPOST_KEYS);
  const subdivisionValue = firstDefinedPropertyValue(props, MAP_SUBDIVISION_KEYS);
  const milepost = escapeValues ? escHtml(milepostValue) : milepostValue;
  const subdivision = escapeValues ? escHtml(subdivisionValue) : subdivisionValue;
  return `Milepost ${milepost} · ${subdivision}`;
}

function mapIconSvg() {
  return `
    <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" focusable="false">
      <path fill="currentColor" d="M12 2c-3.86 0-7 3.14-7 7 0 5.25 7 13 7 13s7-7.75 7-13c0-3.86-3.14-7-7-7zm0 9.5A2.5 2.5 0 1 1 12 6a2.5 2.5 0 0 1 0 5.5z"/>
    </svg>
  `;
}

function mapLinkHtml(lat, lon) {
  if (!hasLatLon(lat, lon)) return "";
  const url = googleMapsUrl(lat, lon);
  return `
    <a class="map-icon-link" href="${url}" target="_blank" rel="noopener noreferrer"
       title="Open in Google Maps" aria-label="Open in Google Maps">
      ${mapIconSvg()}
    </a>
  `;
}

const SUBDIVISION_PAGE_SIZE = 1000;

function collectSubdivisionNames(rows) {
  const seen = new Set();
  const names = [];
  (rows || []).forEach((row) => {
    const name = (row.subdivision || "").trim();
    const normalized = name.toLowerCase();
    if (!name || JUNK_SUBDIVISIONS.has(normalized) || seen.has(normalized)) return;
    seen.add(normalized);
    names.push(name);
  });
  names.sort((a, b) => a.localeCompare(b));
  return names;
}

async function fetchAllSubdivisionRows(buildQuery, pageSize = SUBDIVISION_PAGE_SIZE) {
  const allRows = [];
  let from = 0;

  while (true) {
    const { data, error } = await buildQuery()
      .order("subdivision", { ascending: true })
      .range(from, from + pageSize - 1);

    if (error) return { data: null, error };

    const rows = data || [];
    allRows.push(...rows);

    if (rows.length < pageSize) {
      return { data: allRows, error: null };
    }

    from += pageSize;
  }
}

const supabaseClient = supabase.createClient(
  "https://hbesqtcjkcjmzowhgowe.supabase.co",
  "sb_publishable_Q0n-culzSKm8afh8tArpXw_WwQZIY0Y"
);

async function incrementVisitCount() {
  console.log("Calling increment_visits...");
  const { data, error } = await supabaseClient.rpc("increment_visits");
  console.log("RPC result:", data, error);
}

const RC_API_KEY = "test_vezqxpsVQsJhojZTVPszjBzzPdX";
const RC_ENTITLEMENT = "premium";
const RC_PRODUCT_ID = "railroad_crossings_monthly";

// ── RevenueCat SDK safe accessor ────────────────────────────────────────────
//
// The RevenueCat Web Billing SDK is loaded from a CDN via a <script> tag
// before app.js, so window.Purchases should already be set by the time this
// file runs. If that script failed to load (blocked/slow CDN, offline,
// ad-blocker, etc.) window.Purchases will simply be undefined. Always read
// the SDK through this accessor instead of referencing the bare `Purchases`
// global, which throws a ReferenceError when the identifier was never
// declared.
function getPurchasesSdk() {
  if (typeof window === "undefined") return undefined;
  const sdk = window.Purchases;
  if (!sdk) return undefined;
  // The official RevenueCat Web Billing UMD bundle exposes its API as
  // window.Purchases.Purchases (a namespace object wrapping the SDK class)
  // rather than window.Purchases itself. Unwrap it defensively so RC.configure
  // / RC.getSharedInstance keep working regardless of which shape loads
  // (e.g. in tests, a flat mock is assigned directly to window.Purchases).
  if (typeof sdk.configure === "function" && typeof sdk.getSharedInstance === "function") {
    return sdk;
  }
  if (sdk.Purchases && typeof sdk.Purchases.configure === "function") {
    return sdk.Purchases;
  }
  return sdk;
}

const RC = getPurchasesSdk();

// Capability flag computed once at startup so billing UI can be gated
// (disabled/hidden) instead of crashing when the SDK isn't available.
const isPurchasesSdkAvailable = !!RC;

// Tracks whether RC.configure() has completed successfully. changeUser() is
// only available on the instance returned by RC.getSharedInstance() once
// configure() has run, so the Subscribe flow gates its changeUser() call on
// this flag instead of assuming the SDK is ready as soon as the page loads.
let isRevenueCatConfigured = false;

// changeUser (used to link the Stripe/email identity before checkout — see
// handlePaywallSubscribe) lives on the *instance* returned by
// RC.getSharedInstance(), not on the SDK class itself, so it can't be
// confirmed structurally without invoking the SDK (which may require
// configure() to have run first). This flag just confirms the resolved SDK
// shape exposes getSharedInstance at all, i.e. that attempting
// RC.getSharedInstance().changeUser(...) is meaningful rather than
// guaranteed to throw "getSharedInstance is not a function".
const isChangeUserCapable = !!(RC && typeof RC.getSharedInstance === "function");

// Production default: users are locked/free until entitlement is confirmed.
let isPro = false;

// Why the last entitlement check came back locked, shown on the paywall so a
// paying subscriber can see what the server found (e.g. wrong email/status).
let entitlementNote = "";

// Last CustomerInfo fetched from RevenueCat. Its managementURL points at the
// billing provider portal (Paddle for web, Play/App Store for store builds)
// where a subscriber can update their card or cancel.
let lastCustomerInfo = null;

function getManagementUrl(customerInfo) {
  if (!customerInfo) return null;
  if (typeof customerInfo.managementURL === "string" && customerInfo.managementURL) {
    return customerInfo.managementURL;
  }
  const subs = customerInfo.subscriptions || {};
  for (const key of Object.keys(subs)) {
    const url = subs[key]?.managementURL;
    if (typeof url === "string" && url) return url;
  }
  return null;
}

// The RevenueCat subscribe/checkout link now includes the user's email as
// the App User ID, so the paywall lockout is active again.
const PAYWALL_DISABLED = false;

function hasActiveEntitlement(customerInfo) {
  return !!customerInfo?.entitlements?.active?.[RC_ENTITLEMENT];
}

function getIsPro() {
  return isPro;
}

// ── Access gate ─────────────────────────────────────────────────
// Full crossing details unlock for subscribed users only. The free trial is
// provided entirely by the billing provider (the Google Play base plan offer
// or the RevenueCat web paywall), so RevenueCat reports every trial and
// subscription; the app keeps no device-side trial clock of its own.
// ── Google Play Billing (Android TWA) ─────────────────────────────────────────────
// Inside the Bubblewrap Trusted Web Activity (once it is built with the
// playBilling feature enabled) the Digital Goods API is available, and
// Google requires digital subscriptions to go through Play Billing instead
// of the web/Stripe checkout. Play handles the account and the 14-day free
// trial offer defined in the Play Console.
const PLAY_PRODUCT_ID = "railroad_premium_monthly";
const PLAY_BASE_PLAN_ID = "monthly-auto-renew";
const PLAY_OFFER_ID = "free-trial-2w";
// Play subscriptions are hierarchical (subscription → base plan → offer) and
// getDetails only accepts the forms Play actually knows about, so try the
// most specific form first and use whichever one Play returns.
const PLAY_PRODUCT_CANDIDATES = [
  `${PLAY_PRODUCT_ID}:${PLAY_BASE_PLAN_ID}:${PLAY_OFFER_ID}`,
  `${PLAY_PRODUCT_ID}:${PLAY_BASE_PLAN_ID}`,
  PLAY_PRODUCT_ID,
];
const PLAY_PACKAGE_NAME = "com.rail1.crossings";
let playBillingService = null;
// Why Play Billing is missing, when it is: shown in the paywall on Android so a
// broken build is visible instead of silently selling on the web.
let playBillingError = "";

async function initPlayBilling() {
  if (typeof window === "undefined" || !("getDigitalGoodsService" in window)) {
    playBillingError = "this app build has no Digital Goods API";
    return null;
  }
  try {
    playBillingService = await window.getDigitalGoodsService(
      "https://play.google.com/billing"
    );
  } catch (e) {
    console.warn("Google Play Billing unavailable:", e);
    playBillingError = `${e?.name || "error"}: ${e?.message || e}`;
    playBillingService = null;
  }
  return playBillingService;
}

async function getActivePlayPurchase() {
  if (!playBillingService) return null;
  try {
    const purchases = await playBillingService.listPurchases();
    const list = Array.isArray(purchases) ? purchases : [];
    return (
      list.find(
        (p) =>
          p &&
          p.productId === PLAY_PRODUCT_ID &&
          (!p.state || p.state === "purchased")
      ) || null
    );
  } catch (e) {
    console.warn("Play purchase lookup failed:", e);
    return null;
  }
}

async function purchasePlaySubscription() {
  if (typeof PaymentRequest === "undefined") {
    throw new Error("This device does not support in-app purchases.");
  }

  let item = null;
  for (const candidate of PLAY_PRODUCT_CANDIDATES) {
    try {
      const details = await playBillingService.getDetails([candidate]);
      if (details && details[0]) {
        item = details[0];
        break;
      }
    } catch (e) {
      console.warn("Play getDetails failed for", candidate, e);
    }
  }
  if (!item) {
    throw new Error(
      `The subscription is not available in the Play Store yet (${PLAY_PRODUCT_ID}).`
    );
  }
  // Use the exact item Play returned — for subscriptions that includes the
  // base plan, and a bare product id can fail to open the purchase sheet.
  const playSku = item.itemId || PLAY_PRODUCT_ID;

  const request = new PaymentRequest(
    [
      {
        supportedMethods: "https://play.google.com/billing",
        data: { sku: playSku },
      },
    ],
    {
      total: {
        label: item.title || "Railroad Crossings Pro",
        amount: {
          currency: (item.price && item.price.currency) || "USD",
          value: (item.price && item.price.value) || "2.99",
        },
      },
    }
  );

  const response = await request.show();
  const purchaseToken =
    (response && response.details && response.details.purchaseToken) || null;

  if (!purchaseToken) {
    try {
      await response.complete("fail");
    } catch (e) {}
    throw new Error("Purchase was not completed.");
  }

  try {
    await playBillingService.acknowledge(purchaseToken, false);
  } catch (e) {
    console.warn("Play acknowledge failed:", e);
  }
  try {
    await response.complete("success");
  } catch (e) {}
}

// ── Email identity (Stripe customer ↔ RevenueCat App User ID mapping) ─────
//
// Stripe checkout/billing-portal and RevenueCat both need a stable
// identifier per user. This app has no account system, so the user's email
// address (entered once at subscribe time) is used as that identifier for
// both systems.
const USER_EMAIL_STORAGE_KEY = "user_email";
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidEmail(email) {
  return typeof email === "string" && EMAIL_PATTERN.test(email.trim());
}

function getStoredUserEmail(store = (typeof localStorage !== "undefined" ? localStorage : null)) {
  if (!store || typeof store.getItem !== "function") return "";
  try {
    return store.getItem(USER_EMAIL_STORAGE_KEY) || "";
  } catch (error) {
    console.warn("Unable to read stored user email:", error);
    return "";
  }
}

function persistUserEmail(email, store = (typeof localStorage !== "undefined" ? localStorage : null)) {
  if (!store || typeof store.setItem !== "function") return;
  try {
    store.setItem(USER_EMAIL_STORAGE_KEY, email.trim().toLowerCase());
  } catch (error) {
    console.warn("Unable to persist user email:", error);
  }
}

async function initRevenueCat() {
  if (!RC) {
    // No-op gracefully: the SDK never loaded, so there's nothing to
    // configure. Skip straight to the conservative locked/free entitlement
    // check below rather than throwing a ReferenceError on a bare
    // `Purchases` reference.
    console.warn(
      "RevenueCat init skipped: RevenueCat Web Billing SDK (window.Purchases) is not loaded."
    );
  } else {
    try {
      const storedEmail = getStoredUserEmail();
      let userId;
      if (isValidEmail(storedEmail)) {
        // Prefer the email once known so RevenueCat's App User ID matches the
        // Stripe customer email used for checkout/billing-portal.
        userId = storedEmail.trim().toLowerCase();
      } else {
        userId = localStorage.getItem("rc_user_id");
        if (!userId) {
          userId = crypto.randomUUID();
          localStorage.setItem("rc_user_id", userId);
        }
      }
      RC.configure(RC_API_KEY, userId);
      // Mark as configured only after configure() succeeds
      isRevenueCatConfigured = true;
    } catch (e) {
      console.error("RevenueCat init error:", e);
    }
  }

  // Connect to Google Play Billing when running inside the Android TWA.
  await initPlayBilling();

  // Always check entitlements (even if configure failed/was skipped above)
  // so isPro reflects the conservative locked/free default, then refresh
  // the UI and billing capability gating.
  await checkEntitlements();
  refreshBillingCapabilityUi();
  if (typeof renderActiveResults === "function") {
    renderActiveResults();
  }
}

async function checkEntitlements() {
  let pro = false;

  if (!RC) {
    // Safe default: no SDK means no confirmed entitlement. Never throw —
    // the app must stay usable (in its locked/free state) without it.
    console.warn(
      "RevenueCat entitlement check skipped: RevenueCat Web Billing SDK (window.Purchases) is not loaded."
    );
  } else {
    try {
      const customerInfo = await RC.getSharedInstance().getCustomerInfo();
      lastCustomerInfo = customerInfo;
      pro = hasActiveEntitlement(customerInfo);
    } catch (e) {
      console.error("RevenueCat error checking entitlements:", e);
    }
  }

  // Server-side entitlement check by email: covers BOTH RevenueCat (hosted
  // web checkout / Play / App Store) and the app's own Stripe Checkout, so a
  // paying subscriber unlocks even if the client SDK key is wrong or missing.
  try {
    const storedEmail = getStoredUserEmail();
    if (isValidEmail(storedEmail) && typeof fetch === "function") {
      const resp = await fetch("/api/check-subscription", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: storedEmail }),
      });
      if (resp.ok) {
        const data = await resp.json().catch(() => null);
        if (data?.active) {
          pro = true;
          entitlementNote = "";
        } else if (data) {
          entitlementNote = data.billingIssue
            ? "Your subscription payment failed. Tap Manage Subscription to update your card."
            : data.status && data.status !== "active" && data.status !== "trialing"
              ? `No active subscription found for ${storedEmail} (billing status: ${data.status}).`
              : `No active subscription found for ${storedEmail}. Use the email you subscribed with.`;
        }
      } else {
        entitlementNote = "Could not verify your subscription right now. Please try again.";
      }
    } else if (!isValidEmail(storedEmail)) {
      entitlementNote = "Enter the email you subscribed with, then tap Restore Purchases.";
    }
  } catch (e) {
    console.warn("Subscription check skipped:", e);
  }

  // Google Play Billing (Android TWA): an active Play subscription also
  // grants Pro. Never accidentally unlock — stay false when unknown.
  try {
    if (await getActivePlayPurchase()) pro = true;
  } catch (e) {
    console.warn("Play entitlement check skipped:", e);
  }

  isPro = pro;
}

// ── Stripe checkout / billing portal ───────────────────────────────────────
//
// These call the server-side endpoints under /api (Stripe secret key stays
// server-side only) and return the Stripe-hosted redirect URL. See README
// for required env vars and local testing instructions.

async function requestStripeUrl(endpoint, email, fetchImpl = (typeof fetch !== "undefined" ? fetch : null)) {
  if (typeof fetchImpl !== "function") {
    throw new Error("Network requests are not available in this environment.");
  }

  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    });
  } catch (error) {
    throw new Error("Unable to reach the server. Please check your connection and try again.");
  }

  let data = {};
  try {
    data = await response.json();
  } catch (error) {
    data = {};
  }

  if (!response.ok) {
    throw new Error(data?.error || "The server returned an unexpected error. Please try again.");
  }
  if (!data?.url) {
    throw new Error("The server did not return a redirect URL. Please try again.");
  }
  return data.url;
}

async function requestStripeCheckoutUrl(email, fetchImpl) {
  return requestStripeUrl("/api/create-checkout-session", email, fetchImpl);
}

async function requestStripeBillingPortalUrl(email, fetchImpl) {
  return requestStripeUrl("/api/create-portal-session", email, fetchImpl);
}

const paywallModal = document.getElementById("paywallModal");
const paywallCloseBtn = document.getElementById("paywallCloseBtn");
const paywallSubscribeBtn = document.getElementById("paywallSubscribeBtn");
const paywallWebBtn = document.getElementById("paywallWebBtn");
const paywallManageBtn = document.getElementById("paywallManageBtn");
const paywallEmailInput = document.getElementById("paywallEmailInput");
const paywallRestoreBtn = document.getElementById("paywallRestoreBtn");
const paywallStatus = document.getElementById("paywallStatus");
const installSection = document.getElementById("installSection");
const installPromptText = document.getElementById("installPromptText");
const installAppBtn = document.getElementById("installAppBtn");
const installDismissBtn = document.getElementById("installDismissBtn");
const installHelpBtn = document.getElementById("installHelpBtn");
const installHelpPanel = document.getElementById("installHelpPanel");
const installFallbackText = document.getElementById("installFallbackText");
const installStatus = document.getElementById("installStatus");

const INSTALL_BANNER_DISMISSED_KEY = "install_banner_dismissed";
let deferredInstallPromptEvent = null;
let isInstallHelpExpanded = false;
let isInstallBannerDismissed = false;

function getPersistedInstallBannerDismissed(store = (typeof localStorage !== "undefined" ? localStorage : null)) {
  if (!store || typeof store.getItem !== "function") return false;
  try {
    return store.getItem(INSTALL_BANNER_DISMISSED_KEY) === "1";
  } catch (error) {
    console.warn("Unable to read install banner dismissal:", error);
    return false;
  }
}

function persistInstallBannerDismissed(value, store = (typeof localStorage !== "undefined" ? localStorage : null)) {
  if (!store || typeof store.setItem !== "function") return;
  try {
    store.setItem(INSTALL_BANNER_DISMISSED_KEY, value ? "1" : "0");
  } catch (error) {
    console.warn("Unable to persist install banner dismissal:", error);
  }
}

function getInstallContext(env = {}) {
  const win = Object.prototype.hasOwnProperty.call(env, "window")
    ? env.window
    : (typeof window !== "undefined" ? window : null);
  const nav = Object.prototype.hasOwnProperty.call(env, "navigator")
    ? env.navigator
    : (typeof navigator !== "undefined" ? navigator : null);
  const userAgent = String(env.userAgent ?? nav?.userAgent ?? "");
  const maxTouchPoints = Number(env.maxTouchPoints ?? nav?.maxTouchPoints ?? 0);
  const isIOS =
    /iphone|ipad|ipod/.test(userAgent.toLowerCase()) ||
    (userAgent.includes("Macintosh") && maxTouchPoints > 1);
  const isNativeContainer =
    /;\s*wv\)/.test(userAgent) ||
    (typeof window !== "undefined" && !!window.Capacitor);
  const isStandalone =
    !!nav?.standalone ||
    !!(win && typeof win.matchMedia === "function" && win.matchMedia("(display-mode: standalone)").matches) ||
    isNativeContainer;

  return { isIOS, isStandalone };
}

function getInstallUiState({ hasDeferredPrompt = false, isIOS = false, isStandalone = false, isDismissed = false } = {}) {
  if (isStandalone || isDismissed) {
    return {
      showSection: false,
      showInstallButton: false,
      showDismissButton: false,
      showHelpButton: false,
      primaryMessage: "",
      helpButtonLabel: "How",
      fallbackMessage: "",
      autoExpandHelp: false,
    };
  }

  return {
    showSection: true,
    showInstallButton: true,
    showDismissButton: true,
    showHelpButton: true,
    primaryMessage: "Install this app for faster access: use your browser menu and tap ‘Add to Home Screen’.",
    helpButtonLabel: "How",
    fallbackMessage: hasDeferredPrompt
      ? ""
      : "Don’t see Install? Open the browser menu and choose ‘Add to Home Screen’. On iPhone, use Safari → Share → Add to Home Screen.",
    autoExpandHelp: isIOS && !hasDeferredPrompt,
  };
}

function getInstallHelpContent({ isIOS = false } = {}) {
  return {
    sections: [
      {
        title: "Install on Android",
        steps: [
          "Open this app in Chrome (or Edge).",
          "Tap the browser menu (⋮).",
          "Tap Install app or Add to Home screen.",
          "Confirm Install.",
        ],
      },
      {
        title: "Install on iPhone",
        steps: [
          "Open this app in Safari.",
          "Tap the Share button.",
          "Scroll and tap Add to Home Screen.",
          "Tap Add.",
        ],
      },
    ],
    defaultSectionIndex: isIOS ? 1 : 0,
  };
}

function setInstallStatus(message = "") {
  if (installStatus) {
    installStatus.textContent = message;
  }
}

function renderInstallHelpPanel(content) {
  if (!installHelpPanel || !content) return;
  const sections = (content.sections || [])
    .map((section) => {
      const stepsHtml = (section.steps || [])
        .map((step) => `<li>${escHtml(step)}</li>`)
        .join("");
      return `
        <h3 class="install-help-title">${escHtml(section.title || "Install this app")}</h3>
        <ol class="install-help-list">${stepsHtml}</ol>
      `;
    })
    .join("");
  installHelpPanel.innerHTML = sections;
}

function refreshInstallUi() {
  if (!installSection) return;

  const context = getInstallContext();
  const uiState = getInstallUiState({
    hasDeferredPrompt: !!deferredInstallPromptEvent,
    isIOS: context.isIOS,
    isStandalone: context.isStandalone,
    isDismissed: isInstallBannerDismissed,
  });

  installSection.hidden = !uiState.showSection;
  if (installPromptText) {
    installPromptText.textContent = uiState.primaryMessage;
  }
  if (installAppBtn) {
    installAppBtn.hidden = !uiState.showInstallButton;
    installAppBtn.textContent = "Install";
  }
  if (installDismissBtn) {
    installDismissBtn.hidden = !uiState.showDismissButton;
    installDismissBtn.textContent = "Not now";
  }
  if (installHelpBtn) {
    installHelpBtn.hidden = !uiState.showHelpButton;
    installHelpBtn.textContent = uiState.helpButtonLabel;
  }
  if (installFallbackText) {
    installFallbackText.textContent = uiState.fallbackMessage;
  }

  renderInstallHelpPanel(getInstallHelpContent({ isIOS: context.isIOS }));
  const shouldShowHelp = uiState.autoExpandHelp || isInstallHelpExpanded;
  if (installHelpPanel) {
    installHelpPanel.hidden = !shouldShowHelp;
  }
}

function toggleInstallHelp(forceExpanded) {
  if (!installHelpPanel) return;
  const shouldExpand = typeof forceExpanded === "boolean"
    ? forceExpanded
    : installHelpPanel.hidden;
  isInstallHelpExpanded = shouldExpand;
  refreshInstallUi();
}

async function handleInstallButtonClick() {
  if (!deferredInstallPromptEvent) {
    toggleInstallHelp(true);
    setInstallStatus("Install prompt unavailable. Use the manual steps below.");
    return;
  }

  const promptEvent = deferredInstallPromptEvent;
  await promptEvent.prompt();
  deferredInstallPromptEvent = null;
  const userChoice = await promptEvent.userChoice;

  if (userChoice?.outcome === "accepted") {
    setInstallStatus("Install prompt accepted. The app should appear on your home screen shortly.");
  } else {
    setInstallStatus("Install prompt dismissed. You can still install later from the help steps.");
  }

  refreshInstallUi();
}

function dismissInstallBanner() {
  isInstallBannerDismissed = true;
  isInstallHelpExpanded = false;
  setInstallStatus("");
  persistInstallBannerDismissed(true);
  refreshInstallUi();
}

function registerServiceWorker() {
  if (typeof window === "undefined" || typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
    return Promise.resolve(null);
  }

  const register = () =>
    navigator.serviceWorker.register("./sw.js").catch((error) => {
      console.error("Service worker registration failed:", error);
    });

  if (typeof document !== "undefined" && document.readyState === "complete") {
    return register();
  }

  if (typeof window.addEventListener === "function") {
    return new Promise((resolve) => {
      window.addEventListener("load", () => {
        resolve(register());
      }, { once: true });
    });
  }

  return register();
}

// User-facing message shown whenever a billing action is gated off because
// the RevenueCat Web Billing SDK never loaded.
const PURCHASES_UNAVAILABLE_MESSAGE =
  "Subscription service is unavailable right now. Please refresh the page and try again.";

// The website handles subscriptions for iOS App Store users: Apple requires
// its own in-app purchase system for digital subscriptions, which this
// native wrapper can't offer, so the paywall links out to the web instead.
const WEB_APP_URL = "https://railroad-crossings-app.vercel.app";

function isIOSNativeApp() {
  return (
    typeof window !== "undefined" &&
    !!window.Capacitor &&
    getInstallContext().isIOS
  );
}

// Disable/annotate the purchase-dependent paywall actions (Subscribe,
// Restore) when the SDK capability isn't available, so the buttons never
// trigger an unsafe SDK call. The Manage Subscription button stays enabled
// since it only talks to our own server (see requestStripeBillingPortalUrl)
// and already fails gracefully on its own.
function refreshBillingCapabilityUi() {
  if (!isPurchasesSdkAvailable && !playBillingService) {
    if (paywallRestoreBtn) paywallRestoreBtn.disabled = true;
  }
}

function openPaywall() {
  paywallModal.style.display = "flex";
  // Google Play handles the account, so the email field is web/Stripe only.
  const isPlayBilling = !!playBillingService;
  if (paywallEmailInput) paywallEmailInput.hidden = isPlayBilling;
  const emailLabel = document.querySelector('label[for="paywallEmailInput"]');
  if (emailLabel) emailLabel.hidden = isPlayBilling;
  paywallStatus.textContent =
    isPlayBilling || isPurchasesSdkAvailable ? "" : PURCHASES_UNAVAILABLE_MESSAGE;
  if (isPlayBilling) {
    paywallStatus.textContent =
      "Google Play will handle your subscription and the 14-day free trial.";
  } else if (/android/i.test(navigator.userAgent || "")) {
    // Only the Play-installed app can use Play Billing. A TWA launched from the
    // Play Store reports an android-app: referrer; a browser tab cannot.
    const inPlayApp = /^android-app:\/\//.test(document.referrer || "");
    paywallStatus.textContent = inPlayApp
      ? `Google Play Billing is not available in this app — ${playBillingError || "unknown reason"}.`
      : "Play Billing only works inside the Play Store app — open the app from your Play Store install to subscribe.";
  }
  if (paywallEmailInput && !paywallEmailInput.value) {
    paywallEmailInput.value = getStoredUserEmail();
  }
  if (!isPlayBilling && !paywallStatus.textContent && !getIsPro() && entitlementNote) {
    paywallStatus.textContent = entitlementNote;
  }

  // iOS App Store build: in-app purchases aren't available, so the in-app
  // purchase buttons are swapped for a link out to the website.
  const iosNative = isIOSNativeApp();
  if (paywallWebBtn) paywallWebBtn.hidden = !iosNative;
  if (paywallSubscribeBtn) paywallSubscribeBtn.hidden = iosNative;
  if (paywallManageBtn) paywallManageBtn.hidden = iosNative;
  if (paywallRestoreBtn) paywallRestoreBtn.hidden = iosNative;
  if (iosNative) {
    paywallStatus.textContent =
      "Enter your email, then tap Subscribe on the Web — it opens our website in Safari. Once you've subscribed there, your Pro access unlocks here automatically with the same email.";
  }

  refreshBillingCapabilityUi();
}

function closePaywall() {
  paywallModal.style.display = "none";
}

paywallCloseBtn.addEventListener("click", closePaywall);

// Shared devices (and testing): drop this device back to the free state so a
// different email can be used. An active Play purchase still unlocks the app.
// The footer (and this button) is parsed after app.js, so wait for the DOM.
document.addEventListener("DOMContentLoaded", () => {
  const switchAccountBtn = document.getElementById("switchAccountBtn");
  if (!switchAccountBtn) return;
  switchAccountBtn.addEventListener("click", () => {
    localStorage.removeItem(USER_EMAIL_STORAGE_KEY);
    localStorage.removeItem("rc_user_id");
    window.location.reload();
  });
});

paywallModal.addEventListener("click", (e) => {
  if (e.target === paywallModal) closePaywall();
});

paywallSubscribeBtn.addEventListener("click", async () => {
  // Google Play Billing (Android TWA): purchase through the Play Store.
  if (playBillingService) {
    paywallSubscribeBtn.disabled = true;
    paywallStatus.textContent = "Opening Google Play…";
    try {
      await purchasePlaySubscription();
      await checkEntitlements();
      paywallStatus.textContent = "Subscription active — thank you!";
      renderActiveResults();
    } catch (e) {
      paywallStatus.textContent =
        e?.message || "Purchase could not be completed. Please try again.";
    } finally {
      paywallSubscribeBtn.disabled = false;
    }
    return;
  }

  const email = (paywallEmailInput?.value || getStoredUserEmail() || "").trim();
  if (!isValidEmail(email)) {
    paywallStatus.textContent = "Please enter a valid email address to subscribe.";
    return;
  }
  persistUserEmail(email);
  const uid = encodeURIComponent(email.toLowerCase());
  window.location.href = `https://pay.rev.cat/ovpvigulhionjfpq/${uid}`;
});

if (paywallWebBtn) {
  paywallWebBtn.addEventListener("click", () => {
    const email = (paywallEmailInput?.value || getStoredUserEmail() || "").trim();
    if (!isValidEmail(email)) {
      paywallStatus.textContent = "Please enter a valid email address first — your Pro access will be tied to it.";
      return;
    }
    persistUserEmail(email);
    // Link the RevenueCat identity to this email before leaving so the
    // subscription made on the website is visible when the user returns.
    try {
      if (isRevenueCatConfigured && isChangeUserCapable) {
        RC.getSharedInstance().changeUser(email.trim().toLowerCase());
      }
    } catch (e) {
      console.warn("RevenueCat changeUser failed:", e);
    }
    // Opens Safari (not the in-app webview) so the purchase happens on the
    // website, outside the app.
    window.open(WEB_APP_URL, "_blank", "noopener");
    paywallStatus.textContent =
      "Our website is open in Safari. Subscribe there, then come back — Pro unlocks here automatically.";
  });
}

// Re-check entitlements when the app returns to the foreground (e.g. after
// subscribing on the website in Safari), so Pro unlocks without a restart.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  checkEntitlements().then(() => {
    refreshBillingCapabilityUi();
    if (typeof renderActiveResults === "function") {
      renderActiveResults();
    }
  });
});

if (paywallManageBtn) {
  paywallManageBtn.addEventListener("click", async () => {
    // Google Play Billing (Android TWA): manage through the Play Store.
    if (playBillingService) {
      window.open(
        `https://play.google.com/store/account/subscriptions?sku=${PLAY_PRODUCT_ID}&package=${PLAY_PACKAGE_NAME}`,
        "_blank"
      );
      return;
    }

    const email = (paywallEmailInput?.value || getStoredUserEmail() || "").trim();
    if (!isValidEmail(email)) {
      paywallStatus.textContent = "Please enter the email you subscribed with to manage your subscription.";
      return;
    }

    persistUserEmail(email);
    paywallStatus.textContent = "Opening billing portal…";
    paywallManageBtn.disabled = true;
    try {
      // Web subscriptions are billed through RevenueCat (Paddle). Ask RevenueCat
      // for the customer's management portal URL first; fall back to the Stripe
      // portal for any subscription that lives there.
      let managementUrl = null;
      if (isPurchasesSdkAvailable && RC) {
        try {
          const info = await RC.getSharedInstance().getCustomerInfo();
          lastCustomerInfo = info;
          managementUrl = getManagementUrl(info) || getManagementUrl(lastCustomerInfo);
        } catch (rcError) {
          console.warn("RevenueCat management URL lookup failed:", rcError);
        }
      }
      if (managementUrl) {
        window.location.href = managementUrl;
        return;
      }
      const portalUrl = await requestStripeBillingPortalUrl(email);
      window.location.href = portalUrl;
    } catch (e) {
      // requestStripeUrl() already turns network/parse/server failures into
      // a friendly Error (e.g. "Billing portal is not configured..."), so
      // this never surfaces a raw stack trace to the user.
      console.error("Billing portal error:", e);
      paywallStatus.textContent = e.message || "Unable to open the billing portal. Please try again.";
      paywallManageBtn.disabled = false;
    }
  });
}

// Restore by email: re-attaches this device to the subscription bought with an
// address (the RevenueCat identity is the email), then reloads so the normal
// startup path picks the entitlement back up.
const paywallEmailRestoreBtn = document.getElementById("paywallEmailRestoreBtn");
if (paywallEmailRestoreBtn) {
  paywallEmailRestoreBtn.addEventListener("click", () => {
    const email = (paywallEmailInput?.value || getStoredUserEmail() || "").trim();
    if (!isValidEmail(email)) {
      if (paywallEmailInput) {
        paywallEmailInput.hidden = false;
        paywallEmailInput.focus();
      }
      const emailLabel = document.querySelector('label[for="paywallEmailInput"]');
      if (emailLabel) emailLabel.hidden = false;
      paywallStatus.textContent =
        "Enter the email you subscribed with, then tap Restore with your email again.";
      return;
    }
    persistUserEmail(email);
    window.location.reload();
  });
}

paywallRestoreBtn.addEventListener("click", async () => {
  paywallStatus.textContent = "Restoring…";
  paywallRestoreBtn.disabled = true;
  try {
    // An address typed into the field re-attaches this device to that subscription.
    const typedEmail = (paywallEmailInput?.value || "").trim();
    if (isValidEmail(typedEmail)) {
      persistUserEmail(typedEmail);
      window.location.reload();
      return;
    }

    // Google Play Billing (Android TWA): restore from the Play Store.
    if (playBillingService) {
      const playPurchase = await getActivePlayPurchase();
      if (playPurchase) {
        isPro = true;
        closePaywall();
        renderActiveResults();
      } else {
        paywallStatus.textContent = "No active subscription found.";
      }
      return;
    }

    if (!isPurchasesSdkAvailable) {
      console.error(
        "RevenueCat restore blocked: Web Billing SDK (window.Purchases) is not loaded."
      );
      paywallStatus.textContent = PURCHASES_UNAVAILABLE_MESSAGE;
      return;
    }

    const customerInfo = await RC.getSharedInstance().restorePurchases();
    isPro = hasActiveEntitlement(customerInfo);
    if (isPro) {
      closePaywall();
      renderActiveResults();
    } else {
      paywallStatus.textContent = "No active subscription found.";
    }
  } catch (e) {
    console.error("Restore error:", e);
    // Play Billing can't be reached here, so fall back to the email identity.
    if (paywallEmailInput) {
      paywallEmailInput.hidden = false;
      const emailLabel = document.querySelector('label[for="paywallEmailInput"]');
      if (emailLabel) emailLabel.hidden = false;
    }
    paywallStatus.textContent =
      "Couldn't reach Google Play here. Enter the email you subscribed with, then tap Restore Purchases again.";
  } finally {
    paywallRestoreBtn.disabled = false;
  }
});

const dotSearch = document.getElementById("dotSearch");
const dotSearchBtn = document.getElementById("dotSearchBtn");
const subdivisionSearch = document.getElementById("subdivisionSearch");
const subdivisionResults = document.getElementById("subdivisionResults");
const loadAllSubdivisionsBtn = document.getElementById("loadAllSubdivisionsBtn");
const subdivisionSelect = document.getElementById("subdivisionSelect");
const lookupResults = document.getElementById("lookupResults");
const lookupDescription = document.getElementById("lookupDescription");
const railroadStatus = document.getElementById("railroadStatus");
const classITabs = document.getElementById("classITabs");
const otherRailroadsSelect = document.getElementById("otherRailroadsSelect");
const clearRailroadFilterBtn = document.getElementById("clearRailroadFilterBtn");

const crossingsTableHead = document.getElementById("crossingsTableHead");
const crossingsTableBody = document.getElementById("crossingsTableBody");

const CLASS_I_RAILROADS = [
  { key: "bnsf", label: "BNSF", aliases: ["BNSF", "BNSF RAILWAY", "BNSF RAILWAY COMPANY"] },
  { key: "cn", label: "CN", aliases: ["CN", "CANADIAN NATIONAL", "CANADIAN NATIONAL RAILWAY"] },
  { key: "cpkc", label: "CPKC", aliases: ["CPKC", "CANADIAN PACIFIC KANSAS CITY", "KANSAS CITY SOUTHERN", "KCS"] },
  { key: "csx", label: "CSX", aliases: ["CSX", "CSX TRANSPORTATION", "CSXT"] },
  { key: "ns", label: "NS", aliases: ["NS", "NORFOLK SOUTHERN", "NORFOLK SOUTHERN RAILWAY"] },
  { key: "up", label: "Union Pacific", aliases: ["UP", "UNION PACIFIC", "UNION PACIFIC RAILROAD"] }
];

const CLASS_I_ALIAS_TO_KEY = new Map();
CLASS_I_RAILROADS.forEach((item) => {
  item.aliases.forEach((alias) => {
    CLASS_I_ALIAS_TO_KEY.set(alias, item.key);
  });
});

const CLASS_I_TABLES = new Set(["bnsf", "cn", "cpkc", "csx", "ns", "up"]);

const JUNK_SUBDIVISIONS = new Set([".", "'", "*", "n/a", "#n/a", "na", "-", "--", "none", "unknown"]);

let selectedLookup = null;
let lookupCrossingsCache = [];
let railroadRowsCache = [];
let availableSubdivisionNames = [];
let activeMode = "lookup";
let activeRailroadFilter = { type: "all", key: "all", label: "All Railroads" };
let latestSubdivisionSearchToken = 0;
const subdivisionPrefixCache = new Map();
let hasLoadedAllClassISubdivisions = false;

subdivisionSelect.addEventListener("change", async () => {
  const subdivision = subdivisionSelect.value;
  if (!subdivision) {
    clearLookupUI();
    return;
  }
  activeMode = "lookup";
  selectedLookup = { subdivision };
  lookupResults.innerHTML = `<div style="opacity:0.8;">Loading crossings for <strong>${escHtml(subdivision)}</strong>…</div>`;
  await loadLookupCrossingsForSubdivision();
});

function normalizeRailroadName(value) {
  const normalized = String(value || "")
    .toUpperCase()
    .replace(/&/g, " AND ")
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");

  return normalized;
}

function getRailroadFilterMetadata(row) {
  const candidates = [row.railroad_abreviation, row.railroad];
  for (const candidate of candidates) {
    const normalized = normalizeRailroadName(candidate);
    if (!normalized) continue;
    const classIKey = CLASS_I_ALIAS_TO_KEY.get(normalized);
    if (classIKey) {
      const classI = CLASS_I_RAILROADS.find((item) => item.key === classIKey);
      return {
        normalized,
        classIKey,
        filterType: "classI",
        displayName: classI ? classI.label : candidate
      };
    }
  }

  const displayName = String(row.railroad || row.railroad_abreviation || "Unknown Railroad").trim() || "Unknown Railroad";
  return {
    normalized: normalizeRailroadName(displayName),
    classIKey: null,
    filterType: "other",
    displayName
  };
}

function sortRowsByMilepost(rows) {
  return [...rows].sort((a, b) => {
    const mpA = parseFloat(a.mile_post_num ?? a.mile_post ?? a["mile-post"]);
    const mpB = parseFloat(b.mile_post_num ?? b.mile_post ?? b["mile-post"]);
    return (isNaN(mpA) ? Number.POSITIVE_INFINITY : mpA) -
           (isNaN(mpB) ? Number.POSITIVE_INFINITY : mpB);
  });
}

function clearLookupUI() {
  selectedLookup = null;
  lookupCrossingsCache = [];
  lookupResults.innerHTML = "";
  if (activeMode === "lookup") {
    crossingsTableBody.innerHTML = "";
    crossingsTableHead.innerHTML = "";
  }
}

function setRailroadStatus(message, isError = false) {
  railroadStatus.textContent = message || "";
  railroadStatus.classList.toggle("error-text", isError);
}

function isClassISubdivisionSearchEnabled(filter = activeRailroadFilter) {
  return filter?.type === "classI" && CLASS_I_TABLES.has(filter.key);
}

function filterSubdivisionNames(names, query) {
  const trimmedQuery = String(query || "").trim().toLowerCase();
  if (!trimmedQuery) return [...(names || [])];

  return (names || []).filter((name) =>
    String(name || "").toLowerCase().startsWith(trimmedQuery)
  );
}

function shouldDeferClassISubdivisionLoad(filter = activeRailroadFilter, forceFullLoad = false) {
  return isClassISubdivisionSearchEnabled(filter) && !forceFullLoad;
}

function renderSubdivisionOptions(names, selectedValue = "") {
  subdivisionSelect.innerHTML = '<option value="">Select a subdivision…</option>';

  (names || []).forEach((name) => {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    subdivisionSelect.appendChild(opt);
  });

  subdivisionSelect.disabled = (names || []).length === 0;
  if (selectedValue && (names || []).includes(selectedValue)) {
    subdivisionSelect.value = selectedValue;
  }
}

function syncSubdivisionSearchMode(filter = activeRailroadFilter) {
  const enableSearch = isClassISubdivisionSearchEnabled(filter);
  const showLoadAllButton = enableSearch && !hasLoadedAllClassISubdivisions;
  // Toggle searchable filtering only for the six Class I railroads; all other
  // railroads keep the original dropdown-only subdivision behavior.
  subdivisionSearch.hidden = !enableSearch;
  subdivisionSearch.disabled = !enableSearch;
  loadAllSubdivisionsBtn.hidden = !showLoadAllButton;
  loadAllSubdivisionsBtn.disabled = !showLoadAllButton;
  // For Class I, use the autocomplete results div instead of the select.
  subdivisionSelect.hidden = enableSearch;
  subdivisionResults.hidden = true;
  if (!enableSearch) {
    subdivisionSearch.value = "";
    subdivisionSearch.setAttribute("aria-expanded", "false");
    subdivisionResults.innerHTML = "";
  }
}

function applySubdivisionSearchFilter() {
  const previousSelection = subdivisionSelect.value;
  const filteredNames = isClassISubdivisionSearchEnabled()
    ? filterSubdivisionNames(availableSubdivisionNames, subdivisionSearch.value)
    : [...availableSubdivisionNames];

  if (isClassISubdivisionSearchEnabled()) {
    renderSubdivisionAutocomplete(filteredNames);
  } else {
    renderSubdivisionOptions(filteredNames, previousSelection);
    if (previousSelection && subdivisionSelect.value !== previousSelection) {
      clearLookupUI();
    }
  }

}

function renderSubdivisionAutocomplete(names) {
  subdivisionResults.innerHTML = "";
  if (!names || names.length === 0) {
    if (subdivisionSearch.value.trim()) {
      const msg = document.createElement("p");
      msg.className = "subdivision-results-label";
      msg.textContent = "No subdivisions found for that prefix.";
      subdivisionResults.appendChild(msg);
      subdivisionResults.hidden = false;
      subdivisionSearch.setAttribute("aria-expanded", "true");
    } else {
      subdivisionResults.hidden = true;
      subdivisionSearch.setAttribute("aria-expanded", "false");
    }
    return;
  }
  const fragment = document.createDocumentFragment();
  names.forEach((name) => {
    const item = document.createElement("div");
    item.setAttribute("role", "listitem");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "subdivision-result-btn";
    const span = document.createElement("span");
    span.textContent = name;
    const arrow = document.createElement("span");
    arrow.className = "subdivision-result-arrow";
    arrow.setAttribute("aria-hidden", "true");
    arrow.textContent = "›";
    btn.appendChild(span);
    btn.appendChild(arrow);
    btn.addEventListener("click", () => {
      subdivisionSearch.value = name;
      subdivisionSearch.setAttribute("aria-expanded", "false");
      subdivisionResults.hidden = true;
      subdivisionResults.innerHTML = "";
      selectSubdivision(name);
    });
    item.appendChild(btn);
    fragment.appendChild(item);
  });
  subdivisionResults.appendChild(fragment);
  subdivisionResults.hidden = false;
  subdivisionSearch.setAttribute("aria-expanded", "true");
}

async function selectSubdivision(subdivision) {
  activeMode = "lookup";
  selectedLookup = { subdivision };
  lookupResults.innerHTML = `<div style="opacity:0.8;">Loading crossings for <strong>${escHtml(subdivision)}</strong>…</div>`;
  await loadLookupCrossingsForSubdivision();
}

function renderRailroadTabs() {
  classITabs.innerHTML = "";

  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = "railroad-filter-btn";
  if (activeRailroadFilter.key === "all") allBtn.classList.add("is-active");
  allBtn.textContent = "All Railroads";
  allBtn.onclick = () => setRailroadFilter({ type: "all", key: "all", label: "All Railroads" });
  classITabs.appendChild(allBtn);

  CLASS_I_RAILROADS.forEach((railroad) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "railroad-filter-btn";
    if (activeRailroadFilter.type === "classI" && activeRailroadFilter.key === railroad.key) {
      btn.classList.add("is-active");
    }
    btn.textContent = railroad.label;
    btn.onclick = () => setRailroadFilter({ type: "classI", key: railroad.key, label: railroad.label });
    classITabs.appendChild(btn);
  });
}

async function loadAllRailroadNames() {
  otherRailroadsSelect.innerHTML = '<option value="">Loading railroads…</option>';
  otherRailroadsSelect.disabled = true;

  const { data, error } = await supabaseClient
    .schema("public")
    .from("railroads_names")
    .select("railroads")
    .order("railroads", { ascending: true });

  if (error) {
    console.error(error);
    otherRailroadsSelect.innerHTML = '<option value="">Error loading railroads</option>';
    setRailroadStatus("Error loading railroad list.", true);
    return;
  }

  const options = [];
  (data || []).forEach((row) => {
    const displayName = String(row.railroads || "").trim();
    if (!displayName) return;
    const normalized = normalizeRailroadName(displayName);
    // Skip Class I railroads — they have their own tabs
    if (CLASS_I_ALIAS_TO_KEY.has(normalized)) return;
    options.push({ value: displayName, label: displayName });
  });

  otherRailroadsSelect.innerHTML = '<option value="">Select a railroad…</option>';
  options.forEach(({ value, label }) => {
    const opt = document.createElement("option");
    opt.value = value;
    opt.textContent = label;
    if (activeRailroadFilter.type === "other" && activeRailroadFilter.key === value) {
      opt.selected = true;
    }
    otherRailroadsSelect.appendChild(opt);
  });

  otherRailroadsSelect.disabled = options.length === 0;
}

otherRailroadsSelect.addEventListener("change", async () => {
  const value = otherRailroadsSelect.value;
  if (!value) {
    await setRailroadFilter({ type: "all", key: "all", label: "All Railroads" });
    return;
  }

  const label = otherRailroadsSelect.options[otherRailroadsSelect.selectedIndex]?.textContent || "Other Railroad";
  await setRailroadFilter({ type: "other", key: value, label });
});

function filterRailroadRows(rows) {
  if (activeRailroadFilter.key === "all") return rows;

  return rows.filter((row) => {
    const metadata = getRailroadFilterMetadata(row);
    if (activeRailroadFilter.type === "classI") {
      return metadata.classIKey === activeRailroadFilter.key;
    }
    if (activeRailroadFilter.type === "other") {
      const selectedName = String(activeRailroadFilter.key || "").trim().toUpperCase();
      const rowRailroad = String(row.railroad || "").trim().toUpperCase();
      return rowRailroad === selectedName;
    }
    return true;
  });
}

function renderRailroadTable(rows) {
  renderLookupTable(rows, { isRailroadMode: true });
}

function renderActiveResults() {
  if (activeMode === "railroads") {
    const filteredRows = filterRailroadRows(railroadRowsCache);
    renderRailroadTable(filteredRows);
    const countLabel = filteredRows.length === 1 ? "crossing" : "crossings";
    setRailroadStatus(`${activeRailroadFilter.label}: ${filteredRows.length} ${countLabel}`);
    return;
  }

  renderLookupTable(lookupCrossingsCache);
}

const RAILROAD_BG_IMAGES = {
  bnsf: "images/rr-bnsf.png",
  cn: "images/rr-cn.png",
  cpkc: "images/rr-cpkc.png",
  csx: "images/rr-csx.png",
  ns: "images/rr-ns.png",
  up: "images/rr-up.png"
};

/* Shortline / regional railroads: banner images keyed by normalized name */
const SHORTLINE_BANNER_IMAGES = {
  "ALASKA RAILROAD": "images/rr-akrr.png",
  "AMTRAK": "images/rr-amtrak.png",
  "GRAND CANYON RAILWAY": "images/rr-gc.png",
  "DURANGO AND SILVERTON NARROW GAUGE RAILROAD": "images/rr-dsng.png",
  "FLORIDA EAST COAST RAILWAY": "images/rr-fec.png",
  "IOWA INTERSTATE RAILROAD": "images/rr-iais.png",
  "MONTANA RAIL LINK": "images/rr-mrl.png",
  "PADUCAH AND LOUISVILLE RAILWAY": "images/rr-pal.png",
  "LONG ISLAND RAIL ROAD": "images/rr-lirr.png",
  "GREAT SMOKY MOUNTAINS RAILROAD": "images/rr-gsm.png"
};

function updateRailroadBanner(filter) {
  const bannerImg = document.getElementById("railroadBannerImg");
  if (!bannerImg) return;
  let img = (filter && RAILROAD_BG_IMAGES[filter.key]) || RAILROAD_BG_IMAGES.up;
  if (filter && filter.type === "other") {
    img = SHORTLINE_BANNER_IMAGES[normalizeRailroadName(filter.key)] || RAILROAD_BG_IMAGES.up;
  }
  if (bannerImg.getAttribute("src") === img) return;
  const preload = new Image();
  preload.onload = () => { bannerImg.src = img; };
  preload.src = img;
}

async function setRailroadFilter(nextFilter) {
  activeMode = "railroads";
  activeRailroadFilter = nextFilter;
  updateRailroadBanner(nextFilter);
  updateActiveRailroadLabel(nextFilter);
  updateRailroadBrowserPanel(nextFilter);
  if (nextFilter.type !== "other") {
    otherRailroadsSelect.value = "";
  }
  // Update lookup description to reflect selected railroad
  const railroadName = nextFilter.type === "all" ? "" : nextFilter.label;
  lookupDescription.textContent = railroadName
    ? `Search all ${railroadName} crossings by DOT number or subdivision.`
    : "Search all crossings by DOT number or subdivision.";
  // Always reset subdivision context when the railroad filter changes so stale
  // options are never visible while the new list is loading.
  availableSubdivisionNames = [];
  hasLoadedAllClassISubdivisions = false;
  subdivisionPrefixCache.clear();
  latestSubdivisionSearchToken += 1;
  syncSubdivisionSearchMode(nextFilter);
  subdivisionSelect.value = "";
  subdivisionSelect.innerHTML = '<option value="">Loading subdivisions…</option>';
  subdivisionSelect.disabled = true;
  lookupResults.innerHTML = "";
  selectedLookup = null;
  lookupCrossingsCache = [];

  await loadSubdivisionDropdown();
  renderRailroadTabs();
  renderActiveResults();
}

clearRailroadFilterBtn.addEventListener("click", async () => {
  await setRailroadFilter({ type: "all", key: "all", label: "All Railroads" });
});

async function loadRailroads() {
  setRailroadStatus("Loading railroads…");

  const { data, error } = await supabaseClient
    .schema("public")
    .from("railroads")
    .select("dot_number, railroad, railroad_abreviation, subdivision, road_name, city, state, mile_post_num, type, latitude, longitude")
    .order("railroad", { ascending: true });

  if (error) {
    console.error(error);
    setRailroadStatus(error.message, true);
    return;
  }

  railroadRowsCache = data || [];
  renderRailroadTabs();
  renderActiveResults();
}

async function loadSubdivisionDropdown({ forceFullLoad = false } = {}) {
  availableSubdivisionNames = [];
  syncSubdivisionSearchMode(activeRailroadFilter);
  subdivisionSelect.innerHTML = '<option value="">Loading subdivisions…</option>';
  subdivisionSelect.disabled = true;

  // Snapshot the filter so we can detect if the user changed railroad while
  // the async fetch was in flight and discard stale results.
  const snapshotFilter = activeRailroadFilter;

  const isClassITable =
    snapshotFilter.type === "classI" &&
    CLASS_I_TABLES.has(snapshotFilter.key);

  if (shouldDeferClassISubdivisionLoad(snapshotFilter, forceFullLoad)) {
    subdivisionSelect.innerHTML = '<option value="">Type a prefix to search subdivisions…</option>';
    subdivisionSelect.disabled = true;
    return;
  }

  const buildQuery = () => {
    const tableName = isClassITable ? snapshotFilter.key : "railroads";
    let query = supabaseClient
      .schema("public")
      .from(tableName)
      .select("subdivision")
      .not("subdivision", "is", null);

    if (!isClassITable && snapshotFilter.type === "classI") {
      const railroad = CLASS_I_RAILROADS.find((r) => r.key === snapshotFilter.key);
      if (railroad && railroad.aliases.length > 0) {
        query = query.in("railroad_abreviation", railroad.aliases);
      }
    } else if (snapshotFilter.type === "other") {
      query = query.ilike("railroad", snapshotFilter.key);
    }

    return query;
  };
  const { data, error } = await fetchAllSubdivisionRows(buildQuery);

  // If the user switched railroads while this fetch was in flight, discard results.
  if (activeRailroadFilter !== snapshotFilter) {
    return;
  }

  if (error) {
    console.error(error);
    subdivisionSelect.innerHTML = '<option value="">Error loading subdivisions</option>';
    return;
  }

  const names = collectSubdivisionNames(data);
  availableSubdivisionNames = names;
  if (forceFullLoad && isClassITable) {
    hasLoadedAllClassISubdivisions = true;
  }
  syncSubdivisionSearchMode(activeRailroadFilter);
  applySubdivisionSearchFilter();
}

if (typeof module !== "undefined") {
  module.exports = {
    collectSubdivisionNames,
    fetchAllSubdivisionRows,
    filterSubdivisionNames,
    isClassISubdivisionSearchEnabled,
    getInstallContext,
    getInstallUiState,
    getInstallHelpContent,
    getPersistedInstallBannerDismissed,
    persistInstallBannerDismissed,
    shouldDeferClassISubdivisionLoad,
    SUBDIVISION_PAGE_SIZE,
    getMapTableConfig,
    getMapFilterColor,
    getLeafletGlobal,
    getTrackGeometry,
    googleMapsDirectionsUrl,
    formatMapMarkerInfoText,
    shouldAutoShowMarkerInfo,
    getFilteredRowsForMap,
    hasActiveEntitlement,
    getIsPro,
    PAYWALL_DISABLED,
    checkEntitlements,
    initRevenueCat,
    isPurchasesSdkAvailable,
    RC_ENTITLEMENT,
    RC_PRODUCT_ID,
    isValidEmail,
    getStoredUserEmail,
    persistUserEmail,
    requestStripeCheckoutUrl,
    requestStripeBillingPortalUrl,
    refreshBillingCapabilityUi,
  };
  // isRevenueCatConfigured is mutated after initRevenueCat() runs (once
  // RC.configure() completes), so expose it as a live getter rather than a
  // plain property snapshot taken at module.exports assignment time.
  Object.defineProperty(module.exports, "isRevenueCatConfigured", {
    get: () => isRevenueCatConfigured,
    enumerable: true,
  });
}

subdivisionSearch.addEventListener("input", async () => {
  if (!isClassISubdivisionSearchEnabled()) {
    applySubdivisionSearchFilter();
    return;
  }
  if (hasLoadedAllClassISubdivisions) {
    applySubdivisionSearchFilter();
    return;
  }

  const prefix = subdivisionSearch.value.trim();
  const searchToken = ++latestSubdivisionSearchToken;

  if (!prefix) {
    availableSubdivisionNames = [];
    subdivisionResults.hidden = true;
    subdivisionResults.innerHTML = "";
    clearLookupUI();
    return;
  }

  const cacheKey = `${activeRailroadFilter.key}:${prefix.toLowerCase()}`;
  if (subdivisionPrefixCache.has(cacheKey)) {
    availableSubdivisionNames = subdivisionPrefixCache.get(cacheKey) || [];
    applySubdivisionSearchFilter();
    return;
  }

  subdivisionResults.innerHTML = "<p class=\"subdivision-results-label\">Searching…</p>";
  subdivisionResults.hidden = false;

  const snapshotFilter = activeRailroadFilter;
  const buildQuery = () => {
    const tableName = CLASS_I_TABLES.has(snapshotFilter.key) ? snapshotFilter.key : "railroads";
    let query = supabaseClient
      .schema("public")
      .from(tableName)
      .select("subdivision")
      .not("subdivision", "is", null)
      .ilike("subdivision", `${prefix}%`);

    if (tableName === "railroads") {
      const railroad = CLASS_I_RAILROADS.find((r) => r.key === snapshotFilter.key);
      if (railroad && railroad.aliases.length > 0) {
        query = query.in("railroad_abreviation", railroad.aliases);
      }
    }

    return query;
  };

  const { data, error } = await fetchAllSubdivisionRows(buildQuery);

  if (searchToken !== latestSubdivisionSearchToken || activeRailroadFilter !== snapshotFilter) {
    return;
  }

  if (error) {
    console.error(error);
    subdivisionResults.innerHTML = "<p class=\"subdivision-results-label\">Error loading subdivisions.</p>";
    return;
  }

  const names = collectSubdivisionNames(data);
  subdivisionPrefixCache.set(cacheKey, names);
  availableSubdivisionNames = names;
  applySubdivisionSearchFilter();
});

loadAllSubdivisionsBtn.addEventListener("click", async () => {
  loadAllSubdivisionsBtn.disabled = true;
  subdivisionSelect.innerHTML = '<option value="">Loading subdivisions…</option>';
  subdivisionSelect.disabled = true;
  try {
    await loadSubdivisionDropdown({ forceFullLoad: true });
  } finally {
    if (!loadAllSubdivisionsBtn.hidden) {
      loadAllSubdivisionsBtn.disabled = false;
    }
  }
});

async function loadLookupCrossingsForSubdivision() {
  if (!selectedLookup) return;
  activeMode = "lookup";

  // Use dedicated table for selected Class I railroad; otherwise use railroads
  const lookupTable =
    activeRailroadFilter.type === "classI" &&
    ["bnsf", "cn", "cpkc", "csx", "ns", "up"].includes(activeRailroadFilter.key)
      ? activeRailroadFilter.key
      : "railroads";

  let query = supabaseClient
    .schema("public")
    .from(lookupTable)
    .select("*")
    .eq("subdivision", selectedLookup.subdivision);

  if (activeRailroadFilter.type === "classI") {
    // Only apply abbreviation filter when querying shared railroads table
    if (lookupTable === "railroads") {
      const railroad = CLASS_I_RAILROADS.find((r) => r.key === activeRailroadFilter.key);
      if (railroad && railroad.aliases.length > 0) {
        query = query.in("railroad_abreviation", railroad.aliases);
      }
    }
  } else if (activeRailroadFilter.type === "other") {
    query = query.ilike("railroad", activeRailroadFilter.key);
  }

  const { data, error } = await query;

  if (error) {
    console.error(error);
    lookupResults.innerHTML = `<div style="color:crimson;">${escHtml(error.message)}</div>`;
    return;
  }

  lookupCrossingsCache = data || [];
  lookupResults.innerHTML = `<div style="opacity:0.8;"><strong>${escHtml(selectedLookup.subdivision)}</strong> — ${lookupCrossingsCache.length} crossing(s) found</div>`;
  renderActiveResults();
}

// Some crossings in the national inventory are not in the app table yet (most
// Class I railroad crossings). Fall back to the federal crossing data before
// reporting a DOT number as unknown.
const FRA_CROSSING_API =
  "https://services.arcgis.com/xOi1kZaI0eWDREZv/ArcGIS/rest/services/NTAD_Railroad_Grade_Crossings/FeatureServer/0/query";
const FRA_RAILROAD_NAMES = {
  UP: "Union Pacific",
  BNSF: "BNSF Railway",
  CSX: "CSX Transportation",
  NS: "Norfolk Southern",
  CN: "Canadian National",
  CPKC: "CPKC",
  KCS: "Kansas City Southern",
  FXE: "Ferromex",
  FEC: "Florida East Coast"
};

async function lookupFraCrossing(dot) {
  try {
    const params = new URLSearchParams({
      where: "CrossingID='" + String(dot).replace(/[^A-Za-z0-9]/g, "") + "'",
      outFields:
        "CrossingID,RailroadCode,RailroadSubdivision,HighwayName,CITYNAME,STATENAME,RailroadMilepostNumber,CrossingType,LATITUDE,Longitude",
      returnGeometry: "false",
      f: "json"
    });
    const res = await fetch(FRA_CROSSING_API + "?" + params.toString());
    if (!res.ok) return null;
    const json = await res.json();
    const a = json && json.features && json.features[0] ? json.features[0].attributes : null;
    if (!a) return null;
    const code = (a.RailroadCode || "").trim();
    return {
      dot_number: a.CrossingID || dot,
      railroad: FRA_RAILROAD_NAMES[code] || code,
      railroad_abreviation: code,
      subdivision: a.RailroadSubdivision || "",
      road_name: a.HighwayName || "",
      city: a.CITYNAME || "",
      state: a.STATENAME || "",
      mile_post_num: a.RailroadMilepostNumber || "",
      type: a.CrossingType || "",
      latitude: a.LATITUDE == null ? null : a.LATITUDE,
      longitude: a.Longitude == null ? null : a.Longitude,
      fra_exists: true,
      fra_live: true
    };
  } catch (e) {
    return null;
  }
}

dotSearchBtn.addEventListener("click", async () => {
  activeMode = "lookup";
  const dot = dotSearch.value.trim();
  if (!dot) return;

  // DOT numbers are unique nationally, so a DOT lookup always searches the
  // full crossings table. Scoping it to the selected railroad made crossings
  // filed under a different railroad come back empty.
  const normalizedDot = dot.replace(/\s+/g, "").toUpperCase();

  const { data, error } = await supabaseClient
    .schema("public")
    .from("railroads")
    .select("*")
    .ilike("dot_number", normalizedDot);

  if (error) {
    console.error(error);
    return;
  }

  lookupCrossingsCache = data || [];
  let liveFraMatch = false;

  // The table does not hold every crossing in the national inventory yet, so
  // check the federal record before telling the user a DOT number is unknown.
  if (!lookupCrossingsCache.length) {
    const fraRow = await lookupFraCrossing(normalizedDot);
    if (fraRow) {
      lookupCrossingsCache = [fraRow];
      liveFraMatch = true;
    }
  }

  lookupResults.innerHTML = lookupCrossingsCache.length
    ? `<div style="opacity:0.8;">DOT <strong>${escHtml(normalizedDot)}</strong> — ${lookupCrossingsCache.length} crossing(s) found${liveFraMatch ? " (live federal record)" : ""}</div>`
    : `<div style="opacity:0.8;">No crossing found for DOT <strong>${escHtml(normalizedDot)}</strong>. Check the number and try again.</div>`;
  renderActiveResults();
});

// Pressing Enter in the DOT field runs the same lookup as the button.
dotSearch.addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    dotSearchBtn.click();
  }
});

function renderLookupTable(rows, options = {}) {
  const { isRailroadMode = false } = options;
  const existingBanner = document.getElementById("subscribeBanner");
  if (existingBanner) existingBanner.remove();

  const sortedRows = sortRowsByMilepost(rows || []);

  if (isPro || PAYWALL_DISABLED) {
    crossingsTableHead.innerHTML = `
      <tr>
        <th>Map</th>
        <th>DOT#</th>
        <th>Railroad</th>
        <th>Milepost</th>
        <th>Linear Footage</th>
        <th>City</th>
        <th>State</th>
        <th>Road Name</th>
        <th>Subdivision</th>
        <th>Latitude</th>
        <th>Longitude</th>
      </tr>
    `;

    crossingsTableBody.innerHTML = "";

    sortedRows.forEach((row) => {
      const tr = document.createElement("tr");
      tr.innerHTML = `
        <td>${mapLinkHtml(row.latitude, row.longitude)}</td>
        <td>${escHtml(row.dot_number ?? row["dot-number"] ?? "")}</td>${window.RBC ? window.RBC.badgeHtml(row.dot_number) : ""}
        <td>${escHtml(row.railroad || row.railroad_abreviation || "")}</td>
        <td>${escHtml(row.mile_post_num ?? row.mile_post ?? row["mile-post"] ?? "")}</td>
        <td>${escHtml(row.planned_footage ?? "")}</td>
        <td>${escHtml(row.city || "")}</td>
        <td>${escHtml(row.state || "")}</td>
        <td>${escHtml(row.road_name || "")}</td>
        <td>${escHtml(row.subdivision || "")}</td>
        <td>${escHtml(row.latitude || "")}</td>
        <td>${escHtml(row.longitude || "")}</td>
      `;
      crossingsTableBody.appendChild(tr);
    });

    if (!sortedRows.length) {
      crossingsTableBody.innerHTML = '<tr><td colspan="11" class="empty-state-cell">No crossings found for this filter.</td></tr>';
    }
    return;
  }

  crossingsTableHead.innerHTML = `
    <tr>
      <th>DOT #</th>
      <th class="locked-col">🔒 Milepost</th>
      <th class="locked-col">🔒 City</th>
      <th class="locked-col">🔒 Road Name</th>
      <th class="locked-col">🔒 State</th>
      <th class="locked-col">🔒 Subdivision</th>
      <th class="locked-col">🔒 Map &amp; More</th>
    </tr>
  `;

  crossingsTableBody.innerHTML = "";

  sortedRows.forEach((row) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${escHtml(row.dot_number ?? row["dot-number"] ?? "")}</td>${window.RBC ? window.RBC.badgeHtml(row.dot_number) : ""}
      <td class="locked-cell">—</td>
      <td class="locked-cell">—</td>
      <td class="locked-cell">—</td>
      <td class="locked-cell">—</td>
      <td class="locked-cell">—</td>
      <td class="locked-cell">—</td>
    `;
    crossingsTableBody.appendChild(tr);
  });

  const banner = document.createElement("div");
  banner.id = "subscribeBanner";
  banner.className = "subscribe-banner";
  banner.innerHTML = `🔒 Subscribe to see full details <button class="subscribe-banner-btn" id="openPaywallBtn">Subscribe Now</button>`;
  document.getElementById("tableContainer").appendChild(banner);

  document.getElementById("openPaywallBtn").onclick = openPaywall;
}

// ---------------------------------------------------------------------------
// Railroad preference flow
// ---------------------------------------------------------------------------

const FAVORITE_RAILROAD_KEY = "favoriteRailroad";

function getSavedFavoriteRailroad() {
  try {
    const raw = localStorage.getItem(FAVORITE_RAILROAD_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (e) {
    return null;
  }
}

function saveFavoriteRailroad(filter) {
  try {
    localStorage.setItem(FAVORITE_RAILROAD_KEY, JSON.stringify(filter));
  } catch (e) {
    console.warn("Could not save favorite railroad:", e);
  }
}

function clearFavoriteRailroad() {
  try {
    localStorage.removeItem(FAVORITE_RAILROAD_KEY);
  } catch (e) {
    // ignore
  }
}

function showPicker() {
  document.getElementById("railroadPicker").style.display = "block";
  document.getElementById("appContent").style.display = "none";
}

function showApp() {
  document.getElementById("railroadPicker").style.display = "none";
  document.getElementById("appContent").style.display = "block";
}

function buildPickerButtons() {
  const container = document.getElementById("pickerButtons");
  container.innerHTML = "";

  CLASS_I_RAILROADS.forEach((railroad) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "picker-btn";
    btn.textContent = railroad.label;
    btn.addEventListener("click", () => {
      const filter = { type: "classI", key: railroad.key, label: railroad.label };
      saveFavoriteRailroad(filter);
      applyFavoriteAndShowApp(filter);
    });
    container.appendChild(btn);
  });

  // "All Railroads" option for power users
  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = "picker-btn picker-btn-all";
  allBtn.textContent = "Browse All Railroads";
  allBtn.addEventListener("click", () => {
    const filter = { type: "all", key: "all", label: "All Railroads" };
    saveFavoriteRailroad(filter);
    applyFavoriteAndShowApp(filter);
  });
  container.appendChild(allBtn);
}

async function applyFavoriteAndShowApp(filter) {
  showApp();
  await Promise.all([loadAllRailroadNames(), loadRailroads()]);
  await setRailroadFilter(filter);
}

function updateActiveRailroadLabel(filter) {
  const label = document.getElementById("activeRailroadLabel");
  if (label) {
    let text;
    if (filter.type === "all") {
      text = "All Class 2 Railroads";
    } else if (filter.type === "other") {
      text = filter.label || "Other Railroad";
    } else {
      text = filter.label || "All Railroads";
    }
    label.textContent = text;
  }
}

function updateRailroadBrowserPanel(filter) {
  const panel = document.getElementById("railroadBrowserPanel");
  if (!panel) return;
  // Show the browser panel when no specific Class I railroad is locked in,
  // so users can still pick / change the Class II railroad from the dropdown.
  panel.hidden = filter.type === "classI";
}

// ============================================================
// MAP FEATURE
// ============================================================

/** Color per Class I railroad key for consistent visual identity across the map. */
const CLASS_I_COLORS = {
  bnsf: "#f97316",
  cn:   "#16a34a",
  cpkc: "#dc2626",
  csx:  "#2563eb",
  ns:   "#7c3aed",
  up:   "#ca8a04",
};
const DEFAULT_MAP_COLOR = "#6b7280";
const MAP_MODAL_RENDER_DELAY_MS = 40;
const MAP_PAGE_SIZE = 1000;
const MAP_AUTO_INFO_ZOOM = 14;
const MAP_AUTO_INFO_MAX_MARKERS = 40;
// Above this many crossings in view the map loads a spatially even subset
// instead of every row, so zooming out to several states stays responsive.
const MAP_ROW_TARGET = 9000;
const MAP_MAX_MARKERS = 2500;
let mapRenderedZoom = 0;

let mapLeafletInstance = null;
let mapMarkersLayer = null;
let mapTrackLayer = null;
let mapBlockedLayer = null;
const blockedMarkerInfoCache = {};
let blockedMarkerRenderToken = 0;

function renderBlockedCrossingMarkers() {
  const legendEl = document.getElementById("mapBlockedLegend");
  const legendLabel = document.getElementById("mapBlockedLegendLabel");
  if (!mapLeafletInstance) return;
  const leaflet = getLeafletGlobal();
  if (!leaflet) return;
  if (typeof mapLeafletInstance.createPane === "function" && !mapLeafletInstance.getPane("rbcBlockedPane")) {
    mapLeafletInstance.createPane("rbcBlockedPane");
    const p = mapLeafletInstance.getPane("rbcBlockedPane");
    if (p) p.style.zIndex = "680";
  }
  const reports = window.RBC && typeof window.RBC.reports === "function" ? window.RBC.reports() : [];

  if (!mapBlockedLayer || !mapLeafletInstance.hasLayer(mapBlockedLayer)) {
    mapBlockedLayer = leaflet.layerGroup().addTo(mapLeafletInstance);
  }
  mapBlockedLayer.clearLayers();
  const token = ++blockedMarkerRenderToken;
  let drawn = 0;
  const pendingDots = [];

  const drawMarker = (repItem, lat, lon, info) => {
    const road = (info && info.road) || "";
    const cityState = info ? [info.city, info.state].filter(Boolean).join(", ") : "";
    const ago = window.RBC && window.RBC.timeAgo ? window.RBC.timeAgo(repItem.created_at) : "";
    const left = window.RBC && window.RBC.minsLeft ? window.RBC.minsLeft(repItem.expires_at) : "";
    const marker = leaflet.marker([lat, lon], {
      keyboard: false,
      pane: "rbcBlockedPane",
      zIndexOffset: 1000,
      icon: leaflet.divIcon({
        className: "rbc-map-blocked-marker",
        iconSize: [36, 36],
        iconAnchor: [18, 18],
        html: '<span class="rbc-map-blocked-pulse"></span><span class="rbc-map-blocked-pin">🚧</span>'
      })
    });
    marker.bindPopup(
      "<strong>🚧 Blocked crossing</strong><br>" +
      (road ? escHtml(road) + "<br>" : "") +
      (cityState ? escHtml(cityState) + "<br>" : "") +
      "DOT #: " + escHtml(repItem.dot_number || "N/A") + "<br>" +
      (ago ? "Reported " + escHtml(ago) + (left ? " · " + escHtml(left) : "") : "") +
      (window.RBC ? window.RBC.popupHtml(repItem.dot_number, lat, lon) : "")
    );
    mapBlockedLayer.addLayer(marker);
    drawn++;
  };

  reports.forEach((repItem) => {
    const dot = String(repItem.dot_number || "");
    let lat = repItem.lat == null ? NaN : Number(repItem.lat);
    let lon = repItem.lon == null ? NaN : Number(repItem.lon);
    const cached = blockedMarkerInfoCache[dot];
    if ((isNaN(lat) || isNaN(lon)) && cached) {
      lat = cached.lat;
      lon = cached.lon;
    }
    if (!isNaN(lat) && !isNaN(lon)) {
      drawMarker(repItem, lat, lon, cached || null);
    }
    if (cached === undefined && dot && window.RBC && typeof window.RBC.info === "function" && pendingDots.indexOf(dot) === -1) {
      pendingDots.push(dot);
      window.RBC.info(dot).then((info) => {
        blockedMarkerInfoCache[dot] =
          info && info.lat != null && info.lon != null
            ? { lat: info.lat, lon: info.lon, road: info.road, city: info.city, state: info.state }
            : null;
        if (token === blockedMarkerRenderToken) renderBlockedCrossingMarkers();
      }).catch(() => {
        blockedMarkerInfoCache[dot] = null;
      });
    }
  });

  if (legendEl) {
    if (drawn > 0) {
      legendEl.style.display = "inline-flex";
      if (legendLabel) legendLabel.textContent = drawn + " blocked now";
    } else {
      legendEl.style.display = "none";
    }
  }
}
window.refreshMapBlockedMarkers = renderBlockedCrossingMarkers;

let mapClosureLayer = null;
const closureMarkerInfoCache = {};
let closureMarkerRenderToken = 0;

function renderPlannedClosureMarkers() {
  const legendEl = document.getElementById("mapClosureLegend");
  const legendLabel = document.getElementById("mapClosureLegendLabel");
  if (!mapLeafletInstance) return;
  const leaflet = getLeafletGlobal();
  if (!leaflet) return;
  if (typeof mapLeafletInstance.createPane === "function" && !mapLeafletInstance.getPane("rpcClosurePane")) {
    mapLeafletInstance.createPane("rpcClosurePane");
    const p = mapLeafletInstance.getPane("rpcClosurePane");
    if (p) p.style.zIndex = "690";
  }
  const closures = window.RPC && typeof window.RPC.closures === "function" ? window.RPC.closures() : [];

  if (!mapClosureLayer || !mapLeafletInstance.hasLayer(mapClosureLayer)) {
    mapClosureLayer = leaflet.layerGroup().addTo(mapLeafletInstance);
  }
  mapClosureLayer.clearLayers();
  const token = ++closureMarkerRenderToken;
  let drawn = 0;
  const pendingDots = [];

  const drawMarker = (c, lat, lon, info) => {
    const road = (info && info.road) || c.road_name || "";
    const cityState = info
      ? [info.city, info.state].filter(Boolean).join(", ")
      : [c.city, c.state].filter(Boolean).join(", ");
    const st = window.RPC && window.RPC.stateOf ? window.RPC.stateOf(c) : "scheduled";
    const fmt = window.RPC && window.RPC.fmtDateTime ? window.RPC.fmtDateTime : (v) => v || "";
    const statusText = st === "closed" ? "Closed now" : st === "overdue" ? "Closed — past expected reopen" : "Scheduled closure";
    const when = st === "scheduled"
      ? "Closes " + fmt(c.closure_start) + " · reopens " + fmt(c.closure_end)
      : "Closes " + fmt(c.closure_start) + " · expected reopen " + fmt(c.closure_end);
    const marker = leaflet.marker([lat, lon], {
      keyboard: false,
      pane: "rpcClosurePane",
      zIndexOffset: 1200,
      icon: leaflet.divIcon({
        className: "rpc-map-closure-marker",
        iconSize: [34, 34],
        iconAnchor: [17, 17],
        html: '<span class="rpc-map-closure-pin">⛔</span>'
      })
    });
    marker.bindPopup(
      "<strong>⛔ Road closed for work</strong><br>" +
      (road ? escHtml(road) + "<br>" : "") +
      (cityState ? escHtml(cityState) + "<br>" : "") +
      "DOT #: " + escHtml(c.dot_number || "N/A") + "<br>" +
      "<strong>" + escHtml(statusText) + "</strong><br>" +
      escHtml(when) + "<br>" +
      (c.detour ? "Detour: " + escHtml(c.detour) + "<br>" : "") +
      (c.contact_phone ? "Contact: " + escHtml(c.contact_phone) : "")
    );
    mapClosureLayer.addLayer(marker);
    drawn++;
  };

  closures.forEach((c) => {
    const st = window.RPC && window.RPC.stateOf ? window.RPC.stateOf(c) : "scheduled";
    if (st === "reopened" || st === "cancelled") return;
    const dot = String(c.dot_number || "");
    let lat = c.lat == null ? NaN : Number(c.lat);
    let lon = c.lon == null ? NaN : Number(c.lon);
    const cached = closureMarkerInfoCache[dot];
    if ((isNaN(lat) || isNaN(lon)) && cached) {
      lat = cached.lat;
      lon = cached.lon;
    }
    if (!isNaN(lat) && !isNaN(lon)) {
      drawMarker(c, lat, lon, cached || null);
    }
    if (cached === undefined && dot && window.RBC && typeof window.RBC.info === "function" && pendingDots.indexOf(dot) === -1) {
      pendingDots.push(dot);
      window.RBC.info(dot).then((info) => {
        closureMarkerInfoCache[dot] =
          info && info.lat != null && info.lon != null
            ? { lat: info.lat, lon: info.lon, road: info.road, city: info.city, state: info.state }
            : null;
        if (token === closureMarkerRenderToken) renderPlannedClosureMarkers();
      }).catch(() => {
        closureMarkerInfoCache[dot] = null;
      });
    }
  });

  if (legendEl) {
    if (drawn > 0) {
      legendEl.style.display = "inline-flex";
      if (legendLabel) legendLabel.textContent = drawn + " closed for work";
    } else {
      legendEl.style.display = "none";
    }
  }
}
window.refreshMapClosureMarkers = renderPlannedClosureMarkers;
let activeMapFilter = { type: "all", key: "all", label: "All Railroads" };
let activeMapSubdivision = "";
let allMapRows = [];
let allMapSubdivisionNames = [];
let mapClassIINames = [];

/**
 * Returns the subset of crossing rows whose subdivision matches the given
 * subdivision string (case-insensitive, trimmed).  When subdivision is empty
 * or not provided all rows are returned unchanged.
 *
 * @param {object[]} rows
 * @param {string} subdivision
 * @returns {object[]}
 */
function getFilteredRowsForMap(rows, subdivision) {
  const sub = (subdivision || "").trim().toLowerCase();
  if (!sub) return rows;
  return rows.filter(
    (row) => (firstDefinedPropertyValue(row, MAP_SUBDIVISION_KEYS) || "").trim().toLowerCase() === sub
  );
}

function shouldAutoShowMarkerInfo(zoom, isInView, shownCount, maxCount = MAP_AUTO_INFO_MAX_MARKERS) {
  return zoom >= MAP_AUTO_INFO_ZOOM && isInView && shownCount < maxCount;
}

function openMapDirections(lat, lon) {
  if (!hasLatLon(lat, lon)) return;
  const url = googleMapsDirectionsUrl(lat, lon);
  if (typeof window !== "undefined" && window && typeof window.open === "function") {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}

function refreshMapMarkerPresentation() {
  if (!mapLeafletInstance || !mapMarkersLayer) return;
  const zoom = mapLeafletInstance.getZoom();
  const markerRadius = zoom >= 10 ? 4 : zoom >= 7 ? 5 : 6;
  const bounds = typeof mapLeafletInstance.getBounds === "function" ? mapLeafletInstance.getBounds() : null;
  let shownCount = 0;

  mapMarkersLayer.eachLayer((layer) => {
    if (typeof layer.setRadius === "function") {
      layer.setRadius(markerRadius);
    }
    if (typeof layer.getLatLng !== "function") return;

    const latlng = layer.getLatLng();
    const isInView = !bounds || typeof bounds.contains !== "function" ? true : bounds.contains(latlng);
    if (shouldAutoShowMarkerInfo(zoom, isInView, shownCount)) {
      if (typeof layer.openTooltip === "function") layer.openTooltip();
      shownCount += 1;
    } else if (typeof layer.closeTooltip === "function") {
      layer.closeTooltip();
    }
  });
}

/**
 * Track-geometry stub.
 *
 * Returns a GeoJSON FeatureCollection of railroad track lines for the given
 * railroad key, or null when data is not yet available.
 *
 * Expected data shape when implemented:
 * {
 *   type: "FeatureCollection",
 *   features: [
 *     {
 *       type: "Feature",
 *       geometry: { type: "LineString", coordinates: [[lon, lat], …] },
 *       properties: { railroad_key: "up", subdivision: "Sunset" }
 *     }
 *   ]
 * }
 *
 * To wire up real data, replace this stub with a fetch() call to a hosted
 * GeoJSON file or an API endpoint that returns the shape above.
 *
 * @param {string} _railroadKey – e.g. "up", "bnsf", or a Class II name
 * @returns {object|null}
 */
function getTrackGeometry(_railroadKey) {
  // Sample track GeoJSON for testing and demonstration.
  // In production, replace with a real data source (API or hosted GeoJSON).
  const sampleTracks = {
    type: "FeatureCollection",
    features: [
      // NOTE: Three sample segments removed — they were not real railroad lines:
      // 1. A fake east-to-west line through Oklahoma (approx. 35°N, -102 to -94°W).
      // 2. A fake north-south line from central Texas into Oklahoma (-97°W, 30–35°N).
      // 3. A fake Austin/San Antonio ↔ El Paso corridor (Sunset Sub label, -106 to -97°W along ~30°N).
    ],
  };
  return sampleTracks;
}

/**
 * Returns the Supabase table name and optional row-level filter for a map filter.
 * Exported for unit testing.
 *
 * @param {{ type: string, key: string }} filter
 * @returns {{ tableName: string, aliasFilter: string[]|null, nameFilter?: string }}
 */
function getMapTableConfig(filter) {
  if (filter.type === "classI" && CLASS_I_TABLES.has(filter.key)) {
    return { tableName: filter.key, aliasFilter: null };
  }
  if (filter.type === "classI") {
    const railroad = CLASS_I_RAILROADS.find((r) => r.key === filter.key);
    return { tableName: "railroads", aliasFilter: railroad ? railroad.aliases : [] };
  }
  if (filter.type === "other") {
    return { tableName: "railroads", aliasFilter: null, nameFilter: filter.key };
  }
  return { tableName: "railroads", aliasFilter: null };
}

/**
 * Returns the highlight color for a map filter.
 * Exported for unit testing.
 *
 * @param {{ type: string, key: string }} filter
 * @returns {string} CSS color string
 */
function getMapFilterColor(filter) {
  if (filter.type === "classI") return CLASS_I_COLORS[filter.key] || DEFAULT_MAP_COLOR;
  return DEFAULT_MAP_COLOR;
}

function getLeafletGlobal() {
  if (typeof window !== "undefined" && window && window.L) return window.L;
  if (typeof L !== "undefined") return L;
  return null;
}

/**
 * Fetches all map crossing rows in pages.
 *
 * @param {() => any} buildQuery Returns a fresh Supabase select query builder.
 * @param {number} pageSize
 * @returns {Promise<{ data: object[]|null, error: any }>}
 */
async function fetchAllMapCrossingRows(buildQuery, pageSize = MAP_PAGE_SIZE) {
  const allRows = [];
  let from = 0;

  while (true) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1);
    if (error) return { data: null, error };

    const rows = data || [];
    allRows.push(...rows);
    if (rows.length < pageSize) return { data: allRows, error: null };

    from += pageSize;
  }
}

function mapSampleLettersFor(rowCount) {
  // DOT check letters are spread evenly across the country and across railroads,
  // so keeping only some of them thins a wide view without leaving gaps.
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
  const fractionNeeded = Math.min(1, MAP_ROW_TARGET / Math.max(rowCount, 1));
  const needed = Math.max(1, Math.floor(fractionNeeded * 22));
  return letters.slice(0, Math.min(needed, letters.length));
}

async function fetchMapCrossingRowsSampled(buildQuery, buildCountQuery) {
  const { count, error: countError } = await buildCountQuery();
  if (countError) return { data: null, error: countError };

  const total = count || 0;
  if (total <= MAP_ROW_TARGET) return fetchAllMapCrossingRows(() => buildQuery(""));

  const sampleFilter = mapSampleLettersFor(total)
    .map((letter) => `dot_number.ilike.%${letter}`)
    .join(",");
  const { data, error } = await fetchAllMapCrossingRows(() => buildQuery(sampleFilter));

  // Fall back to a direct read if the sample matched nothing.
  if (!error && (!data || data.length === 0)) return fetchAllMapCrossingRows(() => buildQuery(""));
  return { data, error };
}

function downsampleMapRowsForView(rows) {
  if (!rows || rows.length <= MAP_MAX_MARKERS) return rows || [];

  const bounds = currentMapViewBounds();
  const cells = Math.ceil(Math.sqrt(MAP_MAX_MARKERS));
  const spanLat = bounds ? Math.max(0.02, bounds.north - bounds.south) : 25;
  const spanLon = bounds ? Math.max(0.02, bounds.east - bounds.west) : 60;
  const cellLat = spanLat / cells;
  const cellLon = spanLon / cells;
  const seen = new Set();
  const kept = [];

  rows.forEach((row) => {
    const lat = parseFloat(row.latitude);
    const lon = parseFloat(row.longitude);
    const key = Math.floor(lat / cellLat) + ":" + Math.floor(lon / cellLon);
    if (seen.has(key)) return;
    seen.add(key);
    kept.push(row);
  });

  return kept;
}

const mapCrossingsCache = new Map();

function getMapCrossingsCacheKey(filter) {
  return (filter && filter.type) + ":" + (filter && filter.key);
}

async function loadMapCrossings(filter, bounds) {
  const zoom = mapLeafletInstance ? mapLeafletInstance.getZoom() : 0;
  const cacheKey =
    getMapCrossingsCacheKey(filter) +
    "|z" + zoom +
    (bounds
      ? "|" + bounds.south.toFixed(1) + "," + bounds.north.toFixed(1) + "," + bounds.west.toFixed(1) + "," + bounds.east.toFixed(1)
      : "");
  const cached = mapCrossingsCache.get(cacheKey);
  if (cached) return cached;

  const mapStatusEl = document.getElementById("mapStatus");
  if (mapStatusEl) mapStatusEl.textContent = "Loading crossings…";

  const { tableName, aliasFilter, nameFilter } = getMapTableConfig(filter);

  const buildFilteredQuery = (selectClause, options, sampleFilter) => {
    let query = supabaseClient
      .schema("public")
      .from(tableName)
      .select(selectClause, options)
      .not("latitude", "is", null)
      .not("longitude", "is", null)
      .gte("latitude", bounds.south)
      .lte("latitude", bounds.north)
      .gte("longitude", bounds.west)
      .lte("longitude", bounds.east);

    if (aliasFilter && aliasFilter.length > 0) {
      query = query.in("railroad_abreviation", aliasFilter);
    } else if (nameFilter) {
      query = query.ilike("railroad", nameFilter);
    }
    if (sampleFilter) query = query.or(sampleFilter);
    return query;
  };

  const buildQuery = (sampleFilter) =>
    buildFilteredQuery(
      "dot_number, railroad, subdivision, latitude, longitude, mile_post_num, road_name, city, state",
      undefined,
      sampleFilter
    )
      // Use a deterministic multi-column ordering for stable pagination.
      .order("dot_number", { ascending: true })
      .order("railroad", { ascending: true })
      .order("subdivision", { ascending: true })
      .order("mile_post_num", { ascending: true });

  const buildCountQuery = () => buildFilteredQuery("dot_number", { count: "exact", head: true });

  const { data, error } = await fetchMapCrossingRowsSampled(buildQuery, buildCountQuery);

  if (mapStatusEl) {
    mapStatusEl.textContent = error
      ? `Error: ${error.message}`
      : `${(data || []).length} crossing(s) shown · zoom to ${MAP_AUTO_INFO_ZOOM}+ for quick info · click a marker for directions`;
  }

  if (!error) mapCrossingsCache.set(cacheKey, data || []);

  return error ? [] : (data || []);
}

function renderMapMarkers(rows, filter) {
  if (!mapLeafletInstance) return;
  const leaflet = getLeafletGlobal();
  if (!leaflet) {
    console.error("[map] Leaflet global (window.L) is missing while rendering map markers.");
    return;
  }

  if (mapMarkersLayer) {
    mapMarkersLayer.clearLayers();
  } else {
    mapMarkersLayer = leaflet.layerGroup().addTo(mapLeafletInstance);
  }

  if (mapTrackLayer) {
    mapTrackLayer.clearLayers();
  } else {
    mapTrackLayer = leaflet.layerGroup().addTo(mapLeafletInstance);
  }

  const color = getMapFilterColor(filter);
  const validRows = downsampleMapRowsForView(
    (rows || []).filter((r) => hasLatLon(r.latitude, r.longitude))
  );
  mapRenderedZoom = mapLeafletInstance.getZoom();

  validRows.forEach((row) => {
    const lat = parseFloat(row.latitude);
    const lon = parseFloat(row.longitude);
    if (isNaN(lat) || isNaN(lon)) return;
    const popupMilepost = escHtml(firstDefinedPropertyValue(row, MAP_MILEPOST_KEYS));
    const popupSubdivision = escHtml(firstDefinedPropertyValue(row, MAP_SUBDIVISION_KEYS));
    const popupRoad = escHtml(row.road_name || "");
    const popupCity = escHtml([row.city, row.state].filter(Boolean).join(", "));

    const marker = leaflet.marker([lat, lon], {
      keyboard: false,
      icon: leaflet.divIcon({
        className: "crossing-tap-marker",
        iconSize: [44, 44],
        iconAnchor: [22, 22],
        html: '<span class="crossing-dot" style="background:' + color + '"></span>'
      })
    });

    marker.bindPopup(
      `<strong>${escHtml(row.railroad || "Unknown")}</strong><br>` +
      `DOT #: ${escHtml(row.dot_number || "N/A")}<br>` +
      (popupRoad ? `Road: ${popupRoad}<br>` : "") +
      (popupCity ? `City: ${popupCity}<br>` : "") +
      `Milepost: ${popupMilepost}<br>` +
      `Subdivision: ${popupSubdivision}` +
      (window.RBC ? window.RBC.popupHtml(row.dot_number, lat, lon, row) : "")
    );
    marker.bindTooltip(formatMapMarkerInfoText(row, true), { direction: "top", opacity: 0.9, offset: [0, -8] });
    marker.on("click", () => openMapDirections(lat, lon));
    mapMarkersLayer.addLayer(marker);
  });

  // Track geometry layer — renders automatically once getTrackGeometry() returns data.
  const trackGeoJson = getTrackGeometry(filter.key);
  if (trackGeoJson) {
    const zoom = mapLeafletInstance.getZoom();
    const trackWeight = zoom >= 10 ? 3 : zoom >= 7 ? 5 : 7;
    const trackStyle = { color, weight: trackWeight, opacity: 0.8 };
    mapTrackLayer.addLayer(leaflet.geoJSON(trackGeoJson, { style: () => trackStyle }));
  }

  // Fit view to visible markers
  if (validRows.length > 0) {
    try {
      const latlngs = mapMarkersLayer.getLayers()
        .filter((l) => typeof l.getLatLng === "function")
        .map((l) => l.getLatLng());
      if (latlngs.length > 0) {
        if (mapAutoFitAllowed) mapLeafletInstance.fitBounds(leaflet.latLngBounds(latlngs), { padding: [30, 30], maxZoom: 10 });
      }
    } catch (e) {
      // fitBounds errors are non-fatal
    }
  }

  // Update legend
  const legendEl = document.getElementById("mapLegend");
  const legendLabel = document.getElementById("mapLegendLabel");
  const legendDot = document.getElementById("mapLegendDot");
  if (legendEl) {
    if (filter.type === "all") {
      legendEl.style.display = "none";
    } else {
      legendEl.style.display = "inline-flex";
      if (legendLabel) legendLabel.textContent = filter.label;
      if (legendDot) legendDot.style.background = color;
    }
  }

  renderBlockedCrossingMarkers();
}

function updateClearSubdivisionBtn() {
  const btn = document.getElementById("mapResetFilterBtn");
  if (!btn) return;
  const hasActive = !!(activeMapSubdivision || (document.getElementById("mapSubdivisionSearch") || {}).value);
  btn.disabled = !hasActive;
}

function clearMapSubdivision() {
  activeMapSubdivision = "";
  const mapSubEl = document.getElementById("mapSubdivisionSearch");
  if (mapSubEl) mapSubEl.value = "";
  const mapSubResultsEl = document.getElementById("mapSubdivisionResults");
  if (mapSubResultsEl) {
    mapSubResultsEl.hidden = true;
    mapSubResultsEl.innerHTML = "";
  }
  updateClearSubdivisionBtn();
  renderMapMarkers(getFilteredRowsForMap(allMapRows, activeMapSubdivision), activeMapFilter);
}

async function applyMapFilter(filter, keepSubdivision = false) {
  activeMapFilter = filter;
  if (!keepSubdivision) {
    activeMapSubdivision = "";
    const mapSubEl = document.getElementById("mapSubdivisionSearch");
    if (mapSubEl) mapSubEl.value = "";
    const mapSubResultsEl = document.getElementById("mapSubdivisionResults");
    if (mapSubResultsEl) {
      mapSubResultsEl.hidden = true;
      mapSubResultsEl.innerHTML = "";
    }
    updateClearSubdivisionBtn();
  }
  buildMapClassITabs();
  const rawBounds = currentMapViewBounds();
  const filterBounds = rawBounds ? paddedBounds(rawBounds, 0.25) : null;
  activeMapLoadedBounds = filterBounds;
  activeMapLoadedZoom = mapLeafletInstance ? mapLeafletInstance.getZoom() : 0;
  allMapRows = await loadMapCrossings(filter, filterBounds);
  allMapSubdivisionNames = Array.from(collectSubdivisionNames(allMapRows));
  renderMapMarkers(getFilteredRowsForMap(allMapRows, activeMapSubdivision), filter);
}

function renderMapSubdivisionAutocomplete(names) {
  const resultsEl = document.getElementById("mapSubdivisionResults");
  const searchEl = document.getElementById("mapSubdivisionSearch");
  if (!resultsEl || !searchEl) return;
  if (!names.length) {
    if (searchEl.value.trim()) {
      const msg = document.createElement("div");
      msg.className = "subdivision-results-label";
      msg.textContent = "No subdivisions found.";
      resultsEl.appendChild(msg);
      resultsEl.hidden = false;
    } else {
      resultsEl.hidden = true;
    }
    return;
  }
  const fragment = document.createDocumentFragment();
  names.forEach((name) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "subdivision-result-btn";
    btn.textContent = name;
    btn.addEventListener("click", () => {
      searchEl.value = name;
      resultsEl.hidden = true;
      resultsEl.innerHTML = "";
      activeMapSubdivision = name;
      updateClearSubdivisionBtn();
      renderMapMarkers(getFilteredRowsForMap(allMapRows, activeMapSubdivision), activeMapFilter);
    });
    fragment.appendChild(btn);
  });
  resultsEl.appendChild(fragment);
  resultsEl.hidden = false;
}

function buildMapClassITabs() {
  const container = document.getElementById("mapClassITabs");
  if (!container) return;
  container.innerHTML = "";

  const allBtn = document.createElement("button");
  allBtn.type = "button";
  allBtn.className = "map-filter-btn" + (activeMapFilter.type === "all" ? " active" : "");
  allBtn.textContent = "All";
  allBtn.onclick = () => applyMapFilter({ type: "all", key: "all", label: "All Railroads" });
  container.appendChild(allBtn);

  CLASS_I_RAILROADS.forEach((rr) => {
    const btn = document.createElement("button");
    btn.type = "button";
    const isActive = activeMapFilter.type === "classI" && activeMapFilter.key === rr.key;
    btn.className = "map-filter-btn" + (isActive ? " active" : "");
    btn.textContent = rr.label;
    btn.style.setProperty("--rr-color", CLASS_I_COLORS[rr.key] || DEFAULT_MAP_COLOR);
    btn.onclick = () => applyMapFilter({ type: "classI", key: rr.key, label: rr.label });
    container.appendChild(btn);
  });
}

async function loadMapClassIINames() {
  if (mapClassIINames.length > 0) return;

  const { data, error } = await supabaseClient
    .schema("public")
    .from("railroads_names")
    .select("railroads")
    .order("railroads", { ascending: true });

  if (error || !data) return;

  mapClassIINames = data
    .map((row) => String(row.railroads || "").trim())
    .filter((name) => name.length > 0 && !CLASS_I_ALIAS_TO_KEY.has(name.toUpperCase()));

  const sel = document.getElementById("mapClassIISelect");
  if (!sel) return;
  sel.innerHTML = '<option value="">Select Class II railroad…</option>';
  mapClassIINames.forEach((name) => {
    const opt = document.createElement("option");
    opt.value = name;
    opt.textContent = name;
    sel.appendChild(opt);
  });
}

let showMyLocationInitDone = false;
let userLocationMarker = null;

function initShowMyLocation() {
  if (showMyLocationInitDone) return;
  showMyLocationInitDone = true;
  if (!mapLeafletInstance) return;
  const leaflet = getLeafletGlobal();
  if (!leaflet) return;

  const container = mapLeafletInstance.getContainer();
  if (!container) return;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = "My Location";
  btn.setAttribute("aria-label", "Show your location on the map");
  btn.style.position = "absolute";
  btn.style.bottom = "25px";
  btn.style.right = "10px";
  btn.style.zIndex = "800";
  btn.style.background = "#1a73e8";
  btn.style.color = "#fff";
  btn.style.fontSize = "13px";
  btn.style.fontWeight = "600";
  btn.style.padding = "6px 12px";
  btn.style.border = "none";
  btn.style.borderRadius = "6px";
  btn.style.cursor = "pointer";
  btn.style.boxShadow = "0 1px 4px rgba(0,0,0,0.3)";

  if (!("geolocation" in navigator)) {
    btn.disabled = true;
    btn.style.background = "#888";
    btn.style.cursor = "default";
    btn.title = "Location is not supported on this device";
  }

  btn.addEventListener("click", () => {
    if (!("geolocation" in navigator) || !mapLeafletInstance) return;
    const mapStatusEl = document.getElementById("mapStatus");
    if (mapStatusEl) mapStatusEl.textContent = "Getting your location...";

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lon = pos.coords.longitude;
        rememberMyLocation(lat, lon);
        mapAutoFitAllowed = false;
        if (userLocationMarker) {
          userLocationMarker.setLatLng([lat, lon]);
        } else {
          userLocationMarker = leaflet.circleMarker([lat, lon], {
            radius: 8,
            fillColor: "#1a73e8",
            fillOpacity: 0.9,
            color: "#fff",
            weight: 3,
            opacity: 1
          }).addTo(mapLeafletInstance);
          userLocationMarker.bindPopup("<strong>Your location</strong>");
        }
        mapLeafletInstance.setView([lat, lon], 13);
        if (mapStatusEl) mapStatusEl.textContent = "Showing your location - click a crossing for directions";
      },
      (err) => {
        const reasons = {
          1: "Location permission denied - enable it in your browser settings to see your position.",
          2: "Location unavailable right now. Try again.",
          3: "Location request timed out. Try again."
        };
        if (mapStatusEl) mapStatusEl.textContent = reasons[err.code] || "Could not get your location.";
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
  });

  container.appendChild(btn);
}

let nearestCrossingsCache = null;

function haversineMiles(lat1, lon1, lat2, lon2) {
  const toRad = (v) => (v * Math.PI) / 180;
  const R = 3958.8;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.pow(Math.sin(dLat / 2), 2) + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.pow(Math.sin(dLon / 2), 2);
  return 2 * R * Math.asin(Math.sqrt(a));
}

const NEAREST_SEARCH_RADII_DEG = [0.5, 1.5, 4];
const NEAREST_TABLES = ["railroads", ...CLASS_I_TABLES];

function buildNearestQuery(tableName, myLat, myLon, radiusDeg) {
  return supabaseClient
    .schema("public")
    .from(tableName)
    .select("dot_number, railroad, subdivision, latitude, longitude, mile_post_num, road_name, city, state")
    .not("latitude", "is", null)
    .not("longitude", "is", null)
    .gte("latitude", myLat - radiusDeg)
    .lte("latitude", myLat + radiusDeg)
    .gte("longitude", myLon - radiusDeg)
    .lte("longitude", myLon + radiusDeg)
    .order("mile_post_num", { ascending: true });
}

async function fetchNearestFromAllTables(buildPerTableQuery) {
  const results = await Promise.all(NEAREST_TABLES.map(async (tableName) => {
    const { data, error } = await fetchAllMapCrossingRows(() => buildPerTableQuery(tableName));
    if (error) throw error;
    return data || [];
  }));
  // UP and BNSF crossings now also live in the combined "railroads" table,
  // so keep only the first copy of each crossing.
  const seen = new Set();
  return results.flat().filter((row) => {
    const key = row.dot_number || row.latitude + "," + row.longitude;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function loadNearestCrossingsNear(myLat, myLon) {
  for (const radiusDeg of NEAREST_SEARCH_RADII_DEG) {
    const rows = await fetchNearestFromAllTables((t) => buildNearestQuery(t, myLat, myLon, radiusDeg));
    if (rows.length >= 25) return rows;
  }
  return loadAllCrossingsForNearest();
}

async function loadAllCrossingsForNearest() {
  if (nearestCrossingsCache) return nearestCrossingsCache;
  const rows = await fetchNearestFromAllTables((tableName) => supabaseClient
    .schema("public")
    .from(tableName)
    .select("dot_number, railroad, subdivision, latitude, longitude, mile_post_num, road_name, city, state")
    .not("latitude", "is", null)
    .not("longitude", "is", null)
    .order("dot_number", { ascending: true })
    .order("railroad", { ascending: true })
    .order("subdivision", { ascending: true })
    .order("mile_post_num", { ascending: true }));
  nearestCrossingsCache = rows;
  return nearestCrossingsCache;
}

function openNearestModal() {
  const modal = document.getElementById("nearestModal");
  if (!modal) return;
  modal.style.display = "flex";
  document.body.classList.add("map-modal-open");
  renderNearestCrossings();
}

function closeNearestModal() {
  const modal = document.getElementById("nearestModal");
  if (!modal) return;
  modal.style.display = "none";
  document.body.classList.remove("map-modal-open");
  if (nearestMapInstance) {
    nearestMapInstance.remove();
    nearestMapInstance = null;
  }
}

let nearestMapInstance = null;

function renderNearestMap(nearest, myLat, myLon) {
  const container = document.getElementById("nearestMap");
  const leaflet = getLeafletGlobal();
  if (!container || !leaflet) return false;
  if (nearestMapInstance) {
    nearestMapInstance.remove();
    nearestMapInstance = null;
  }
  nearestMapInstance = leaflet.map(container).setView([myLat, myLon], 12);
  leaflet.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    maxZoom: 19
  }).addTo(nearestMapInstance);
  const markers = leaflet.layerGroup().addTo(nearestMapInstance);
  leaflet.circleMarker([myLat, myLon], {
    radius: 8,
    fillColor: "#1a73e8",
    fillOpacity: 0.9,
    color: "#fff",
    weight: 3,
    opacity: 1
  }).bindPopup("<strong>Your location</strong>").addTo(markers);
  nearest.forEach((item) => {
    const milepost = escHtml(firstDefinedPropertyValue(item.row, MAP_MILEPOST_KEYS) || "");
    const subdivision = escHtml(firstDefinedPropertyValue(item.row, MAP_SUBDIVISION_KEYS) || "");
    const dot = escHtml(String(item.row.dot_number || ""));
    const dist = item.miles < 0.1 ? "&lt; 0.1 mi" : item.miles.toFixed(1) + " mi";
    const nearestRoad = escHtml(item.row.road_name || "");
    const nearestCity = escHtml([item.row.city, item.row.state].filter(Boolean).join(", "));
    const subLine = [
      nearestRoad ? "Road: " + nearestRoad : "",
      nearestCity ? "City: " + nearestCity : "",
      subdivision ? "Subdivision: " + subdivision : "",
      milepost ? "Milepost: " + milepost : "",
      dot ? "DOT: " + dot : ""
    ].filter(Boolean).join("<br>");
    const marker = leaflet.marker([item.lat, item.lon], {
      keyboard: false,
      icon: leaflet.divIcon({
        className: "crossing-tap-marker",
        iconSize: [44, 44],
        iconAnchor: [22, 22],
        html: '<span class="crossing-dot" style="background:#e67e22"></span>'
      })
    });
    marker.bindPopup("<strong>" + escHtml(String(item.row.railroad || "Unknown railroad")) + "</strong><br>Distance: " + dist + (subLine ? "<br>" + subLine : "") + (window.RBC ? window.RBC.popupHtml(item.row.dot_number, item.lat, item.lon, item.row) : ""));
    marker.on("click", () => openMapDirections(item.lat, item.lon));
    markers.addLayer(marker);
  });
  requestAnimationFrame(() => {
    if (!nearestMapInstance) return;
    nearestMapInstance.invalidateSize();
    nearestMapInstance.fitBounds(
      leaflet.latLngBounds([[myLat, myLon]].concat(nearest.map((n) => [n.lat, n.lon]))),
      { padding: [24, 24], maxZoom: 14 }
    );
  });
  return true;
}

function refreshStaleLocationInBackground(statusEl, renderCrossings) {
  if (!("geolocation" in navigator)) return;
  if (Date.now() - (lastKnownLocationAt || 0) < 10 * 60 * 1000) return;
  navigator.geolocation.getCurrentPosition((pos) => {
    if (!lastKnownLocation || !statusEl.isConnected) return;
    if ((pos.coords.accuracy || 0) > 10000) return;
    const newLat = pos.coords.latitude;
    const newLon = pos.coords.longitude;
    if (haversineMiles(lastKnownLocation.lat, lastKnownLocation.lon, newLat, newLon) < 1) return;
    rememberMyLocation(newLat, newLon);
    renderCrossings(newLat, newLon);
  }, () => {}, { enableHighAccuracy: false, timeout: 15000, maximumAge: 0 });
}

function renderNearestCrossings() {
  const statusEl = document.getElementById("nearestStatus");
  if (!statusEl) return;

  const renderCrossings = async (myLat, myLon) => {
    statusEl.textContent = "Searching crossings near you...";
    try {
      const rows = await loadNearestCrossingsNear(myLat, myLon);
      const nearest = rows
        .filter((r) => hasLatLon(r.latitude, r.longitude))
        .map((r) => {
          const lat = parseFloat(r.latitude);
          const lon = parseFloat(r.longitude);
          return { row: r, lat, lon, miles: haversineMiles(myLat, myLon, lat, lon) };
        })
        .sort((a, b) => a.miles - b.miles)
        .slice(0, 25);

      if (!nearest.length) {
        statusEl.textContent = "No crossings with coordinates found.";
        return;
      }

      const renderedMap = renderNearestMap(nearest, myLat, myLon);
      if (!renderedMap) {
        statusEl.textContent = "Map could not load - check your connection and try again.";
        return;
      }
      statusEl.textContent = nearest.length + " closest crossings to you - any railroad, Class I or II - tap a marker for directions";
    } catch (err) {
      statusEl.textContent = "Could not load crossings: " + (err && err.message ? err.message : "unknown error");
    }
  };

  // Use the last known location straight away so the map is never stuck waiting on GPS.
  if (!lastKnownLocation) loadStoredLocation();
  if (lastKnownLocation) {
    renderCrossings(lastKnownLocation.lat, lastKnownLocation.lon);
    refreshStaleLocationInBackground(statusEl, renderCrossings);
    return;
  }

  if (!("geolocation" in navigator)) {
    statusEl.textContent = "Location is not supported on this device.";
    return;
  }

  statusEl.textContent = "Getting your location...";

  let locationHandled = false;
  const watchdog = setTimeout(() => {
    if (locationHandled) return;
    locationHandled = true;
    statusEl.textContent = "Location is taking too long - make sure location permission is allowed for this site, then close and reopen Nearest Crossings.";
  }, 12000);

  navigator.geolocation.getCurrentPosition(async (pos) => {
    if (locationHandled) return;
    locationHandled = true;
    clearTimeout(watchdog);
    const myLat = pos.coords.latitude;
    const myLon = pos.coords.longitude;
    const accurate = (pos.coords.accuracy || 0) <= 10000;
    if (accurate) rememberMyLocation(myLat, myLon);
    await renderCrossings(myLat, myLon);
    if (!accurate && statusEl.isConnected) {
      statusEl.textContent = "Approximate location - this device could not pinpoint you, so it may be guessing from your internet connection. " + statusEl.textContent;
    }
  }, (err) => {
    if (locationHandled) return;
    locationHandled = true;
    clearTimeout(watchdog);
    const reasons = {
      1: "Location permission denied - enable it in your browser settings to find nearby crossings.",
      2: "Location unavailable right now. Try again.",
      3: "Location request timed out. Try again."
    };
    statusEl.textContent = reasons[err.code] || "Could not get your location.";
  }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
}

function initMapLeaflet() {
  const container = document.getElementById("mapContainer");
  if (!container || mapLeafletInstance) return;
  const leaflet = getLeafletGlobal();
  if (!leaflet) {
    console.error("[map] Leaflet library unavailable: expected window.L before opening map modal.");
    return;
  }

  try {
    mapLeafletInstance = leaflet.map("mapContainer").setView([39.5, -98.35], 4);
  } catch (error) {
    if (mapLeafletInstance && typeof mapLeafletInstance.remove === "function") {
      mapLeafletInstance.remove();
    }
    mapLeafletInstance = null;
    console.error("[map] Failed to initialize Leaflet map instance.", error);
    return;
  }

  try {
    if (typeof mapLeafletInstance.createPane === "function" && !mapLeafletInstance.getPane("rbcBlockedPane")) {
      mapLeafletInstance.createPane("rbcBlockedPane");
    }
    const blockedPane = typeof mapLeafletInstance.getPane === "function" ? mapLeafletInstance.getPane("rbcBlockedPane") : null;
    if (blockedPane) blockedPane.style.zIndex = "680";
  } catch (error) {
    console.warn("[map] Could not create blocked-marker pane.", error);
  }

  try {
    const tileLayer = leaflet.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution:
        '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 19,
    });
    if (!tileLayer || typeof tileLayer.addTo !== "function") {
      if (mapLeafletInstance && typeof mapLeafletInstance.remove === "function") {
        mapLeafletInstance.remove();
      }
      mapLeafletInstance = null;
      console.error("[map] Tile layer initialization failed: tileLayer was not created.");
      return;
    }
    tileLayer.addTo(mapLeafletInstance);
    mapLeafletInstance.on("zoomend moveend", () => {
      refreshMapMarkersForZoom();
      refreshMapMarkerPresentation();
      scheduleMapBoundsRefill();
    });
  } catch (error) {
    if (mapLeafletInstance && typeof mapLeafletInstance.remove === "function") {
      mapLeafletInstance.remove();
    }
    mapLeafletInstance = null;
    console.error("[map] Tile layer initialization failed.", error);
  }
}

const MAP_HOME_RADIUS_DEG = 0.75;
const MAP_HOME_ZOOM = 11;
let lastKnownLocation = null;
let lastKnownLocationAt = 0;
let activeMapLoadedBounds = null;
let activeMapLoadedZoom = 0;
let mapRefillTimer = null;
let mapAutoFitAllowed = true;

function rememberMyLocation(lat, lon) {
  lastKnownLocation = { lat: lat, lon: lon };
  lastKnownLocationAt = Date.now();
  try {
    localStorage.setItem("lastKnownLat", String(lat));
    localStorage.setItem("lastKnownLon", String(lon));
    localStorage.setItem("lastKnownLocationAt", String(lastKnownLocationAt));
  } catch (e) {}
}

function loadStoredLocation() {
  try {
    const lat = parseFloat(localStorage.getItem("lastKnownLat"));
    const lon = parseFloat(localStorage.getItem("lastKnownLon"));
    const at = parseFloat(localStorage.getItem("lastKnownLocationAt")) || 0;
    if (!isNaN(lat) && !isNaN(lon) && at && Date.now() - at < 24 * 60 * 60 * 1000) {
      lastKnownLocation = { lat: lat, lon: lon };
      lastKnownLocationAt = at;
    }
  } catch (e) {}
}

function requestMyLocation() {
  return new Promise((resolve) => {
    if (!("geolocation" in navigator)) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc = { lat: pos.coords.latitude, lon: pos.coords.longitude };
        if ((pos.coords.accuracy || 0) <= 10000) rememberMyLocation(loc.lat, loc.lon);
        resolve(loc);
      },
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 120000 }
    );
  });
}

function locationBox(loc, radiusDeg) {
  return {
    south: loc.lat - radiusDeg,
    north: loc.lat + radiusDeg,
    west: loc.lon - radiusDeg,
    east: loc.lon + radiusDeg
  };
}

function paddedBounds(bounds, padDeg) {
  return {
    south: bounds.south - padDeg,
    north: bounds.north + padDeg,
    west: bounds.west - padDeg,
    east: bounds.east + padDeg
  };
}

function currentMapViewBounds() {
  if (!mapLeafletInstance || typeof mapLeafletInstance.getBounds !== "function") return null;
  try {
    const b = mapLeafletInstance.getBounds();
    return { south: b.getSouth(), north: b.getNorth(), west: b.getWest(), east: b.getEast() };
  } catch (e) {
    return null;
  }
}

function mapBoundsCover(loaded, view) {
  return (
    !!loaded &&
    !!view &&
    loaded.south <= view.south &&
    loaded.north >= view.north &&
    loaded.west <= view.west &&
    loaded.east >= view.east
  );
}

async function applyMapCrossingsForFilter(filter, bounds) {
  activeMapLoadedBounds = bounds;
  activeMapLoadedZoom = mapLeafletInstance ? mapLeafletInstance.getZoom() : 0;
  const rows = await loadMapCrossings(filter, bounds);
  allMapRows = rows;
  allMapSubdivisionNames = Array.from(collectSubdivisionNames(allMapRows));
  renderMapMarkers(getFilteredRowsForMap(allMapRows, activeMapSubdivision), filter);
}

async function refreshMapCrossingsForBounds() {
  if (!mapLeafletInstance) return;
  const rawBounds = currentMapViewBounds();
  if (!rawBounds) return;
  await applyMapCrossingsForFilter(activeMapFilter, paddedBounds(rawBounds, 0.25));
}

function refreshMapMarkersForZoom() {
  if (!mapLeafletInstance || mapRenderedZoom === mapLeafletInstance.getZoom()) return;
  // Re-draw the loaded rows at the new zoom so the sampling grid refines.
  const autoFit = mapAutoFitAllowed;
  mapAutoFitAllowed = false;
  renderMapMarkers(getFilteredRowsForMap(allMapRows, activeMapSubdivision), activeMapFilter);
  mapAutoFitAllowed = autoFit;
}

function scheduleMapBoundsRefill() {
  const view = currentMapViewBounds();
  if (!view) return;
  const zoomedIn = !!mapLeafletInstance && mapLeafletInstance.getZoom() > (activeMapLoadedZoom || 0);
  if (!zoomedIn && mapBoundsCover(activeMapLoadedBounds, view)) return;
  clearTimeout(mapRefillTimer);
  mapRefillTimer = setTimeout(refreshMapCrossingsForBounds, 700);
}

function showUserLocationMarker(lat, lon) {
  const leaflet = getLeafletGlobal();
  if (!leaflet || !mapLeafletInstance) return;
  if (userLocationMarker) {
    userLocationMarker.setLatLng([lat, lon]);
    return;
  }
  userLocationMarker = leaflet.circleMarker([lat, lon], {
    radius: 8,
    fillColor: "#1a73e8",
    fillOpacity: 0.9,
    color: "#fff",
    weight: 3,
    opacity: 1
  }).addTo(mapLeafletInstance);
  userLocationMarker.bindPopup("<strong>Your location</strong>");
}

function openMapModal() {
  const modal = document.getElementById("mapModal");
  if (!modal) return;
  modal.style.display = "flex";
  document.body.classList.add("map-modal-open");

  // Pre-select the filter that matches the current main-app selection.
  const initialFilter =
    activeRailroadFilter.type !== "all"
      ? activeRailroadFilter
      : { type: "all", key: "all", label: "All Railroads" };
  activeMapFilter = initialFilter;

  buildMapClassITabs();
  loadMapClassIINames();

  // Defer Leaflet initialization by one animation frame so the browser
  // can perform a layout pass and the container has measured dimensions
  // before L.map() reads them.
  requestAnimationFrame(() => {
    initMapLeaflet();
    if (!mapLeafletInstance) return;
    renderBlockedCrossingMarkers();
    renderPlannedClosureMarkers();
    if (window.RBC && typeof window.RBC.refresh === "function") window.RBC.refresh();
    if (window.RPC && typeof window.RPC.refresh === "function") window.RPC.refresh();
    initShowMyLocation();
    // Wait one frame plus a short delay to ensure modal dimensions settle
    // before invalidating size and fitting marker bounds.
    requestAnimationFrame(() => {
      setTimeout(() => {
        if (!mapLeafletInstance) return;
        mapLeafletInstance.invalidateSize();
        const openNearMyLocation = async () => {
          mapAutoFitAllowed = true;
          if (!lastKnownLocation) loadStoredLocation();
          const mapStatusEl = document.getElementById("mapStatus");
          if (!lastKnownLocation && mapStatusEl) mapStatusEl.textContent = "Finding your location...";
          const loc = lastKnownLocation || (await requestMyLocation());
          if (mapLeafletInstance && loc) {
            mapLeafletInstance.setView([loc.lat, loc.lon], MAP_HOME_ZOOM);
            mapAutoFitAllowed = false;
            showUserLocationMarker(loc.lat, loc.lon);
            await applyMapCrossingsForFilter(initialFilter, locationBox(loc, MAP_HOME_RADIUS_DEG));
          } else {
            await applyMapCrossingsForFilter(initialFilter, null);
          }
        };
        openNearMyLocation();
      }, MAP_MODAL_RENDER_DELAY_MS);
    });
  });
}

function closeMapModal() {
  const modal = document.getElementById("mapModal");
  if (!modal) return;
  modal.style.display = "none";
  document.body.classList.remove("map-modal-open");
}

if (typeof module === "undefined") {
  registerServiceWorker();
  isInstallBannerDismissed = getPersistedInstallBannerDismissed();
  refreshInstallUi();

  if (installAppBtn) {
    installAppBtn.addEventListener("click", () => {
      handleInstallButtonClick().catch((error) => {
        console.error("Install prompt failed:", error);
        setInstallStatus("Install could not be started. Please use the manual install steps.");
        refreshInstallUi();
      });
    });
  }

  if (installHelpBtn) {
    installHelpBtn.addEventListener("click", () => {
      toggleInstallHelp();
    });
  }

  if (installDismissBtn) {
    installDismissBtn.addEventListener("click", dismissInstallBanner);
  }

  if (typeof window !== "undefined" && window && typeof window.addEventListener === "function") {
    window.addEventListener("beforeinstallprompt", (event) => {
      event.preventDefault();
      deferredInstallPromptEvent = event;
      setInstallStatus("");
      refreshInstallUi();
    });

    window.addEventListener("appinstalled", () => {
      deferredInstallPromptEvent = null;
      isInstallHelpExpanded = false;
      setInstallStatus("App installed successfully.");
      refreshInstallUi();
    });
  }

  incrementVisitCount();
  initRevenueCat();

  // Wire up "Change Railroad" button
  const changeRailroadBtn = document.getElementById("changeRailroadBtn");
  if (changeRailroadBtn) {
    changeRailroadBtn.addEventListener("click", () => {
      clearFavoriteRailroad();
      showPicker();
    });
  }

  buildPickerButtons();

  // Wire up Map button and modal events
  const nearestBtnEl = document.getElementById("nearestBtn");
  if (nearestBtnEl) {
    nearestBtnEl.addEventListener("click", openNearestModal);
  }
  const nearestCloseBtnEl = document.getElementById("nearestCloseBtn");
  if (nearestCloseBtnEl) {
    nearestCloseBtnEl.addEventListener("click", closeNearestModal);
  }

  const mapBtnEl = document.getElementById("mapBtn");
  if (mapBtnEl) mapBtnEl.addEventListener("click", openMapModal);

  const mapCloseBtnEl = document.getElementById("mapCloseBtn");
  if (mapCloseBtnEl) mapCloseBtnEl.addEventListener("click", closeMapModal);

  const mapResetFilterBtnEl = document.getElementById("mapResetFilterBtn");
  if (mapResetFilterBtnEl) {
    mapResetFilterBtnEl.addEventListener("click", () => {
      clearMapSubdivision();
    });
  }

  const mapClassIISelectEl = document.getElementById("mapClassIISelect");
  if (mapClassIISelectEl) {
    mapClassIISelectEl.addEventListener("change", () => {
      const name = mapClassIISelectEl.value;
      if (name) applyMapFilter({ type: "other", key: name, label: name });
    });
  }

  const mapSubdivisionSearchEl = document.getElementById("mapSubdivisionSearch");
  if (mapSubdivisionSearchEl) {
    mapSubdivisionSearchEl.addEventListener("input", () => {
      const query = mapSubdivisionSearchEl.value.trim().toLowerCase();
      const filtered = allMapSubdivisionNames.filter((n) => n.toLowerCase().includes(query));
      renderMapSubdivisionAutocomplete(filtered);
      updateClearSubdivisionBtn();
    });
    mapSubdivisionSearchEl.addEventListener("blur", () => {
      // Delay hiding so click events on autocomplete items can fire first.
      setTimeout(() => {
        const resultsEl = document.getElementById("mapSubdivisionResults");
        if (resultsEl) {
          resultsEl.hidden = true;
          resultsEl.innerHTML = "";
        }
      }, 200);
    });
    mapSubdivisionSearchEl.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        clearMapSubdivision();
      }
    });
  }

  const mapModalEl = document.getElementById("mapModal");
  if (mapModalEl) {
    mapModalEl.addEventListener("click", (e) => {
      if (e.target === mapModalEl) closeMapModal();
    });
  }

  // Escape key closes the map modal regardless of which element has focus.
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && document.getElementById("nearestModal")?.style.display !== "none") {
      closeNearestModal();
    }

    if (e.key === "Escape" && document.getElementById("mapModal")?.style.display !== "none") {
      closeMapModal();
    }
  });

  const savedFilter = getSavedFavoriteRailroad();
  if (savedFilter) {
    // Returning user — go straight to their railroad
    applyFavoriteAndShowApp(savedFilter);
  } else {
    // First visit — show picker
    showPicker();
  }
}
