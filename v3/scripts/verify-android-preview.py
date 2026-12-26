"""Verify a standalone development APK without production signing credentials."""

from pathlib import Path
import hashlib
import json
import os
import re
import shutil
import subprocess
import zipfile

PACKAGE = "in.sghomes.businessos.v3development"
# Preserved production signer exclusion from the incoming preview gate.
PRODUCTION_SIGNER = "9aa8ab6fdc7356423e18dab3e74e5cdef2bb83d9033a18536797810173745f9d"


def signer_digests(signing):
    # Build-Tools 37 reports "V2 Signer:" for the AGP release APK and
    # "V3.0 Signer:" for an unrotated v3 signature. Both are observed tool output.
    # Keep the older numbered form, but never omit an unknown certificate line:
    # that could silently ignore another signer or a future rotation format.
    certificate_lines = [
        line for line in signing.splitlines()
        if "certificate SHA-256 digest" in line
    ]
    signers = []
    for line in certificate_lines:
        match = re.fullmatch(
            r"(?:Signer #[0-9]+|V2 Signer:|V3\.0 Signer:) certificate SHA-256 digest: ([a-fA-F0-9]{64})",
            line,
        )
        if not match:
            raise ValueError("Unsupported signer certificate output")
        signers.append(match[1].lower())
    return signers


def validate_preview(badging, signing, expected_signer, entries):
    package = re.search(
        r"^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']*)'",
        badging,
        re.MULTILINE,
    )
    if not package or package[1] != PACKAGE or int(package[2]) < 1:
        raise ValueError("Expected the isolated development package and a positive version")
    if re.search(r"^application-debuggable(?:\s|$)", badging, re.MULTILINE):
        raise ValueError("The standalone preview must use the release build variant")
    signers = signer_digests(signing)
    expected_signer = expected_signer.lower()
    if expected_signer == PRODUCTION_SIGNER or PRODUCTION_SIGNER in signers:
        raise ValueError("Production signing identity is forbidden in a preview")
    counts = re.findall(r"^Number of signers: ([0-9]+)$", signing, re.MULTILINE)
    if (not re.fullmatch(r"[a-f0-9]{64}", expected_signer) or
            signers != [expected_signer] or (counts and counts != ["1"])):
        raise ValueError("The APK must be signed only by the generated development keystore")
    names = [entry["name"] for entry in entries]
    if names.count("assets/index.android.bundle") != 1 or not any(
        entry["name"] == "assets/index.android.bundle" and entry["size"] > 0
        for entry in entries
    ):
        raise ValueError("A nonempty embedded JavaScript bundle is required")
    for architecture in ["arm64-v8a", "x86_64"]:
        if not any(
            entry["name"].startswith("lib/" + architecture + "/")
            and entry["name"].endswith(".so")
            and entry["size"] > 0
            for entry in entries
        ):
            raise ValueError("Missing native architecture: " + architecture)
    return {
        "kind": "standalone-test-signed-development-preview",
        "package": package[1],
        "versionCode": int(package[2]),
        "versionName": package[3],
        "signerSha256": signers[0],
        "architectures": ["arm64-v8a", "x86_64"],
        "embeddedJavaScript": True,
        "productionRelease": False,
        "deviceRuntimeVerified": False,
        "nativeEncryptionVerified": False,
    }


def main():
    root = Path(__file__).resolve().parents[2]
    app = root / "apps/universal"
    apk = app / "android/app/build/outputs/apk/release/app-release.apk"
    tools = Path(os.environ["ANDROID_HOME"]) / "build-tools" / os.environ["V3_ANDROID_BUILD_TOOLS"]
    diagnostics = root / ".tools/v3-ci/android-preview-diagnostics"
    diagnostics.mkdir(parents=True, exist_ok=True)
    signing = subprocess.check_output(
        [str(tools / "apksigner"), "verify", "--verbose", "--print-certs", str(apk)],
        text=True,
    )
    (diagnostics / "signer.txt").write_text(signing, encoding="utf-8")
    badging = subprocess.check_output([str(tools / "aapt"), "dump", "badging", str(apk)], text=True)
    (diagnostics / "manifest.txt").write_text(badging, encoding="utf-8")
    # Expo's generated release preview uses its development keystore. Compare
    # the actual certificate, not a claimed label or an arbitrary signer string.
    certificate = subprocess.check_output(
        ["keytool", "-exportcert", "-keystore", str(app / "android/app/debug.keystore"),
         "-storepass", "android", "-alias", "androiddebugkey"]
    )
    expected_signer = hashlib.sha256(certificate).hexdigest()
    source_commit = subprocess.check_output(
        ["git", "rev-parse", "HEAD"], cwd=root, text=True
    ).strip()
    # Preserve public comparison inputs before a failed gate. No keystore/private key
    # or unverified APK is copied into the preview artifact.
    (diagnostics / "expected-signer.json").write_text(json.dumps({
        "expectedSignerSha256": expected_signer,
        "sourceCommit": source_commit,
        "purpose": "diagnostic-inputs-only-not-preview-acceptance",
    }, indent=2) + "\n", encoding="utf-8")
    with zipfile.ZipFile(apk) as archive:
        entries = [{"name": item.filename, "size": item.file_size} for item in archive.infolist()]
    evidence = validate_preview(badging, signing, expected_signer, entries)
    with apk.open("rb") as file:
        evidence["sha256"] = hashlib.file_digest(file, "sha256").hexdigest()
    evidence["sizeBytes"] = apk.stat().st_size
    evidence["sourceCommit"] = source_commit
    destination = app / "dist/preview"
    destination.mkdir(parents=True, exist_ok=True)
    filename = "Business-OS-V3-Development-Preview.apk"
    shutil.copyfile(apk, destination / filename)
    (destination / "SHA256SUMS").write_text(evidence["sha256"] + "  " + filename + "\n")
    (destination / "signer.txt").write_text(signing)
    (destination / "manifest.txt").write_text(badging)
    (destination / "source-commit.txt").write_text(evidence["sourceCommit"] + "\n")
    (destination / "android-integrity.json").write_text(json.dumps(evidence, indent=2) + "\n")
    print(json.dumps(evidence))


if __name__ == "__main__":
    main()
