# WFAG 3.7.8 — accounting and goods

## Requested behavior

Use the existing Cloudflare Worker `wfag-access-pilot` and its existing database and secrets. No Google Drive or Firebase service is used. GPS remains disabled.

The two installable web apps have independent remembered access codes:

- `/?pristap=smetkovodstvo`: all synchronized working-hour history and reports, read-only. Monthly, date-range, annual and all-history views; the three Android report categories; PDF, numeric Excel and safe CSV. No goods access.
- `/?pristap=roba`: create goods, change pickup status, delete goods and view active/history records. No working-hour or accounting access.

The owner APK retains its local records and offline behavior. Its two sharing switches are independent. Copying a role code explicitly enables that role's synchronization. Existing activation and saved codes survive the update. Copying an already saved code does not generate a new one. Server-issued additional codes preserve earlier codes.

## Data consistency

The phone exports the values from its loaded `Core`, `v12-core` and `simple-hours` calculations. The web app does not independently reconstruct shifts. Canonical fields include signed overtime components, holiday work, paid absences, pauses, travel, complete notes, planned days and annual leave balances.

History is uploaded as a versioned snapshot. Chunks are staged and validated; the database publishes all rows and metadata in one transaction. An interrupted upload leaves the last complete report intact. Out-of-order and stale transfers cannot replace a newer snapshot. A stale response pauses automatic hours replacement until the owner explicitly requests synchronization. Goods continue independently.

The new APK verifies server capabilities before uploading. An older live Worker cannot silently accept part of a new snapshot. The portal displays source and synchronization times. Offline edits appear online after a successful synchronization; this is not a promise of live updates while the owner phone is offline or its app is closed.

Goods synchronize in both directions using server revisions. Tombstones prevent deleted items from returning. Native documents, warehouse visits, package counters, private notes and original history are retained. Conflicting edits keep provenance and show a visible notice. Documents can be attached to a web-picked shipment through an explicit Documents action.

Previously exported local PDF/Excel files are not automatically uploaded. The portal regenerates equivalent reports from the shared records; earlier explicitly sent snapshots remain immutable. Unrelated documents and GPS coordinates are excluded from uploads.

## Verification

Local checks passed before committing:

- Current Android regression runner, including work-hour calculations, no-GPS behavior, backup-compatible data, goods reconciliation, independent synchronization and concurrent-edit cases.
- API authorization, isolated role sessions, preservation of access codes, atomic snapshots, injected database rollback/retry, stale revisions, goods tombstones and immutable report snapshots.
- Report parity against the actual Android calculation modules for monthly, arbitrary-period, annual and all-history ranges.
- Three real generated PDF categories with Cyrillic and long-note preservation; numeric Excel and safe CSV.
- Compiled Cloudflare client and Worker bundles.

Run `node scripts/ci/test-current-android.mjs` from the root. Four historical GPS-mode tests remain in the repository but are outside this release: `battery-stops`, `gps-performance`, `route-day-browser` and `workday-integration`. They require features deliberately removed before 3.7.7 and also fail unchanged on the GitHub base commit. Current no-GPS behavior has its own regression check; pure historical-data tests still run.

The GitHub workflow additionally installs Chromium, runs synthetic browser checks for both web apps and downloads, compiles/lints Android, and runs the native backup tests. Consult the actual workflow run for those outcomes; successful local JavaScript tests do not prove a compiled or signed APK.

### Observed CI result on the first implementation commit

GitHub run `47446364824`, commit `b65766aaab0e4d5fb6601196c81af9e429c99129`, passed the Android JavaScript checks, API/report checks, Chromium browser/download checks, and Android standalone/debug compilation and lint. It confirmed that no original standalone signing key is configured. The native backup test then stopped on attachment fixture registration; this result must remain visible until the corrective run passes. No signed update or live Cloudflare deployment resulted from that run.

## Upgrade identity and signing

Exact existing baseline:

- Package: `mk.workfashion.personal.standalone`
- Version: `3.7.7-standalone`, versionCode `37`
- APK SHA-256: `b02d6208612406b965547bf2ca8b002d49e6dfe0647f1c111aa1d7bfdbee2844`
- Certificate SHA-256: `136ddc0d3bca48b92588c1badba2da0b301667085341c736e6a082e46b4103ca`

The new standalone variant is `3.7.8-standalone`, versionCode `38`, with the same package. The original private signing key is not in the supplied archive or this repository. Never replace it with the older `.stable` key or a newly generated key.

`WFAG_STANDALONE_SIGNING_BUNDLE` is the secure CI route. The workflow verifies the public certificate before using any key. An incompatible legacy `WFAG_SIGNING_BUNDLE` is ignored; a wrong dedicated standalone bundle fails closed. Private keys and passwords must never be put in an issue, chat message, commit or artifact.

Only a candidate that passes the original-certificate check and a real emulator `adb install -r` from the pinned 3.7.7 fixture is published as a signed update artifact. That test verifies synthetic state, backup, attachment, access preferences and application UID preservation. Without the original signer, the workflow exposes an explicitly UNSIGNED compilation only. Never give that file to the user as an installable update.

Do not uninstall the existing app, clear app data, delete the original backup or sign with a replacement certificate.

## Deployment on the existing Cloudflare account

The workflow compiles the portal; it does not deploy production.

1. Verify the existing Worker and its `DB` binding in the current account. Reuse its exact D1 database ID, bindings, variables and secrets. `wrangler.example.json` deliberately contains a database placeholder and is not a production configuration.
2. Verify an existing backup/recovery point before production changes. No real user records are included in synthetic tests or build artifacts.
3. Apply the additive migration `0005_accounting_snapshots.sql` to that existing database before deploying the new Worker. Keep migrations 0001–0004 and their data intact. Do not create a replacement database or rotate credentials.
4. Deploy the built Worker and static assets to the existing `wfag-access-pilot` service.
5. Verify the two role apps, server capability response and a deliberately authorized owner synchronization. Do not copy actual records for testing or contact third parties without authorization.

Production deployment, actual phone installation and synchronization of real records require their own observed results. They must not be inferred from the local checks or CI build.
