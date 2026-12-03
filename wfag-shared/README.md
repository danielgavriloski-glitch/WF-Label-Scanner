# WFAG · Google Drive deployment

The owner selected Google Drive and no dependence on ChatGPT or a separate hosting account. The supported deployment candidate is the Apps Script web app. Google hosts the interface, and the records are ordinary private Drive files created by this script. The Cloudflare adapter is retained as a development/compatibility harness only; do not deploy it for this workflow.

The web app presents a sign-in screen without needing a new Google or ChatGPT account for a recipient. It checks private WFAG credentials on every data request. Each invitation has one use and a fixed role. A colleague sees old and new pickups and can change their status, but cannot read hours. Accounting has read-only hours, PDF/XLSX, and explicitly delivered snapshots. The Android phone has a separate, revocable key that can submit data but cannot read records, issue invites or change privileges. Sync of work hours is off unless the owner explicitly enables it; GPS and existing document attachments are never transferred. It is the access gate, not hiding the URL, that keeps data private.

## Build and test

Run `npm ci && npm test && npm run test:google && npm run build:google` with Node 24+, plus DejaVu Sans (`fonts-dejavu-core` on Debian/Ubuntu). Run the Android checks from the top-level repo. The generated Google project is `dist/apps-script/` (Code.gs, DriveStore.gs, Index.html and appsscript.json) or the Apps Script API JSON payload at `dist/apps-script-project.json`.

## Setup on the owner's Google account

1. Use the owner's existing Google account. Create a dedicated standalone Apps Script project; do not modify unrelated Drive files. Upload the project files through the Apps Script editor or Apps Script API, with separate owner authorization for Apps Script project access when required.
2. Use the included manifest with Advanced Drive v3 and scoped `drive.file` access only (files made by this app). `script.external_request` is used only to read its known file IDs from the official Drive API. Do not grant broader Drive access or add an outbound mail scope without a separate decision.
3. In project Script Properties, set `WFAG_OWNER_KEY_SHA256` to the SHA-256 digest of an independently generated random 32-byte hex login key, `WFAG_SESSION_SECRET` to a different random 32-byte hex secret, and `WFAG_OWNER_LABEL` to the owner display name. Keep the actual key in the owner's password manager; never put either secret in the repository, browser console, shared link, or chat. The raw owner key is needed only on first browser sign-in. No user is able to log in before the key is configured.
4. Deploy as a web app running as the owner. The URL displays a sign-in screen; there must be no Drive folders or files shared publicly. Verify as a signed-out visitor that every record endpoint rejects access, then exercise synthetic owner/colleague/accountant accounts and two simultaneous cargo updates. Verify the generated link, PDF/XLSX downloads and phone sync on actual Android and iOS before importing real records. Test with synthetic records first and dispose of them with an explicit owner action. Do not migrate real work hours without the owner's opt-in after testing.
5. Pair the phone using the verified `script.google.com/macros/s/.../exec` address and a private device code. The Android update has to be signed by the original key and tested in place on a data copy before installing over the original. Never uninstall the original to work around a signature mismatch.
6. Monthly reports are delivered into the authorized accounting view only after approval. The monthly Android notification opens a review and offers two-hour snooze or cancellation. Android may delay an alarm when exact alarms are unavailable. This version does not send external email. Existing reports can also be saved to Drive using the Android file picker. The downloadable reports must only be shared with the approved accountant.

## Limits and handoff

The project source is ready for local checks, not proof of publication. Actual Google deployment requires a signed-in owner session and scope consent. Apps Script quotas apply; validate expected scale (a few colleagues) before switching to a larger deployment. Existing Android records never depend on an internet connection. Keep a periodic offline backup.
