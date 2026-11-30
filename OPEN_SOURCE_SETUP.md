# B Pay — Open Source Setup (read before pushing to GitHub)

This repo is the v24 source of B Pay (Bagbul Pay), a recharge and
bill-payment app. It runs as ONE Cloudflare Worker with a D1 database
(bound as `DB`) and an R2 bucket (bound as `BACKUPS`).

## IMPORTANT: GitHub Pages CANNOT run this app

GitHub Pages only serves static files. It has no server, no database.
So:
- GitHub = code hosting (open source repo) — YES, this is the right place.
- GitHub Pages = live site for the FULL app (login, wallet, recharge,
  admin) — NO. Those need the Worker + D1 + R2.
- GitHub Pages can only show a static front page / demo. Login and
  payments will not work there.

Free live hosting for the full app: Cloudflare Workers free tier
(Worker + D1 + R2), or Tab — the current live site
https://bpay.sites.tab.bot/ already runs this way.

## Before you push — change these 3 things

1. `src/worker.js` line 11 — `ADMIN_EMAIL`
   Currently `bagbulshops@gmail.com`. Anyone who deploys this code
   must put their OWN admin Gmail here, otherwise only that email
   can become admin.
2. `src/worker.js` — `BUILTIN_FIREBASE`
   The Firebase web config for project `bagbul-shops` is built in.
   Firebase web config is public by design (not a secret key), but
   for your own fork, replace it with your own Firebase project,
   or leave it empty and set Firebase in Admin > Login & security.
   Also restrict Authorized Domains in Firebase Console.
3. Contact email in `src/public/privacy.html`, `terms.html`,
   `refund.html`, `delete-account.html`
   Currently `bagbulshops@gmail.com`. Change to your own support email.

## What is NOT in this repo (on purpose)

- No database file, no customer data, no backup file.
- No provider / Razorpay / AI secret keys — those live only in the
  live database `settings` table, never in code.
- No `site/` build output — rebuild it with `node tools/build.mjs`.
- No `B-Pay.apk` — put APKs in a GitHub Release, not in the repo.

## Run locally

```
node tools/build.mjs
node --test test/*.test.mjs
DB_FILE=/tmp/bp.db node test/server.mjs   # http://localhost:8788
```

## Deploy (Cloudflare)

Build first (`node tools/build.mjs`), then deploy `site/_worker.js`
as a Worker with bindings: D1 `DB`, R2 `BACKUPS`.
On first request the server creates/upgrades its tables. It never
creates an admin password — insert your admin row yourself, or use
Firebase Google sign-in as your ADMIN_EMAIL.

## License

MIT — see LICENSE. Copyright (c) 2026 Bagbul Mondal.
If you want a different license (GPL, Apache 2.0), replace LICENSE.
