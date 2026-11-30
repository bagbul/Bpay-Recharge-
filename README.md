# B Pay (Bagbul Pay v5) · v24

Recharge and bill-payment app (brand: B Pay), with manual fulfilment, UPI + UTR payment and a cashback wallet.
It runs as one Cloudflare Worker with a D1 (SQLite) database bound as `DB`. Live at https://bpay.sites.tab.bot/ (moved from bagbul-pay.sites.tab.bot on 24 Oct 2026)

## Layout
- `src/worker.js`: the server. Routes, security, DB schema and migration, and all the rules.
- `src/public/`: the customer app (`app.main.js`, `i18n.js` Bengali text, `qr.js`, `fb.js`, `app.css`, `index.html`), the service worker `sw.js`, `offline.html`, the manifest and the staff sign-in page.
- `src/brand/`: ONE logo source. `logo.png` (square icon) and `logo-horizontal.svg` (header, receipt, close-day print, offline page). `python3 tools/make-icons.py` makes the 192/512/maskable/apple-touch/favicon icons from `logo.png`.
- `src/admin/`: the admin panel. It is served only to a valid admin session.
- `src/series.js`: mobile number-series data used only to suggest an operator (in-mob-prefix, CC BY 4.0).
- `tools/build.mjs`: bundles everything into ONE module, `site/_worker.js`, so every page goes through the server checks.
- `site/`: the deployable output (`_worker.js` and `tab-site.json`).
- `test/`: the tests (`node --test test/*.test.mjs`), a local dev server and the live test scripts.

