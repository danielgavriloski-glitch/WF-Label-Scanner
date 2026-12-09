#!/usr/bin/env python3
"""Pin package, version and original certificate before delivering an APK."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import zipfile

EXPECTED_CERT = "136ddc0d3bca48b92588c1badba2da0b301667085341c736e6a082e46b4103ca"


def run(tool, *args):
    result = subprocess.run([str(tool), *map(str, args)], capture_output=True, text=True)
    if result.returncode:
        raise ValueError(f"{tool.name} rejected the APK")
    return result.stdout


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("apk", type=Path)
    parser.add_argument("--version-code", default="40")
    parser.add_argument("--version-name", default="3.7.10-standalone")
    parser.add_argument("--sha256")
    parser.add_argument("--unsigned", action="store_true")
    parser.add_argument("--instrumentation", action="store_true")
    args = parser.parse_args()
    if args.unsigned and args.instrumentation:
        raise ValueError("Instrumentation must use the original signer")
    sdk = Path(os.environ.get("ANDROID_HOME") or os.environ["ANDROID_SDK_ROOT"])
    tool = sdk / "build-tools" / "35.0.0"
    raw = args.apk.read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    if args.sha256 and digest != args.sha256:
        raise ValueError("Reference APK bytes do not match the verified 3.7.7 baseline")
    badging = run(tool / "aapt", "dump", "badging", args.apk)
    # Instrumentation APKs can omit versions; the main APK check below stays strict.
    match = re.search(r"package: name='([^']+)' versionCode='([^']*)' versionName='([^']*)'", badging)
    if not match:
        raise ValueError("Could not read APK package identity")
    package, code, version = match.groups()
    expected_package = "mk.workfashion.personal.standalone" + (".test" if args.instrumentation else "")
    if package != expected_package:
        raise ValueError("APK package is not the required standalone package")
    if not args.instrumentation and (code != args.version_code or version != args.version_name):
        raise ValueError("APK version does not match the release gate")
    if re.search(r"uses-permission[^\n]*(?:ACCESS_FINE_LOCATION|ACCESS_COARSE_LOCATION|ACCESS_BACKGROUND_LOCATION|FOREGROUND_SERVICE_LOCATION)", badging):
        raise ValueError("GPS permission unexpectedly present")
    run(tool / "zipalign", "-c", "4", args.apk)
    certificate = None
    if args.unsigned:
        with zipfile.ZipFile(args.apk) as archive:
            if any(re.match(r"META-INF/.*\.(RSA|DSA|EC|SF)$", name, re.I) for name in archive.namelist()):
                raise ValueError("Unsigned artifact contains JAR signing data")
        if b"APK Sig Block 42" in raw:
            raise ValueError("Unsigned artifact contains an APK signing block")
    else:
        verification = run(tool / "apksigner", "verify", "--verbose", "--print-certs", args.apk)
        certificates = re.findall(r"Signer #\d+ certificate SHA-256 digest: ([0-9a-fA-F]+)", verification)
        if [value.lower() for value in certificates] != [EXPECTED_CERT]:
            raise ValueError("APK is not signed only by the original standalone signer")
        certificate = EXPECTED_CERT
    print(json.dumps({
        "package": package, "versionCode": int(code) if code else None, "versionName": version or None,
        "sha256": digest, "certificateSha256": certificate,
        "signed": not args.unsigned, "gpsPermissions": False, "zipAligned": True,
    }, indent=2))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"APK verification failed: {error}", file=sys.stderr)
        sys.exit(1)
