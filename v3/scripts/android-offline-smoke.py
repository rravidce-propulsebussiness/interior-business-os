"""Exercise the synthetic standalone preview on a fresh Android emulator only."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time
import xml.etree.ElementTree as ET

PACKAGE = 'in.sghomes.businessos.v3development'
ORIGINAL = 'com.propulse.businessos'
PRODUCTION_SIGNER = '9aa8ab6fdc7356423e18dab3e74e5cdef2bb83d9033a18536797810173745f9d'
DRAFT = 'OfflineNativeSmoke123'
DUMP = '/sdcard/business-os-v3-smoke.xml'


def verify_artifact(directory, source):
    evidence = json.loads((directory / 'android-integrity.json').read_text())
    apk = directory / 'Business-OS-V3-Development-Preview.apk'
    with apk.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    signer = evidence.get('signerSha256', '')
    if (evidence.get('package') != PACKAGE or
            evidence.get('kind') != 'standalone-test-signed-development-preview' or
            evidence.get('productionRelease') is not False or
            not re.fullmatch(r'[a-f0-9]{64}', signer) or signer == PRODUCTION_SIGNER or
            evidence.get('sourceCommit') != source or
            evidence.get('sha256') != digest or evidence.get('sizeBytes') != apk.stat().st_size):
        raise ValueError('Preview identity, source or digest does not match verified artifact')
    return apk, digest


def matches(xml, labels, editable=False):
    result = []
    for node in ET.fromstring(xml).iter('node'):
        if node.get('package') != PACKAGE or node.get('enabled') != 'true':
            continue
        if editable and node.get('class') != 'android.widget.EditText':
            continue
        if not any(value in labels for value in (node.get('text'), node.get('content-desc'))):
            continue
        bounds = re.fullmatch(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', node.get('bounds', ''))
        if bounds:
            x1, y1, x2, y2 = map(int, bounds.groups())
            if x2 > x1 and y2 > y1:
                result.append(((x1 + x2) // 2, (y1 + y2) // 2))
    return list(dict.fromkeys(result))


class Emulator:
    def __init__(self):
        self.serial = os.environ.get('ANDROID_SERIAL', 'emulator-5554')
        if not re.fullmatch(r'emulator-\d+', self.serial):
            raise ValueError('Physical devices are not permitted')
        if self.adb('shell', 'getprop', 'ro.kernel.qemu').strip() != '1' and self.adb('shell', 'getprop', 'ro.boot.qemu').strip() != '1':
            raise ValueError('An isolated emulator is required')

    def adb(self, *args, check=True):
        return subprocess.run(['adb', '-s', self.serial, *args], text=True,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                              check=check, timeout=60).stdout

    def xml(self):
        self.adb('shell', 'rm', '-f', DUMP)
        self.adb('shell', 'uiautomator', 'dump', DUMP)
        return self.adb('shell', 'cat', DUMP)

    def wait(self, *labels, editable=False, timeout=90):
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            try:
                points = matches(self.xml(), labels, editable)
                if points:
                    return points[0]
            except (subprocess.SubprocessError, ET.ParseError):
                pass
            time.sleep(1)
        raise RuntimeError('Expected preview UI was not found: ' + ', '.join(labels))

    def tap(self, *labels, editable=False):
        x, y = self.wait(*labels, editable=editable)
        self.adb('shell', 'input', 'tap', str(x), str(y))

    def launch(self):
        self.adb('shell', 'am', 'start', '-W', '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-p', PACKAGE)
        self.wait('Offline · saved on device')

    def offline(self):
        self.adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'enable')
        self.adb('shell', 'svc', 'wifi', 'disable')
        self.adb('shell', 'svc', 'data', 'disable')
        if self.adb('shell', 'settings', 'get', 'global', 'airplane_mode_on').strip() != '1':
            raise RuntimeError('Airplane mode did not activate')
        if self.adb('shell', 'settings', 'get', 'global', 'wifi_on').strip() != '0':
            raise RuntimeError('Wi-Fi did not turn off')


def run(directory, source, output):
    apk, digest = verify_artifact(directory, source)
    device = Emulator()
    packages = device.adb('shell', 'pm', 'list', 'packages').splitlines()
    if any('package:' + package in packages for package in (PACKAGE, ORIGINAL)):
        raise RuntimeError('A fresh emulator with no existing Business OS installation is required')
    # Disconnect before the first app launch, not after a warm online load.
    device.offline()
    device.adb('install', str(apk))
    device.launch()
    device.tap('L Leads', 'Leads')
    device.wait('Open Sample villa enquiry', 'Sample villa enquiry')
    device.tap('New local draft')
    device.wait('Saved locally · not submitted')
    device.tap('Name *', 'Name', editable=True)
    device.adb('shell', 'input', 'text', DRAFT)
    device.adb('shell', 'input', 'keyevent', '4')
    device.wait('Saved locally · not submitted')
    device.tap('L Leads', 'Leads')
    device.wait('Open ' + DRAFT, DRAFT)
    device.adb('shell', 'am', 'force-stop', PACKAGE)
    if device.adb('shell', 'pidof', PACKAGE, check=False).strip():
        raise RuntimeError('The preview process did not stop')
    device.offline()
    device.launch()
    device.tap('L Leads', 'Leads')
    device.tap('Open ' + DRAFT, DRAFT)
    device.wait(DRAFT, editable=True)
    device.wait('Saved locally · not submitted')
    output.mkdir(parents=True, exist_ok=True)
    (output / 'offline-smoke.json').write_text(json.dumps({
        'sourceCommit': source, 'apkSha256': digest, 'package': PACKAGE,
        'emulator': device.serial, 'offlineFirstLaunch': True,
        'localDraftSaved': True, 'processRestartDraftRecovered': True,
        'syntheticDataOnly': True, 'physicalDeviceVerified': False,
        'liveSynchronizationVerified': False, 'productionReleaseAccepted': False,
    }, indent=2) + '\n')


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('--artifact', required=True, type=Path)
    parser.add_argument('--source', required=True)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    run(args.artifact, args.source, args.output)