## Run
    node tools/build.mjs                 # build site/_worker.js
    node --test test/*.test.mjs          # 67 tests (Node 22+, uses node:sqlite as a D1 stand-in)
    DB_FILE=/tmp/bp.db node test/server.mjs   # local server on http://localhost:8788



## v24 (26 Oct 2026): pre-launch hardening (owner's 6 rules)
- **Mobile is not identity**: password sign-up with a number that already has an account is refused (409, audit `customer.signup.refused`), nothing created/merged/logged in. `customers.mobile_verified` (1 only via phone OTP, which stays off) shows "not verified" in admin. Google + someone else's number → refused or that account's password needed (unchanged `passwordProof()`).
- **Customer lockout**: keys `c:mi:<mobile>|<ip>` (5), `c:i:<ip>` (20), `c:a:<mobile>` (30); 15 min doubling, max 2 h (`CUST_LOCK_MAX_MS`); message says Google still works. Owner password lock unchanged (24 h max). Old v23 keys `c:m:`/`c:ip:` no longer read.
- **Passwords**: customers 10–128, not in `src/common-passwords.js` (~9.1k common 10+ char passwords, NCSC list via SecLists), not containing own mobile, ≥4 distinct chars (`customerPasswordProblem()`); older short passwords still log in (`password_upgrade: true` → app opens Profile). Switch renamed "Allow customer password login" (existing `customer_password_login`).
- **Sessions**: owner/manager/staff (kind admin) 8 h max, 1 h idle — `createSession()` + `loadSession()` (checks `created_at`/`last_seen` on every request, cuts old 365-day rows, audit `session.admin.expired`). Customers keep 365 days sliding. Phone alerts outlive the 8-h session: `push_subs.keep_until` (30 days from that phone's sign-in; logout / log-out-all / password change / password-login-off / staff off / restore remove them). One-time migration gives existing alert phones 30 days.
- **Backups**: `GET /admin/api/backup/full?shareable=1` and `/backup/snapshots/download?shareable=1` = same file without customers' `pass_hash`, `salt`, `pw_iter`, `firebase_uid`; Restore refuses it. Full backup unchanged (keeps hashes for Restore). Backup screen explains where copies live. Tab's weekly job (Sunday 09:00 IST) fetches the full backup with the backup key (Drive upload handled by Tab outside the app).
- **Legal + delete**: `/privacy`, `/terms`, `/refund`, `/delete-account` (+ `delete-account.js`), linked from the login screen and Profile. Customer `GET/POST /api/account/delete-request`, `/cancel`; owner `GET /admin/api/delete-requests`, `POST /admin/api/delete-requests/:id/complete|reject` (owner only; wallet must be ₹0 and nothing pending; anonymises profile, deletes saved numbers/notes/sessions, keeps money records; `customers.deleted_at`, account stays blocked). New table `delete_requests` (in backup/restore/reset). EXT_VERSION 11, additive only.
- Tests: 161 (`test/v24.test.mjs` = 11 new). 9 older tests were updated because the owner replaced their rules (365-day admin sessions, lock across all IPs, 6-char passwords). Phone check: `test/ui-v24.mjs`. Rules document: `docs/server-rules-v24.html`.

## v21 (25 Oct 2026): Talk to Arjun, voice in the video, English-only app, 5-item nav, speed
- **Talk to Arjun** (Home → AI Team card → 💬 Talk to Arjun, also AI → Arjun tab): type, or tap 🎤 (browser speech recognition in the AI language: bn-IN by default, en-IN, hi-IN; without it the app says to use the keyboard mic). Arjun answers from the shop's totals plus the last 10 turns (Gemini; built-in answers without a key). 🔊 reads an answer aloud (phone voice in the AI language), "Auto" reads every answer. History: owner-only table `ai_chat` (last 50 rows, no secrets, in backups).
- Arjun hands work to the team (post/image/video, pending check, report, support drafts → an "Open" button). He can only **propose** three changes: cashback %, offers/promos on/off, the daily AI schedule. A confirm card shows old → new; nothing changes until the owner taps Confirm, which runs the normal owner endpoints with an audit row "… · via AI chat, confirmed by owner". Proposals expire after 30 min. He refuses requests (Done/Reject), wallets, balances, UTRs, customers, staff, passwords, keys and BharatPe, and says where to do it.
- **AI Team master switch** (Home card + AI → Settings): OFF = no agent run, no Gemini call, no AI voice; the built-in Marketing image/video still work. **AI language** (AI → Settings): Bangla (default) / English / Hindi, for Arjun, agents, built-in text, mic and read-aloud. Marketing keeps its own post-language picker (defaults to the AI language); support drafts stay in the customer's language.
- **Marketing video voice**: 🎙️ Record my voice (mic, up to 10 s) or 🤖 AI voice (Gemini TTS `gemini-3.8-flash-tts`, then `-lite-tts` on 429; free tier per ai.google.dev 25 Oct 2026, Bangla + Hindi listed, ~10 a day per model; `POST /admin/api/ai/voice` → WAV), plus optional soft music (WebAudio, off by default). Mixed into the canvas recording (8–12 s, in sync). MP4 (H.264 + AAC) where the browser supports it, else WebM with a note. "⚡ Upto 5% cashback" brief chip; a warning + "Open cashback setting" button when the post claims more % than the current cashback.
- **English only**: the 🌐 switcher and language cards are gone; `i18n.js` / `i18n-admin.js` stay in the repo but are not shipped; stored `lang` columns are kept and ignored.
- **Bottom bar**: owner = Home, Pending, Income, Support, More (Customers is near the top of More; AI is the big Home card). Staff/manager bars unchanged. 64 px + safe area, 26 px icons, 12.5 px labels, active pill.
- **Speed**: script/style URLs carry their content hash (`?v=`) and are cached for a year (admin files privately); 304s on repeat; the service worker serves hashed app files from cache first; the AI section is its own owner-only file `/admin/ai.js` loaded when opened; customer app reads config + me together; owner Home reads /dashboard (Pending: /queue) together with /me; no bn/hi tables. Fast-3G, 360x800 (`test/perf-fast3g.mjs`): owner Home 3.40 s → 2.39 s first open, 3.40 s → 1.40 s repeat (158 KB → 89 KB / 7 KB); Pending 3.39 s → 1.40 s repeat; customer home 3.65 s → 2.39 s first, 1.83 s → 0.84 s repeat (99 KB → 67 KB).
- Tests: 136 (`test/v21.test.mjs` = 11 new, Gemini mocked). Phone check: `test/ui-v21.mjs`. Not tested live: Gemini chat and TTS answers (the test key had no quota), a real phone's mic / speech recognition / MP4+AAC recording.

## v22 (26 Oct 2026): Promo report ("promo hisab")
- **Where**: More → 🎟️ Promo report (2nd item), plus a card at the top of Offers and one on Income. Owner only: `GET /admin/api/promo-report?period=today|7d|30d|all` or `?from=YYYY-MM-DD&to=YYYY-MM-DD`, `GET /admin/api/promo-report/uses?code=X&…` (404 without a session, 403 staff/manager; listed in OWNER_ONLY_ROUTES). The screen code is its own owner-only file `/admin/promo.js`, loaded when opened (hash in the URL, like ai.js). Read-only: no new table, no migration, no writes (the Excel download writes the usual `backup.csv.download` audit row).
- **One card per code**: status (Active / Off / Expired / Deleted), Used = requests with the code marked Done, Customers = distinct customers among them, Volume = their recharge amount, Promo cost, My commission = `requests.earned`, Net = commission − promo cost, cost % of volume, Last used = last Done time. Rejected and pending uses are a grey count and are never in any total. Codes with no use in the period are listed below. Tap a code → its requests (ref, customer as first name + ••••••last 4, amount, cashback, date, status).
- **Totals card**: promo cost in the period, % of promo volume and % of all Done volume, Done uses, customers, promo volume, commission, net, rejected/pending counts.
- **How cost is computed**: B Pay has no price discount; a promo gives wallet cashback at Done. Promo cost of a Done request = the cashback really credited, `MIN(requests.cashback, requests.promo_cashback)` (since v11 a promo request gets only the promo cashback, and the owner may lower it at Done; the MIN only matters for old stacked requests). `promo_uses.amount` is the reserved amount and is not used, because it can be higher than what was paid. Dates (India time): Done by `done_at`, rejected by `updated_at`, pending by `created_at`. Codes are matched by the code text on the request, so a deleted code keeps its history.
- **Export Excel**: `/admin/api/backup/csv/promo_report?<same period>` (the existing CSV mechanism): summary, one row per code, then every use.
- Tests: 140 (`test/v22.test.mjs` = 4 new: access, totals math on fake data incl. a lowered cashback, rejected/pending excluded and the period switch, Excel export, screen wiring). Phone check: `test/ui-v22.mjs`.

## Deploy elsewhere
Any Cloudflare Worker with a D1 binding named `DB` and an R2 bucket bound as `BACKUPS` (weekly backups) works. Without `BACKUPS` everything else runs and the weekly backup screens say file storage is not connected. Upload `site/_worker.js` as the main module with compatibility date 2026-08-01.
On the first request, the server creates or upgrades its tables. It never creates an admin password. Insert your admin row yourself, or use Firebase Google sign-in as bagbulshops@gmail.com.

## Firebase sign-in
Built in: the Firebase web config of the project **bagbul-shops** (`BUILTIN_FIREBASE` in `src/worker.js`) is used whenever the
four Firebase fields in Admin > Login & security are empty. Filling those fields overrides it. The server checks every
Google token itself: RS256 signature against Google's securetoken keys, aud = projectId, iss = https://securetoken.google.com/<projectId>.

Customers: mobile + password (password 6+ characters, lockout after 5 wrong tries) and Google. Sign-up asks name, mobile (unique),
date of birth (age 10–110) and an optional email. A first Google login asks for mobile, name and DOB. If the Google (verified) email
matches an existing mobile + password customer, linking needs that account's password; an email match alone never links.

To set up a different Firebase project:
1. Create a Firebase project at console.firebase.google.com.
2. Add a Web app and copy its config: apiKey, authDomain, projectId, appId. These are not secret.
3. Authentication > Sign-in method: enable Google (choose a support email) and Phone.
4. Authentication > Settings > Authorized domains: add bpay.sites.tab.bot.
5. Phone OTP needs the Blaze (pay-as-you-go) plan, and SMS is charged per message. Then turn on "Phone OTP login" in admin.

No secrets are in this code. No Firebase Admin SDK or service account is used. The server verifies Firebase ID tokens itself.

## v4 (24 Oct 2026)
- Batch 1: WhatsApp templates + send button, provider balance tracker, support tickets, close-day report (Excel + print/PDF).
- Batch 2: English/Bengali switch (saved per customer), "My numbers" (max 10, own only), installable app (manifest, icons, offline page, service worker that caches only static files), promo codes + happy hours / festival offers with server-side limits and a per-request cashback cap.
- Batch 3: staff accounts (Google only, Staff/Manager roles, server-side permission table on every admin route, 8-hour sessions), fraud flags + "Needs attention", customer receipt (canvas, own Done requests only), private customer notes/tags.
- Migrations are additive only: meta `schema_ext` (EXT_VERSION) triggers them. Backup format stays 3, with the new tables added.
- Maintenance key: a build made with `--maint-sha256=<hex>` holds only the SHA-256 of a one-off key and opens `/api/staff/maint*` for setup and live tests. The normal build has none of it (those paths answer 404). This zip's `site/` is the normal build.
- Change the logo: replace `src/brand/logo.png` + `src/brand/logo-horizontal.svg`, run `python3 tools/make-icons.py`, then `node tools/build.mjs`.

## v5 (25 Oct 2026): weekly backups + backup key for Tab
- Weekly snapshots in R2 (`BACKUPS`, prefix `weekly/`), same JSON as "Download full backup". Lazy trigger: any request that reaches the database checks (in `ctx.waitUntil`) whether the last snapshot is older than 7 days; a D1 lock row (`backup_state` k='lock', 5-min expiry) makes it one writer. Failures are audit-logged and retried after 1 hour. Newest 8 kept. Names: `bpay-backup-YYYY-MM-DD-HHMM-xxxxxx.json` (Asia/Kolkata).
- Admin → Backup → Weekly backups (owner only): list, Download, Restore (existing restore path, type RESTORE), Make backup now.
- Backup-only key: `GET /api/backup-export` with `Authorization: Bearer bpk_…`. Only its SHA-256 is stored (`backup_state`), constant-time compare, 10/h per IP + 30/h total, every use audit-logged with IP. Returns the newest snapshot (a fresh one if the newest is older than 1 day). Admin → Login & security → Backup key for Tab: status, Turn off, Make new key (shown once).
- `backup_state` is additive and outside backup, restore and reset. Snapshots are never inside a backup; Reset does not delete them.

## v6 (25 Oct 2026): My Lapu commission + My income
- Provider balance → "My Lapu commission (what I get)": Jio, Airtel, Vi, BSNL (+ other enabled mobile operators). Edits the SAME `operators.commission` / `comm_type` as Services & rates through `POST /admin/api/provider/commission` (owner only, default deny for staff/manager; % 0–100, flat ₹0–max amount; one audit row `operator.commission` per changed operator). Customer cashback is not on this card.
- Income → "My income" card at the top (Today / This week / This month / Custom, IST): recharges done, commission (+), customer cashback incl. offer/promo (−), other income (+, when any), expenses (−), NET. Same stored numbers as Close day (`incomeReport`); per-operator commission below. Provider balance shows a small Today / This month net summary.

## v7 (25 Oct 2026): Download app for customers
- `GET /download/B-Pay.apk`: public, no login, no database. The signed APK (`src/download/B-Pay.apk`, byte-identical to B-Pay-v1.0.apk) is copied by the build to `site/apk/B-Pay-v1.0.apk` (a static file under the `ASSETS` binding) and handed out with `application/vnd.android.package-archive` and `attachment; filename="B-Pay.apk"`.
- Customer Profile → "Download app" card (English/Bengali): Android/desktop get the APK button + 3 install steps (and "Or install without download" when the browser offers the PWA install); iPhone gets Safari → Share → Add to Home Screen; inside the installed app (TWA referrer, standalone display mode) it shows "✓ App installed". Login page footer: "Get the Android app" (hidden on iPhone and inside the app).
- To ship a new APK: replace `src/download/B-Pay.apk` and rebuild. The service worker never caches `/download/` or `/apk/`.

## v8 (25 Oct 2026): "Remember this phone" + mobile number after Google login
- /staff-login: "Remember this phone (30 days)" checkbox for the password and the Google owner login. Ticked: that one session gets a 30-day max AND 30-day idle limit, cookie Max-Age 30 days, `sess.remembered=1`. Unticked: 8 h / 1 h as before. Staff/Manager sessions ignore it (8 h). Login audit rows carry `remembered: true|false`.
- Admin → Login & security → "Signed-in devices" (owner only): active owner sessions (device user-agent, last seen, remembered yes/no) and "Log out all devices" (`POST /admin/api/sessions/logout-all`): deletes every admin + staff session except the current one; audit `admin.sessions.logout_all`.
- Customers with no mobile number (older Google sign-ins) see "Add your mobile number" (English/Bengali) first. Server: every customer API except `GET /api/me`, `POST /api/profile/mobile` and logout answers 403 `{need_mobile:true}`. `POST /api/profile/mobile` validates a 10-digit number starting 6–9, refuses a number used by another customer (409, never merges), writes the existing `customers.mobile` (so backup/restore/Excel carry it), audit `customer.mobile.set` / `customer.mobile.refused`, 10 tries/hour. No OTP.
- Additive migration: `sess.remembered`, `sess.last_seen` (EXT_VERSION 5).

## v13 (25 Oct 2026): Android app v1.1 + "Fix alert settings"
- /download/B-Pay.apk is now app v1.1 (versionCode 2, same signing key; served from site/apk/B-Pay-v1.1.apk). Notification delegation on: web pushes are shown by the B Pay app itself on its HIGH "Requests" channel (sound + vibration). First launch asks: notifications -> battery "don't optimise" -> alert sound. The app opens "/?bpay_app=2" so pages know they run inside v1.1+.
- Admin -> Pending: "Fix alert settings" card (EN + BN). Inside app v1.1 the button opens intent://settings?from=web#Intent;scheme=bpay;package=com.bagbulshops.bpay (fallback: the APK download); in a browser it shows a short phone-Settings guide plus the app download line.
- sw.js push: silent:false and a monochrome badge (/badge-96.png). #ptest[hidden] now really hides "Send test alert" (the .btn display rule was overriding hidden).

## v13: BharatPe auto-check (25 Oct 2026)
- Admin → Settings → "BharatPe auto-check" (owner only): Merchant ID, write-only token (only "saved · …last4" is ever shown), ON/OFF (default OFF), Test (OK / Expired or invalid / Error + count). Help text in English + Bengali.
- Stored in `settings` as `bharatpe_*` keys, all in HIDDEN_SETTINGS: never in any API response, backup, Excel or maintenance dump; restore leaves them as they are. Audit rows: bharatpe.save / .toggle / .test / .token_expired / .error, never with the token.
- When ON, each submitted UTR (recharge or add-money) is checked in the background against `payments-tesseract.bharatpe.in/api/v1/merchant/transactions` (IST today-2..today): same bankReferenceNo, same amount to the paisa (recharge: the UPI part `pay_amount`), status SUCCESS, type PAYMENT_RECV, ≤48 h old. Results in the additive table `bp_checks`.
- Recharge match = "Payment verified ✓ auto (BharatPe)" only; Done stays manual (cashback only at Done). Add-money match = the owner's Approve path (`approveTopup`), audit note "auto-approved by BharatPe check"; blocked customers are left for the owner.
- No match = pending as before ("BharatPe: not found yet"); opening Pending re-checks UTRs under 15 min old, once a minute, at most 2 re-checks. 401/403 = token expired: recorded once, one owner push per 6 h, no more calls until a new token is saved or Test passes. Errors / 6 s timeout = manual, silently. Limits: 1 call / 20 s per item, 60 calls / hour.
- Tests: test/v13.test.mjs (BharatPe mocked). Screenshot script: test/ui-v13b.mjs.

## v14 (2026-10-25): alerts card
- Pending shows "Fix alert settings" only when something is wrong (`alertsNeedFix`: permission not granted, not in the B Pay app v1.1+, or bell ON without a working push subscription). The full card and "Send test alert" (owner) live in Admin > Settings > Alerts. Tests: test/v14.test.mjs (98 total).

## v15 (25 Oct 2026): language switcher — English (default) / বাংলা / हिंदी
- One translation table: `src/public/i18n.js` (customer app, login/signup, wallet, staff sign-in, server errors and toasts) and
  `src/admin/i18n-admin.js` (admin screens). Format: `"English text as in the code": [Bengali, Hindi]` — English is the key.
  `{0}`, `{1}` stand for numbers, ₹ amounts, dates and times, which are never translated. `BP_I18N.P` = 8 patterns for texts
  with a name or promo code inside. 1,394 keys; every key has bn + hi (test/v15.test.mjs checks it).
- Engine + switcher: `src/public/lang.js` (bundled into app.js, staff.js, admin/admin.js, admin/pw.js by tools/build.mjs). It swaps
  every text node, placeholder, title, aria-label and confirm/alert text as it appears; `data-noi18n` marks things never touched
  (names, numbers typed by people). Unknown text stays English, so nothing breaks if a key is missing. "A · B · C" texts are
  translated part by part.
- Switcher: "🌐 EN" button (opens English / বাংলা / हिंदी) in the customer header, on login/signup, in the admin header and on
  /staff-login; a 3-button Language card in customer Profile and admin More.
- Default English on first visit, no auto-detect (the old navigator.language check is gone). Saved per device (localStorage
  `bp_lang`) and per account: customers.lang (existing column, now en/bn/hi), staff.lang (new, additive, EXT_VERSION 8), owner =
  settings `admin_lang`. A choice made on the login screen in the last 15 min is saved to the account at login; otherwise the
  account's language is used on any phone. customers and staff rows (with lang) and settings are in backup/restore as before.
- Server: `POST /api/lang` and `POST /admin/api/lang` (any admin role; added to STAFF_ROUTES) accept en/bn/hi. Phone alerts
  (new request, add-money UTR, BharatPe token, test alert) are sent in each phone user's language (`PUSH_T` in worker.js);
  keys, encryption and delivery are unchanged.
- English source cleaned: the mixed "English / বাংলা" admin lines and the Banglish customer lines (e.g. "Recharge hoye gele…")
  are now plain English, translated by the table. The BharatPe token help is written whole in each language.
- Fonts: system fonts plus "Noto Sans Bengali", "Noto Sans Devanagari" (built into Android, so the APK/TWA renders both); a bit more
  line height and word wrapping for bn/hi. Checked at 390×844: no sideways overflow.
- Kept as-is in every language: numbers, ₹ amounts, operator names (JIO, Airtel, Vi, BSNL), UTR, UPI, B Pay, OTP, brand names.
- NOT translated (on purpose): Excel/CSV column headers, audit-log details, WhatsApp message templates, and anything the owner types
  (offers, announcement, plan descriptions, renamed services, reject reasons typed by hand); offline.html; month names in dates
  (e.g. "25 Oct").
- To add or fix a translation: edit the line in i18n.js / i18n-admin.js, run `npm test`. New English text in the code needs a new
  line (it shows in English until then). Coverage check: `node test/i18n-crawl.mjs <base> bn out.json <admin-pw>` lists any
  English left on screen.
- Unsure / please check with a native speaker:
  - Short status words: Done = "হয়ে গেছে" / "हो गया", Pending = "অপেক্ষায়" / "पेंडिंग", Rejected = "বাতিল" / "रिजेक्ट".
  - Admin sentences that the code builds from pieces around amounts or emails (e.g. "Pay ₹X with UPI", "Commission earned must
    be a number between … and …", "Sign in with Google as … to change this") may read slightly unnatural in bn/hi.
  - "Close day" (দিন ক্লোজ করুন / दिन क्लोज़ करें), the "Watch" tag (নজরে রাখা / नज़र में), "Lapu commission" wording.
- Tests: test/v15.test.mjs (7 tests; 105 total). Screenshots: test/i18n-home-shots.mjs, test/i18n-flow.mjs, test/i18n-admin-shot.mjs.

## v16 (25 Oct 2026): language menu fix for the Android app
- Bagbul tapped "🌐 EN" in the admin header inside the app and nothing opened. Desktop/emulated Chrome opened it fine, so the
  switcher was made independent of everything a real phone can do differently: listeners on window in the CAPTURE phase (no page
  code can stop them), a finger tap acts on lift (pointerup; touchend on old browsers) as well as on click, the click of the same
  tap is swallowed (so one tap never opens and closes, and never lands on what was under the menu), the menu carries its own
  inline position/z-index/colours (shows even with an old cached stylesheet), sits inside the screen (above the button if no
  room), and `touch-action: manipulation` on the language buttons. Same code for customer header, login, admin header,
  /staff-login and the 3-button cards.
- Service worker cache renamed `bpay-static-v16-<hash>` so the installed app drops its old cache.
- Tests: test/v16.test.mjs (4; 109 total). Phone-emulation check: `node test/ui-v16-lang.mjs <base> <admin-pw> [shot.png]`
  (customer login + header, /staff-login, admin header, admin More card); live: `node test/live-v16-lang.mjs`; test/adv.mjs
  checks the menu still opens with a page-level stopPropagation and with no stylesheet.

## v17 (25 Oct 2026): dashboard tiles open their detail
- Admin → Home: every tile is a real link (`<a class="stat tap" href data-go>`) with a › chevron, a pressed state and cursor:pointer.
  Pending now → Pending · Commission earned → today's Done requests with the commission per request, total, cashback and profit
  (+ "Open Income report") · Cashback given → cashback per Done request (customer, request, operator, date), newest first, total ·
  Volume today → today's Done requests with the total (the tile counts Done volume) · Customers → Customers · Wallet credit owed →
  customers with wallet credit, biggest first, total · On hold → customers with money on hold, total · Rejected today → today's
  rejected requests (+ All requests) · Net income today (the green box) → Income. The three money lists have Today / Last 7 days /
  Last 30 days. Every row opens the existing request / customer sheet.
- Screen: `viewStat` at `#/stat?k=…&days=…` in admin.js (owner only, like the dashboard).
- Taps: same scheme as the v16 language menu — capture-phase listeners on window, act on finger lift unless the finger moved (a
  scroll), the click of the same tap swallowed (so it never lands on the next screen), plain click still works, and the tile is
  also a plain link if all of that fails.
- API: `GET /admin/api/stats/detail?k=volume|commission|cashback|rejected|wallet|hold&days=1|7|30` — read-only, owner only (in
  OWNER_ONLY_ROUTES, not in STAFF_ROUTES: staff/manager 403; no admin session 404 like every /admin/api route). Totals use the
  same queries as /dashboard, so a detail total always equals its tile. Lists are capped at 200 rows (totals are not).
- No migration. New labels: 19 lines in i18n-admin.js (en/bn/hi).
- Tests: test/v17.test.mjs (4; 113 total). Phone check: `node test/ui-v17-tiles.mjs <base> <admin-pw> [home.png] [commission.png]`.

## v18 (25 Oct 2026): Home first, Pending second
- Admin bottom bar (and the side menu on a wide screen): Home, Pending, Income, Support, Customers, More (was Pending, Home, ...).
  The owner now opens on Home (Dashboard) after login and on app open. Staff and managers cannot see Home, so their bar is unchanged
  and they still open on Pending. Any hash link (#/pending, #/settings, #/stat?k=...) still opens its own screen.
- A new-request phone alert now links to `/admin#/pending` (server push and the in-page notification), so tapping it opens Pending
  even though the app opens on Home. If the app is already open, the service worker posts `{type:'bp-nav', hash}` to it and the page
  goes to that screen (also used by the add-money alert → More and the BharatPe alert → Settings). The queue is read once right after
  opening on Home so new-request sounds start at once, as before.
- No server logic, security, session, wallet, UTR, BharatPe, push-key or backup change. No migration.
- Tests: test/v18.test.mjs (3; 116 total); test/v12 now expects the new-request alert url `/admin#/pending`.
  Phone check: `node test/ui-v18-nav.mjs <base> <admin-pw> [shot.png]`.

## v19 (25 Oct 2026): "My Lapu commission" impossible to miss
- Bagbul could not find where to set the commission he gets from Lapu. It already existed (the "My Lapu commission (what I get)"
  card on Provider balance; the same per-operator "My commission" as Services & rates). Now it has its own screen `#/lapu`
  (`viewLapu`, owner only, title "My Lapu commission") with the same card and the same API (`GET /admin/api/provider`,
  `POST /admin/api/provider/commission`). No calculation, server or API change.
- Ways in: More → first item "💰 My Lapu commission" (highlighted green); Settings → first card (green, owner only); Home → green
  "💰 My Lapu commission" card right under the tiles; Income → Provider balance tile (now also a robust data-go tap) → the card is
  now right under Set balance / Top up (was below Settings). The side menu on a wide screen lists it too.
- The card: one row per operator (JIO, Airtel, Vi, BSNL + any others) with a value box, % / ₹ flat, one "Save commission" button,
  and the help line "How much % commission do I get from Lapu? (Lapu theke ami koto % commission pai)" (bn/hi in their own script).
- Taps: the More items, the shortcuts and the Provider balance tile carry `data-go` (v17 capture-phase tap scheme) and
  `touch-action: manipulation`. The service worker never caches /admin, so its cache name was not changed (v16 test pins it).
- New labels: 7 lines in i18n-admin.js (en/bn/hi). Tests: test/v19.test.mjs (2; 118 total).
  Phone check: `node test/ui-v19-lapu.mjs <base> <admin-pw> [more.png] [card.png]` (local admin password must be 12+ chars).

## v20 (25 Oct 2026): 🤖 AI Team (owner only)
- Bottom bar (owner): Home, Pending, **AI**, Income, Support, Customers, More (7 tabs, short labels; staff/managers unchanged, they never
  see AI). The AI section has its own tabs: Team (`#/ai`), Marketing (`#/aimkt`), Support drafts (`#/aisupport`), AI settings (`#/aiset`).
  Shortcuts: More → 2nd item "🤖 AI Team", Home → purple "AI Team" card, Settings → "AI brain (Gemini)" card (opens `#/aiset`).
- Team screen (reel style, dark): CEO card on top (Arjun · CEO: briefing, ⚠ warnings, 3 suggested actions, the team's status), then a
  2-column grid: Mitali · Accounts (Report), Sourav · Operations (Pending), Priya · Support, Rana · Marketing. Each card: avatar, name,
  role, status chip (Idle / Working / Done · time), output preview, Run + View (sheet with the full output).
- Agents (server, `aiRunAgent` in worker.js): CEO = today + 7-day numbers (same queries as /dashboard: volume, commission, cashback,
  profit, pending, pending > N min, rejected, provider balance, new customers, wallet owed, open tickets) + the other agents' latest
  lines → summary, 3 actions, warnings. Report = end-of-day numbers. Pending = requests pending more than N min (default 10) + a
  reminder text. Support = one reply draft per open ticket (max 5) in the customer's language; NEVER sent: "Use this reply" opens the
  ticket and fills the existing reply box (#tr); the owner taps Send. Marketing = caption + hashtags + image texts in bn/en/hi from a
  brief (offer text, optional ₹ amount / operator) or the active offers.
- Without a key (or at the cap, or when Google answers 429 / an error) every agent still answers with built-in text (en/bn/hi), and
  the screen says why ("Free limit reached, try later. Built-in text used.").
- Gemini: `POST https://generativelanguage.googleapis.com/v1beta/models/<model>:generateContent`, key in the `x-goog-api-key` header
  (never in a URL or log), server-side only. Models (ai.google.dev, read 25 Oct 2026; all "Free of charge" on the free tier):
  gemini-3.8-flash (default), gemini-3.6-flash, gemini-3.5-flash-lite, gemini-flash-latest (also the automatic fallback if the chosen
  model answers 404). Image generation (Nano Banana) and Veo video are NOT on the free tier, so the image and video are drawn in the
  browser. Free-tier limits are per Google project and shown in AI Studio; RPD resets at midnight Pacific. Our own cap: AI calls per
  IST day (default 50, `rate` rows `ai:day:<date>`), counted before each call. Short prompts; JSON answers where structured.
- Privacy: Gemini gets only totals and ticket text. Ticket text is masked first (`aiMask`: a mobile number → 98xxxxxx53, any other run of
  7+ digits such as a UTR → [number], emails → [email]); no customer names, mobile numbers, UTRs, passwords or tokens. The screen shows
  "Free Gemini plan: Google may see the text sent to AI (totals and ticket text)."
- Read-only: agents write only their own `ai_runs` rows, an `ai.run` audit row and the cap counter. They never change requests,
  wallets, UTRs, customers, tickets or settings (test: v20 "read-only").
- Settings (AI settings tab): Gemini key (write-only, "saved · …last4", Test → OK / Invalid key / Free limit reached / …, Remove),
  model, AI calls per day, Pending minutes, "Daily CEO + Report" toggle; help in en/bn/hi (aistudio.google.com → sign in → Get API key →
  Create API key → copy → paste). Facebook / Instagram auto-post (OFF by default): Page ID, Page access token, Instagram business ID —
  all write-only. Keys `ai_*` / `meta_*` are in HIDDEN_SETTINGS: never in any API response, backup, Excel, restore or maintenance dump;
  restore keeps the saved values; audit rows never carry them.
- Schedule: this hosting has no cron triggers, so the daily runs are lazy: with the toggle ON and a key saved, the first admin open after
  8 AM IST runs the CEO once that day, after 9 PM IST the Report (background, `ctx.waitUntil`, one per day by a `rate` lock).
- Marketing screen: brief → ✨ Write post → caption (editable) + Copy caption; square 1080×1080 JPEG image drawn on a canvas (logo,
  brand colours, big text, small text, ₹ / % badge, button text, phone + site; all editable) → Download image / Share; 8-second video
  (square 1080×1080 or vertical 1080×1920) recorded with canvas + MediaRecorder (MP4/H.264 when the browser can, else WebM) →
  Download video / Share. Share = Web Share API with the file (Android: pick Facebook, Instagram, WhatsApp); the caption is copied first
  because Instagram drops shared text.
- Auto-post (only when ON): the image/video is uploaded (`POST /admin/api/ai/media`, raw body, owner only) to R2 (BACKUPS bucket, prefix
  `aimedia/`, 32-hex random name, deleted after 14 days) and served publicly at `/m/<key>.<ext>`; Facebook Page photo/video via Graph
  v26.0 (`/{page}/photos`, `/{page}/videos`); Instagram via the content-publishing API (`/{ig}/media` → `/{ig}/media_publish`; JPEG
  photos, MP4 Reels with a status poll). Token in the POST body, never in a URL. Untested against the real Graph API (no Page/token).
- APIs (all owner only: not in STAFF_ROUTES → staff/manager 403; no session 404): GET/POST /admin/api/ai/settings, POST /ai/test,
  POST /ai/meta, GET /ai/team, POST /ai/run {agent, lang, brief, amount, operator}, POST /ai/media, POST /ai/social/fb|ig|ig-publish.
- Taps: AI buttons carry `data-act` and go through the v17 capture-phase finger-tap scheme (`goOf` now matches `[data-go],[data-act]`).
- Migration (additive, EXT_VERSION 9): tables `ai_runs`, `ai_media` (not in backup/restore). No change to sessions, wallet, UTR,
  BharatPe, push, backup or the admin password.
- Tests: test/v20.test.mjs (7; 125 total; Gemini and Graph mocked); v18 nav test now expects AI third. Phone check with mocked AI:
  `AI_MOCK=1 DB_FILE=/tmp/x.db PORT=8820 node test/server.mjs` then `node test/ui-v20-ai.mjs <base> <admin-pw> team.png marketing.png out`.
- NOT tested live: real Gemini calls (no key yet) and real Facebook/Instagram posting (no Page/token yet).

## v23 (26 Oct 2026): security audit fixes (no feature change)
Adversarial audit of v22 (code + local isolated copy + read-only live checks). Full private report: `/home/user/tab/tasks/ce3dcaa5-860e-4edd-8c9a-c89adbb172bc/audit/security-report.md`.
- **AI Confirm uses today's values** (Medium): a Talk-to-Arjun offer/promo card used to store the WHOLE promo/offer row and write it back on Confirm (up to 30 min later), so a value, limit or date the owner changed in between was silently put back (seen: 50% → owner set 5% → Confirm restored 50%). Confirm now re-reads the row and changes only ON/OFF (`aiHappyBody` / `aiPromoBody` / `aiOfferBody`, `AI_REFRESH`). Each step is re-checked at Confirm: offers/promos must still exist (a deleted one is not re-created), cashback must be a % within Arjun's 0–20% on an existing mobile operator, the schedule step is a true/false only. A forged or restored chat card cannot create a promo, add an operator or touch anything else.
- **"-5% cashback"** is no longer read as 5% (Low).
- **JSON only** (Low): request bodies must have the type `application/json` itself; `text/plain; x=application/json` (a type a cross-site form/fetch can send without a preflight) is refused with 415. SameSite=Lax + the Origin check already blocked cross-site writes; this is a third layer.
- **Microphone on admin pages** (functional bug from v21): every page sent `Permissions-Policy: microphone=()`, which made the browser refuse 🎤 Talk to Arjun and 🎙️ Record my voice. Admin pages (served only to a signed-in admin) now send `microphone=(self)`; customer pages, APIs and files keep `microphone=()`.
- Unchanged by design (kept by an existing test): Excel cells starting with = + - @ get a leading `'` (formula guard), so negative amounts show as text like `'-22.99`.
- Tests: 150 (`test/v23sec.test.mjs` = 10 new: 5 for the fixes, which fail on v22, and 5 adversarial regressions: route matrix, secret leak scan, money races, bad values, cross-site writes). Browser checks: `test/sec-xss-ui.mjs` (+ `sec-xss-server.mjs`, stored XSS in 30 field/screen pairs, 0 injected), `test/sec-mic-ui.mjs`.
