#!/usr/bin/env python3
"""Restore a private CI bundle only after its certificate matches WFAG 3.7.7.

The base64 ZIP secret contains signing/signing.properties and the storeFile it
references under signing/. No keys, passwords or encoded bundle are logged.
The dedicated standalone secret fails closed if invalid. An incompatible older
WFAG_SIGNING_BUNDLE is ignored so CI can still produce an unsigned compilation.
"""
import base64
import hashlib
import io
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile

EXPECTED_CERT = "136ddc0d3bca48b92588c1badba2da0b301667085341c736e6a082e46b4103ca"


def output(ready, reason):
    target = os.environ.get("GITHUB_OUTPUT")
    if target:
        with open(target, "a", encoding="utf-8") as stream:
            stream.write(f"ready={'true' if ready else 'false'}\nreason={reason}\n")
    print("Original standalone signer verified." if ready else "::warning::" + reason)


def unescape(value):
    def replace(match):
        escaped = match.group(1)
        if escaped.startswith("u"):
            return chr(int(escaped[1:], 16))
        return {"n": "\n", "r": "\r", "t": "\t", "f": "\f"}.get(escaped, escaped)
    return re.sub(r"\\(u[0-9a-fA-F]{4}|.)", replace, value)


def properties(raw):
    logical = []
    pending = ""
    for line in raw.decode("iso-8859-1").splitlines():
        line = pending + (line.lstrip(" \t\f") if pending else line)
        count = len(line) - len(line.rstrip("\\"))
        if count % 2:
            pending = line[:-1]
        else:
            logical.append(line)
            pending = ""
    if pending:
        logical.append(pending)
    parsed = {}
    for line in logical:
        line = line.lstrip(" \t\f")
        if not line or line[0] in "#!":
            continue
        match = re.search(r"(?<!\\)(?:\\\\)*[=: \t\f]", line)
        if not match:
            key, value = unescape(line), ""
        else:
            split = match.end() - 1
            key, value = unescape(line[:split]), line[split:]
            value = value.lstrip(" \t\f")
            if value[:1] in ("=", ":"):
                value = value[1:]
            value = unescape(value.lstrip(" \t\f"))
        if key in parsed:
            raise ValueError("Duplicate signing property")
        parsed[key] = value
    if any(not parsed.get(key) for key in ("storeFile", "storePassword", "keyAlias", "keyPassword")):
        raise ValueError("Incomplete signing properties")
    return parsed


def prepare(encoded):
    archive = base64.b64decode("".join(encoded.split()), validate=True)
    if len(archive) > 2_000_000:
        raise ValueError("Signing bundle is unexpectedly large")
    with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
        names = bundle.namelist()
        if len(names) != len(set(names)):
            raise ValueError("Duplicate ZIP entries")
        prop_name = "signing/signing.properties"
        if bundle.getinfo(prop_name).file_size > 65536:
            raise ValueError("Signing properties are unexpectedly large")
        raw_properties = bundle.read(prop_name)
        config = properties(raw_properties)
        path = PurePosixPath(config["storeFile"])
        if path.is_absolute() or ".." in path.parts or "\\" in config["storeFile"] or len(path.parts) != 1:
            raise ValueError("Keystore must be a filename within signing/")
        key_name = "signing/" + path.name
        if bundle.getinfo(key_name).file_size > 1_000_000:
            raise ValueError("Keystore is unexpectedly large")
        key_bytes = bundle.read(key_name)
    with tempfile.TemporaryDirectory(prefix="wfag-signing-", dir=os.environ.get("RUNNER_TEMP")) as tmp:
        key = Path(tmp) / "original.keystore"
        password = Path(tmp) / "store-password"
        key.write_bytes(key_bytes)
        password.write_text(config["storePassword"], encoding="utf-8")
        key.chmod(0o600)
        password.chmod(0o600)
        result = subprocess.run([
            "keytool", "-exportcert", "-keystore", str(key), "-alias", config["keyAlias"],
            "-storepass:file", str(password),
        ], stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
        if result.returncode != 0:
            raise ValueError("Could not verify the signing certificate")
        if hashlib.sha256(result.stdout).hexdigest() != EXPECTED_CERT:
            raise ValueError("Signing certificate is not the original standalone certificate")
    signing = Path("signing")
    if signing.exists():
        raise ValueError("Refusing to overwrite an existing signing directory")
    signing.mkdir(mode=0o700)
    try:
        (signing / path.name).write_bytes(key_bytes)
        (signing / "signing.properties").write_bytes(raw_properties)
        (signing / path.name).chmod(0o600)
        (signing / "signing.properties").chmod(0o600)
    except Exception:
        shutil.rmtree(signing)
        raise


def main():
    standalone = os.environ.get("WFAG_STANDALONE_SIGNING_BUNDLE", "").strip()
    legacy = os.environ.get("WFAG_SIGNING_BUNDLE", "").strip()
    if not standalone and not legacy:
        output(False, "Original standalone signing key is unavailable; unsigned compilation only.")
        return 0
    try:
        prepare(standalone or legacy)
    except Exception:
        # Exceptions, archive names and subprocess output can contain private
        # bundle details. Deliberately do not print them.
        if standalone:
            output(False, "Dedicated standalone signing bundle failed certificate verification; build stopped.")
            return 1
        output(False, "Legacy WFAG signing bundle does not verify as standalone; unsigned compilation only.")
        return 0
    output(True, "verified")
    return 0


if __name__ == "__main__":
    sys.exit(main())
