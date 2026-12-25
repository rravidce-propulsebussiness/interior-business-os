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
QUOTE_TOTAL = re.compile(r'₹\s*43,20,000\.00')
BOQ_COUNT = re.compile(r'[1-9][0-9]* calculated work items')
BOQ_FLOORS = re.compile(r'Generated from 2 floor\(s\)\.\s+Quantities and units follow the shared Business OS calculation engine\.')
ROUTES = {'/quotations', '/boq', '/modules/leads'}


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
        if not any(
            (label.fullmatch(value or '') is not None if isinstance(label, re.Pattern) else value == label)
            for value in (node.get('text'), node.get('content-desc')) for label in labels
        ):
            continue
        bounds = re.fullmatch(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', node.get('bounds', ''))
        if bounds:
            x1, y1, x2, y2 = map(int, bounds.groups())
            if x2 > x1 and y2 > y1:
                result.append(((x1 + x2) // 2, (y1 + y2) // 2))
    return list(dict.fromkeys(result))


def visible_presentation(xml):
    """Compare app-owned accessibility geometry and controls, not the OS chrome."""
    rows = []
    indicators = []
    for node in ET.fromstring(xml).iter('node'):
        if node.get('package') != PACKAGE:
            continue
        resource = node.get('resource-id', '')
        description = node.get('content-desc', '')
        if (resource.rsplit('/', 1)[-1] == 'workspace-connectivity' or
                description in ('Network available', 'Offline · saved on device')):
            indicators.append(node)
            continue
        rows.append(tuple(node.get(key, '') for key in (
            'class', 'resource-id', 'text', 'content-desc', 'bounds',
            'enabled', 'clickable', 'checkable', 'checked', 'selected', 'scrollable',
        )))
    if not indicators or not rows:
        raise RuntimeError('Preview accessibility presentation is incomplete')
    return rows


class Emulator:
    def __init__(self):
        self.serial = os.environ.get('ANDROID_SERIAL', 'emulator-5554')
        if not re.fullmatch(r'emulator-\d+', self.serial):
            raise ValueError('Physical devices are not permitted')
        if self.adb('shell', 'getprop', 'ro.kernel.qemu').strip() != '1' and self.adb('shell', 'getprop', 'ro.boot.qemu').strip() != '1':
            raise ValueError('An isolated emulator is required')

    def adb(self, *args, check=True):
        result = subprocess.run(['adb', '-s', self.serial, *args], text=True,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                check=False, timeout=60)
        if check and result.returncode:
            raise RuntimeError(
                'adb ' + ' '.join(args[:4]) + ' failed (' + str(result.returncode)
                + '): ' + (result.stdout + '\n' + result.stderr).strip()[-4000:]
            )
        return result.stdout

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
            except (subprocess.SubprocessError, RuntimeError, ET.ParseError):
                pass
            time.sleep(1)
        raise RuntimeError('Expected preview UI was not found: ' + ', '.join(str(label) for label in labels))

    def tap(self, *labels, editable=False):
        x, y = self.wait(*labels, editable=editable)
        self.adb('shell', 'input', 'tap', str(x), str(y))

    def route(self, path, title):
        if path not in ROUTES:
            raise ValueError('Unsupported synthetic preview route')
        self.adb('shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', 'businessosv3dev://' + path, '-p', PACKAGE)
        self.wait(title)
        self.wait('Offline · saved on device')

    def swipe(self, down=True):
        sizes = re.findall(r'([0-9]+)x([0-9]+)', self.adb('shell', 'wm', 'size'))
        if not sizes:
            raise RuntimeError('Emulator viewport is unavailable')
        width, height = map(int, sizes[-1])
        x = str(int(width * 0.85))
        low, high = str(int(height * 0.36)), str(int(height * 0.77))
        start, end = (high, low) if down else (low, high)
        self.adb('shell', 'input', 'swipe', x, start, x, end, '350')
        time.sleep(0.5)

    def scroll_to(self, *labels, down=True):
        for _ in range(16):
            try:
                return self.wait(*labels, timeout=4)
            except RuntimeError:
                self.swipe(down)
        raise RuntimeError('Could not find preview UI while scrolling: ' + ', '.join(str(label) for label in labels))

    def scroll_tap(self, *labels, down=True):
        x, y = self.scroll_to(*labels, down=down)
        self.adb('shell', 'input', 'tap', str(x), str(y))

    def launch(self):
        resolved = self.adb(
            'shell', 'cmd', 'package', 'resolve-activity', '--brief',
            '-a', 'android.intent.action.MAIN',
            '-c', 'android.intent.category.LAUNCHER',
            PACKAGE,
        ).strip().splitlines()
        component = resolved[-1].strip() if resolved else ''
        if not component.startswith(PACKAGE + '/'):
            raise RuntimeError('Unable to resolve launcher activity for ' + PACKAGE)
        started = self.adb('shell', 'am', 'start', '-W', '-n', component)
        if not re.search(r'^Status: ok\s*$', started, re.MULTILINE):
            raise RuntimeError('Native preview did not launch: ' + started[-4000:])
        self.wait('Offline · saved on device')


    def online(self):
        self.adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'disable')
        self.adb('shell', 'svc', 'wifi', 'enable')
        self.adb('shell', 'svc', 'data', 'enable')
        if self.adb('shell', 'settings', 'get', 'global', 'airplane_mode_on').strip() != '0':
            raise RuntimeError('Airplane mode did not deactivate')
        self.wait('Network available', 'Online')

    def offline(self):
        self.adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'enable')
        self.adb('shell', 'svc', 'wifi', 'disable')
        self.adb('shell', 'svc', 'data', 'disable')
        if self.adb('shell', 'settings', 'get', 'global', 'airplane_mode_on').strip() != '1':
            raise RuntimeError('Airplane mode did not activate')
        if self.adb('shell', 'settings', 'get', 'global', 'wifi_on').strip() != '0':
            raise RuntimeError('Wi-Fi did not turn off')


def verify_quotation(device, create):
    device.route('/quotations', 'Prepare quotation')
    device.wait('Draft saved on this device')
    if create:
        device.scroll_tap('Add floor')
    device.scroll_to(QUOTE_TOTAL)
    device.scroll_to('Draft saved on this device', down=False)


def verify_boq(device, create):
    device.route('/boq', 'Construction BOQ')
    device.wait('Local draft')
    if create:
        device.scroll_tap('Add floor')
        device.scroll_tap('Generate quantities', down=False)
    device.scroll_to(BOQ_COUNT)
    device.scroll_to(BOQ_FLOORS)
    device.scroll_to('Local draft', down=False)


def verify_connection_parity(device):
    # Start from a recovered lead form while disconnected. Do not relaunch,
    # recreate the form or simulate a successful backend synchronization.
    device.route('/modules/leads', 'Leads')
    device.tap('Open ' + DRAFT, DRAFT)
    device.wait(DRAFT, editable=True)
    device.wait('Saved locally · not submitted')
    before = visible_presentation(device.xml())
    process = device.adb('shell', 'pidof', PACKAGE).strip()
    if not process:
        raise RuntimeError('Preview process is not running')
    for connected in (True, False):
        if connected:
            device.online()
        else:
            device.offline()
            device.wait('Offline · saved on device', 'Offline')
        device.wait(DRAFT, editable=True)
        device.wait('Saved locally · not submitted')
        if device.adb('shell', 'pidof', PACKAGE).strip() != process:
            raise RuntimeError('Connection change restarted the preview process')
        after = visible_presentation(device.xml())
        if after != before:
            raise RuntimeError('Connection change altered the native lead presentation')


def run(directory, source, output):
    apk, digest = verify_artifact(directory, source)
    device = Emulator()
    packages = device.adb('shell', 'pm', 'list', 'packages').splitlines()
    if any('package:' + package in packages for package in (PACKAGE, ORIGINAL)):
        raise RuntimeError('A fresh emulator with no existing Business OS installation is required')
    # Disconnect before the first app launch, not after a warm online load.
    device.offline()
    installed = device.adb('install', str(apk))
    if 'Success' not in installed.splitlines():
        raise RuntimeError('Preview installation was not confirmed: ' + installed[-1000:])
    if not device.adb('shell', 'pm', 'path', PACKAGE).startswith('package:'):
        raise RuntimeError('Verified preview is not installed for the test user')
    device.launch()
    device.route('/modules/leads', 'Leads')
    device.wait('Open Sample villa enquiry', 'Sample villa enquiry')
    device.tap('New local draft')
    device.wait('Saved locally · not submitted')
    device.tap('Name *', 'Name', editable=True)
    device.adb('shell', 'input', 'text', DRAFT)
    device.adb('shell', 'input', 'keyevent', '4')
    device.wait('Saved locally · not submitted')
    device.route('/modules/leads', 'Leads')
    device.wait('Open ' + DRAFT, DRAFT)
    verify_quotation(device, create=True)
    verify_boq(device, create=True)
    device.adb('shell', 'am', 'force-stop', PACKAGE)
    if device.adb('shell', 'pidof', PACKAGE, check=False).strip():
        raise RuntimeError('The preview process did not stop')
    device.offline()
    device.launch()
    device.route('/modules/leads', 'Leads')
    device.tap('Open ' + DRAFT, DRAFT)
    device.wait(DRAFT, editable=True)
    device.wait('Saved locally · not submitted')
    verify_quotation(device, create=False)
    verify_boq(device, create=False)
    verify_connection_parity(device)
    output.mkdir(parents=True, exist_ok=True)
    (output / 'offline-smoke.json').write_text(json.dumps({
        'sourceCommit': source, 'apkSha256': digest, 'package': PACKAGE,
        'emulator': device.serial, 'offlineFirstLaunch': True,
        'localDraftSaved': True, 'processRestartDraftRecovered': True,
        'quotationCalculatedOffline': True, 'quotationRecoveredOffline': True,
        'boqCalculatedOffline': True, 'boqRecoveredOffline': True,
        'connectionTransitionPresentationMatched': True,
        'connectionTransitionSameProcess': True,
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
    try:
        run(args.artifact, args.source, args.output)
    except Exception as error:
        args.output.mkdir(parents=True, exist_ok=True)
        (args.output / 'failure.json').write_text(json.dumps({
            'sourceCommit': args.source,
            'passed': False,
            'productionReleaseAccepted': False,
            'error': str(error),
        }, indent=2) + '\n')
        # A failed acceptance run never creates offline-smoke.json.
        # Collect only the synthetic isolated emulator UI, not arbitrary device logs.
        try:
            device = Emulator()
            (args.output / 'failure-ui.xml').write_text(device.xml())
        except Exception:
            pass
        raise
