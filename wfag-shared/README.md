# WFAG shared portal · Cloudflare Workers and D1

This release targets the existing Cloudflare service. It does not use Firebase,
Google Drive, ChatGPT sign-in, or GPS. The legacy Apps Script adapter remains in
the source tree for compatibility checks only; it is not a deployment target here.

- `/?pristap=roba`: goods access, create/edit/delete/status, home-screen app.
- `/?pristap=smetkovodstvo`: read-only hours, reports, home-screen app.
- The Android owner APK retains its existing pairing. Goods and hours have
  independent sync settings. Records already on the phone stay there; only
  explicitly shared data syncs. Private native notes, contacts and document
  attachments are not uploaded by goods sync.

Goods are sorted by creation time, not last edit. Age is measured in calendar
days in Europe/Skopje: green 0–6, orange 7–13, red from 14. Actual pickups move
to pickup history and show the recorded time. Legacy rows without evidence of
when they were picked show an unknown pickup date rather than a guessed one.
Tombstones remain in D1 and are mirrored to the paired APK.

## Test before release

With Node 24 and DejaVu fonts, from `wfag-shared`:

```sh
npm ci
npm test
node tests/accounting-report.test.mjs
npm run build
npx playwright install --with-deps chromium
node tests/browser-smoke.cjs
node tests/push-browser.test.mjs
npm install --no-save --package-lock=false miniflare@4.20260730.0
node tests/worker-runtime.test.mjs
```

The workerd test processes all four notifications using an intercepted push provider, never the live service. The Chromium closed-page test simulates delivery and observes the notification call; neither check replaces a physical-device test.

Run `node scripts/ci/test-current-android.mjs` from repo root. Verify the signed
candidate with the original release certificate, then test `adb install -r`
on a disposable emulator over the exact original APK, preserving the app UID,
hours, active and historical goods, attachments, local backup and pairing.
The real phone should not be needed for any of these checks.

## Release gate

1. Test in an isolated Worker backed by a separate D1 database with synthetic
   records and separate VAPID credentials. Use no production secrets or data.
2. On a supported Android browser and on an iPhone home-screen installation,
   enable notifications, close the web app, then exercise all four changes
   from an independent client. Test both directions with a paired test APK.
   Verify that an accountant/revoked session receives no goods notifications.
   See [Web Push checks](GOODS_WEB_PUSH.md).
3. No production deployment until the checks are documented. Before applying
   production migrations, confirm the current Worker deployment, bindings and D1
   Time Travel bookmark, previous bundle for rollback, and migration state.
   The new migrations add tables, a trigger and indexes; they do not rewrite
   existing rows. Preserve the existing origin, login keys, bindings and routes.
   Follow normal Worker version rollback if needed; do not restore D1 to an
   old timestamp blindly because that could discard legitimate intervening writes.

Never commit API tokens, VAPID private keys, APK signing material, user data
or activation codes. This repository's test workflows do not deploy anything.
