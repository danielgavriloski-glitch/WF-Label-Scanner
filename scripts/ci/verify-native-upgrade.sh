#!/usr/bin/env bash
set -euo pipefail
mkdir -p verification

# Keep native diagnostics even when instrumentation exits or an assertion fails.
runtime_log=verification/backup-runtime.txt
capture_runtime() {
  local status=$?
  trap - EXIT
  adb logcat -d > "$runtime_log" 2>&1 || true
  exit "$status"
}
trap capture_runtime EXIT

# These apps run only in the disposable CI emulator with synthetic records.
adb install -r app/build/outputs/apk/debug/app-debug.apk
adb install -r -t app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb shell pm grant mk.workfashion.personal android.permission.POST_NOTIFICATIONS
adb logcat -c
adb shell am instrument -w mk.workfashion.personal.test/mk.workfashion.personal.BackupRestoreInstrumentation > verification/backup-validation.txt
cat verification/backup-validation.txt
grep -q WFAG_BACKUP_RESTORE_OK verification/backup-validation.txt
adb logcat -d > verification/backup-runtime.txt

if [ "${WFAG_SIGNING_READY:-false}" != 'true' ]; then
  printf '%s\n' 'NOT RUN: actual signed 3.7.7-to-3.7.10 install-over requires the original standalone signing key.' 'Debug native backup tests passed; they do not prove upgrade signature compatibility.' > verification/upgrade-validation.txt
  exit 0
fi

runtime_log=verification/upgrade-runtime.txt
adb logcat -c

# Exact baseline and signatures were pinned before this script. The harness is
# signed with the same original key, so Android permits it to access the old app.
adb install tests/fixtures/WFAG_3.7.7.apk
adb install -t app/build/outputs/apk/androidTest/standalone/app-standalone-androidTest.apk
adb shell am instrument -w -e phase seed mk.workfashion.personal.standalone.test/mk.workfashion.personal.UpgradeRetentionInstrumentation > verification/upgrade-seed.txt
cat verification/upgrade-seed.txt
grep -q WFAG_UPGRADE_SEEDED verification/upgrade-seed.txt

# No uninstall, pm clear or restore occurs between these two installations.
adb install -r app/build/outputs/apk/standalone/app-standalone.apk > verification/upgrade-install.txt
grep -q Success verification/upgrade-install.txt
adb shell am instrument -w -e phase verify mk.workfashion.personal.standalone.test/mk.workfashion.personal.UpgradeRetentionInstrumentation > verification/upgrade-validation.txt
cat verification/upgrade-validation.txt
grep -q WFAG_UPGRADE_RETAINED verification/upgrade-validation.txt
