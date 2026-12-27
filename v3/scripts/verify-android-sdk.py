"""Verify the installed official SDK metadata before invoking Gradle."""

import json
import os
from pathlib import Path
import shutil
import xml.etree.ElementTree as ET


def properties(text):
    values = {}
    for line in text.splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        key, separator, value = line.partition("=")
        if separator:
            assert key.strip() not in values, "Duplicate SDK property"
            values[key.strip()] = value.strip()
    return values


def local_name(element):
    return element.tag.rsplit("}", 1)[-1]


def validate_metadata(requirements, metadata):
    platform = properties(metadata["platform"])
    assert platform["AndroidVersion.ApiLevel"] == requirements["platformVersion"], "Wrong installed platform API"
    assert platform.get("AndroidVersion.PreviewSdkInt") == "0", "Preview SDK is not accepted"
    assert not platform.get("AndroidVersion.CodeName"), "Preview codename is not accepted"
    assert not platform.get("AndroidVersion.BetaVersion"), "Beta SDK is not accepted"
    assert platform.get("AndroidVersion.IsBaseSdk") == "true", "Base platform required"
    assert int(platform["Platform.MinToolsRev"]) <= int(requirements["commandLineToolsVersion"].split(".")[0]), "Command-line tools are too old"

    document = ET.fromstring(metadata["platformPackage"])
    package = next(element for element in document.iter() if local_name(element) == "localPackage")
    assert package.get("path") == requirements["platformPackage"], "Installed package identity differs from the requested SDK"
    api = next(element.text for element in package.iter() if local_name(element) == "api-level")
    assert api == requirements["platformVersion"], "Installed package XML has a different API"

    assert properties(metadata["buildTools"])["Pkg.Revision"] == requirements["buildTools"], "Wrong build-tools revision"
    assert properties(metadata["ndk"])["Pkg.Revision"] == requirements["ndk"], "Wrong NDK revision"
    tools = properties(metadata["commandLineTools"])
    assert tools["Pkg.Revision"] == requirements["commandLineToolsVersion"], "Wrong command-line tools revision"
    assert tools["Pkg.Path"] == "cmdline-tools;" + requirements["commandLineToolsVersion"], "Wrong command-line tools package"
    return {"verified": True, **requirements}


def main():
    requirements_path = Path(".tools/v3-ci/android-sdk-requirements.json")
    requirements = json.loads(requirements_path.read_text())
    sdk_value = os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT")
    assert sdk_value, "ANDROID_HOME or ANDROID_SDK_ROOT must be set by SDK setup"
    sdk = Path(sdk_value).resolve()
    platform = sdk / "platforms" / ("android-" + requirements["platformVersion"])
    build_tools = sdk / "build-tools" / requirements["buildTools"]
    ndk = sdk / "ndk" / requirements["ndk"]
    manager = shutil.which("sdkmanager")
    assert manager, "The pinned sdkmanager must be on PATH"
    manager_root = Path(manager).resolve().parent.parent
    assert manager_root.is_relative_to(sdk / "cmdline-tools"), "SDK manager is outside the configured SDK"
    metadata = {
        "platform": (platform / "source.properties").read_text(),
        "platformPackage": (platform / "package.xml").read_text(),
        "buildTools": (build_tools / "source.properties").read_text(),
        "ndk": (ndk / "source.properties").read_text(),
        "commandLineTools": (manager_root / "source.properties").read_text(),
    }
    result = validate_metadata(requirements, metadata)
    for artifact in [platform / "android.jar", build_tools / "aapt2", build_tools / "apksigner"]:
        assert artifact.is_file() and artifact.stat().st_size > 0, "Missing SDK build artifact: " + str(artifact)
    result["nativeCompilation"] = False
    output = Path(".tools/v3-ci/android-sdk-integrity.json")
    output.write_text(json.dumps(result, indent=2) + "\n")
    print(json.dumps(result))


if __name__ == "__main__":
    main()
