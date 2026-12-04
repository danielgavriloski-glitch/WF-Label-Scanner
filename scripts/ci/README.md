# WFAG standalone release verification

The workflow builds **3.7.8-standalone**, package
`mk.workfashion.personal.standalone`, versionCode **38**. It runs the attendance,
sharing and Cloudflare report checks, builds the Cloudflare Worker and client,
and compiles and lints the Android standalone variant. It does not deploy the
portal or read production records.

## Preserve the original signer

The only accepted signing certificate has SHA-256:

`136ddc0d3bca48b92588c1badba2da0b301667085341c736e6a082e46b4103ca`

The owner of the original secure signing environment can configure the GitHub
Actions secret `WFAG_STANDALONE_SIGNING_BUNDLE`. Its value is a base64 ZIP of the
**existing** standalone keystore and Java properties file:

- `signing/signing.properties`
- `signing/<the basename referenced by storeFile>`

The properties are the existing `storeFile`, `storePassword`, `keyAlias` and
`keyPassword`. Keep the private bundle, key and passwords in the secure signing
environment or secret manager; do not put them in Git, chat, logs or artifacts.
Do not create a replacement key.

`prepare-standalone-signing.py` exports only the public certificate to memory,
checks its fingerprint and then restores the selected files with restricted
permissions. It never extracts arbitrary ZIP paths. A dedicated secret that
does not verify stops the build. The older `WFAG_SIGNING_BUNDLE` can be used only
when its certificate passes the same exact check. An absent or incompatible
legacy key produces **unsigned compilation only**, clearly labelled and kept
separate from installable APK artifacts.

## Actual update and data retention check

`tests/fixtures/WFAG_3.7.7.apk.b64` contains the exact original baseline in base64 so it can be transferred through the text-only GitHub connector. CI decodes it to `WFAG_3.7.7.apk` and pins the decoded SHA-256:

`b02d6208612406b965547bf2ca8b002d49e6dfe0647f1c111aa1d7bfdbee2844`

With the original signer available, CI signs the new application and a minimal
instrumentation harness. Before installation it checks the baseline bytes,
both application IDs and versions, the original certificate, ZIP alignment,
absence of GPS permissions and the harness certificate.

An Android API 35 emulator then installs 3.7.7. The same-signer harness writes
synthetic state, a safety backup, an attachment and shared access preferences.
CI installs 3.7.8 with `adb install -r`, without uninstalling or clearing data,
and checks the exact bytes, manual start time, preferences and application UID.
Only a successful check allows the signed update artifact to be uploaded.

The separate existing debug instrumentation verifies JSON and ZIP backup restore,
manual corrections and native persistence. When the original signer is missing,
this debug test still runs, but the report explicitly says the real signed
upgrade test did not run. Debug backup verification alone is not evidence of
signature compatibility or an install-over upgrade.

The source archive and compiled Cloudflare deployment archive are always
separate from the APK. A successful compilation does not mean the live portal
has been updated. Reuse the existing Cloudflare account, Worker, D1 bindings and
secrets when deploying the reviewed portal.
