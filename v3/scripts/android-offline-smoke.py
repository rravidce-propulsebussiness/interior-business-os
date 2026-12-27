"""Exercise the synthetic standalone preview on a fresh Android emulator only."""
import hashlib
import json
import math
import os
from pathlib import Path
import re
import subprocess
import time
import xml.etree.ElementTree as ET
import android_network_observation as network_observation
import android_encryption_acceptance as encryption_acceptance

PACKAGE = 'in.sghomes.businessos.v3development'
ORIGINAL = 'com.propulse.businessos'
PRODUCTION_SIGNER = '9aa8ab6fdc7356423e18dab3e74e5cdef2bb83d9033a18536797810173745f9d'
DRAFT = 'OfflineNativeSmoke123'
DUMP = '/sdcard/business-os-v3-smoke.xml'
QUOTE_TOTAL = re.compile(r'₹\s*43,20,000\.00')
BOQ_COUNT = re.compile(r'[1-9][0-9]* calculated work items')
BOQ_FLOORS = re.compile(r'Generated from 2 floor\(s\)\.\s+Quantities and units follow the shared Business OS calculation engine\.')
ROUTES = {'/quotations', '/boq', '/modules/leads', '/settings'}
PUBLIC_DEVICE_PROPERTIES = (
    'ro.kernel.qemu', 'ro.boot.qemu', 'ro.build.version.sdk',
    'ro.build.version.release', 'ro.build.type', 'ro.debuggable',
    'ro.product.cpu.abi', 'ro.product.model', 'ro.product.manufacturer',
)
COMMAND_OUTPUT_LIMIT = 4096
# 8 original observations, 8 calculator reconnect observations, up to 3
# encryption observations and one failure observation; retain a fixed bound.
MAX_NETWORK_OBSERVATIONS = 24
NETWORK_SETTLE_TIMEOUT = 30
NETWORK_PHASES = frozenset({'before-offline', 'after-offline', 'before-online', 'after-online', 'failure'})
LAUNCHER_COMPONENTS = (PACKAGE + '/.MainActivity', PACKAGE + '/' + PACKAGE + '.MainActivity')
RESOLVE_LAUNCHER = (
    'shell', 'cmd', 'package', 'resolve-activity', '--brief',
    '-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', PACKAGE,
)


def public_launch_metrics(output):
    """Retain only optional Android-reported timings, never the command body.

    ActivityManagerShellCommand's -W output is the source of these fields.
    Missing or malformed timing fields cannot become a zero-duration sample
    and cannot change the existing functional launch verdict.
    """
    unavailable = {'status': 'unavailable'}
    if not isinstance(output, str) or len(output.encode('utf-8', errors='replace')) > COMMAND_OUTPUT_LIMIT:
        return unavailable
    fields = {}
    for key in ('Status', 'LaunchState', 'TotalTime', 'WaitTime'):
        values = re.findall(rf'^{key}:[ \t]*([^\r\n]*)$', output, re.MULTILINE)
        if len(values) != 1:
            return unavailable
        fields[key] = values[0].strip()
    if fields['Status'] != 'ok' or fields['LaunchState'] not in {'COLD', 'WARM', 'HOT', 'RELAUNCH'}:
        return unavailable
    for key in ('TotalTime', 'WaitTime'):
        value = fields[key]
        if not re.fullmatch(r'(?:0|[1-9][0-9]{0,5})', value) or int(value) > 600_000:
            return unavailable
    return {
        'status': 'observed', 'launchState': fields['LaunchState'],
        'totalTimeMs': int(fields['TotalTime']), 'waitTimeMs': int(fields['WaitTime']),
    }


def observed_duration_ms(started):
    """Host-clock duration, including ADB and UIAutomator observation overhead."""
    elapsed = time.monotonic() - started
    return round(elapsed * 1000) if math.isfinite(elapsed) and 0 <= elapsed <= 3600 else None


def bounded_output(value, limit=COMMAND_OUTPUT_LIMIT):
    encoded = value if isinstance(value, bytes) else (value or '').encode('utf-8', 'replace')
    return encoded[:limit].decode('utf-8', 'ignore'), len(encoded) > limit


def command_observation(result):
    stdout, stdout_truncated = bounded_output(getattr(result, 'stdout', None))
    stderr, stderr_truncated = bounded_output(getattr(result, 'stderr', None))
    return {
        'exitCode': getattr(result, 'returncode', None),
        'timedOut': isinstance(result, subprocess.TimeoutExpired),
        'stdout': stdout, 'stderr': stderr,
        'stdoutTruncated': stdout_truncated, 'stderrTruncated': stderr_truncated,
        'outputLimitBytes': COMMAND_OUTPUT_LIMIT,
    }


def public_adb_diagnostic(args):
    # Keep useful incoming adb diagnostics without exposing arbitrary private
    # command output. These operations have fixed public/synthetic inputs.
    if args in (('root',), ('unroot',), ('wait-for-device',),
                ('shell', 'id', '-u'), ('shell', 'pm', 'path', PACKAGE),
                ('shell', 'am', 'start'), RESOLVE_LAUNCHER):
        return True
    if len(args) == 3 and args[:2] == ('shell', 'getprop'):
        return args[2] in PUBLIC_DEVICE_PROPERTIES
    if len(args) == 6 and args[:5] == ('shell', 'am', 'start', '-W', '-n'):
        return args[5] in LAUNCHER_COMPONENTS
    if len(args) == 2 and args[0] == 'install':
        return Path(args[1]).name == 'Business-OS-V3-Development-Preview.apk'
    return any(args == ('shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW',
                        '-d', 'businessosv3dev://' + path, '-p', PACKAGE) for path in ROUTES)


class AdbCommandError(RuntimeError):
    def __init__(self, args, result):
        self.returncode = result.returncode
        if public_adb_diagnostic(args):
            self.observation = command_observation(result)
            detail = bounded_output((self.observation['stdout'] + '\n' + self.observation['stderr']).strip(), 4000)[0]
        else:
            self.observation = command_observation(subprocess.CompletedProcess([], result.returncode, '', ''))
            detail = 'output omitted for a command outside the public diagnostic allowlist'
        super().__init__('adb command failed (' + str(result.returncode) + '): ' + detail)


class PreviewLaunchError(RuntimeError):
    def __init__(self, error, operation, message='The fixed development launcher command failed'):
        self.operation = operation
        self.observation = error.observation if isinstance(error, AdbCommandError) else command_observation(error)
        super().__init__(message)


def failure_evidence(source, error):
    evidence = {
        'sourceCommit': source, 'passed': False,
        'productionReleaseAccepted': False, 'error': str(error),
    }
    # Only the fixed public launch command exposes its bounded output. Never
    # collect arbitrary adb output, logcat, private files or a complete getprop dump.
    if isinstance(error, PreviewLaunchError):
        evidence['launchCommand'] = {
            'operation': error.operation, 'package': PACKAGE,
            **error.observation,
        }
    return evidence


def preserve_failure_ui(device, output):
    # A qemu device can still contain preexisting private application data.
    # Only the device proven fresh by this same run may contribute synthetic UI.
    if device is None or getattr(device, 'synthetic_ui_allowed', False) is not True:
        return False
    try:
        device.require_emulator()
        (output / 'failure-ui.xml').write_text(device.xml())
        return True
    except Exception:
        return False


def preserve_failure_network(device):
    if device is None or getattr(device, 'synthetic_ui_allowed', False) is not True:
        return False
    try:
        device.observe_default_network('failure')
        return True
    except Exception:
        # The normal observation path records a sanitized failure reason itself.
        # A diagnostic failure must not overwrite the original acceptance error.
        return False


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


MAX_LAUNCHER_RECOVERIES = 3


def system_launcher_anr_wait_button(xml):
    """Return the exact Close app control for the unrelated system launcher only."""
    nodes = list(ET.fromstring(xml).iter('node'))
    if any(node.get('package') != 'android' for node in nodes):
        return None
    if [node.get('text') for node in nodes if node.get('resource-id') == 'android:id/alertTitle'] != ["Pixel Launcher isn't responding"]:
        return None
    if not any(node.get('resource-id') == 'android:id/aerr_wait' and node.get('text') == 'Wait' for node in nodes):
        return None
    for node in nodes:
        if (
            node.get('package') == 'android'
            and node.get('enabled') == 'true'
            and node.get('resource-id') == 'android:id/aerr_close'
            and node.get('text') == 'Close app'
            and node.get('clickable') == 'true'
        ):
            bounds = re.fullmatch(r'\[(\d+),(\d+)\]\[(\d+),(\d+)\]', node.get('bounds', ''))
            if bounds:
                x1, y1, x2, y2 = map(int, bounds.groups())
                if x2 > x1 and y2 > y1:
                    return ((x1 + x2) // 2, (y1 + y2) // 2)
    return None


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
        self.synthetic_ui_allowed = False
        self.serial = os.environ.get('ANDROID_SERIAL', 'emulator-5554')
        if not re.fullmatch(r'emulator-\d+', self.serial):
            raise ValueError('Physical devices are not permitted')
        self.require_emulator()

    def adb_result(self, *args, check=True):
        result = subprocess.run(['adb', '-s', self.serial, *args], text=True,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                check=False, timeout=60)
        if check and result.returncode:
            raise AdbCommandError(args, result)
        return result

    def adb(self, *args, check=True):
        return self.adb_result(*args, check=check).stdout

    def require_emulator(self):
        if not re.fullmatch(r'emulator-\d+', self.serial):
            raise ValueError('Physical devices are not permitted')
        qemu = {
            name: self.adb('shell', 'getprop', name).strip()
            for name in ('ro.kernel.qemu', 'ro.boot.qemu')
        }
        if '1' not in qemu.values():
            raise ValueError('An isolated emulator is required')
        return qemu

    def require_fresh(self):
        self.require_emulator()
        packages = self.adb('shell', 'pm', 'list', 'packages').splitlines()
        if any('package:' + package in packages for package in (PACKAGE, ORIGINAL)):
            raise RuntimeError('A fresh emulator with no existing Business OS installation is required')

    def shell_uid(self):
        uid = self.adb('shell', 'id', '-u').strip()
        if uid not in ('0', '2000'):
            raise RuntimeError('The emulator shell identity is not recognized')
        return uid

    def observe_capabilities(self, source, output):
        # Probe only a confirmed fresh disposable emulator. Restore its original
        # shell uid before installing/launching: root must not mask a shell-level
        # launch failure. Root availability is separate from encryption acceptance.
        self.synthetic_ui_allowed = False
        self.launcher_recoveries = 0
        self.require_fresh()
        properties = {
            name: bounded_output(self.adb('shell', 'getprop', name).strip(), 256)[0]
            for name in PUBLIC_DEVICE_PROPERTIES
        }
        before = self.shell_uid()
        evidence = {
            'sourceCommit': source, 'emulator': self.serial,
            'publicProperties': properties, 'freshBeforeProbe': True,
            'rootCapability': {'attempted': False, 'available': False, 'originalUid': before},
            'originalShellUidRestored': False, 'freshBeforeInstall': False,
            'nativeEncryptionVerified': False, 'privateDataRead': False,
        }
        output.mkdir(parents=True, exist_ok=True)
        try:
            try:
                evidence['rootCapability']['attempted'] = True
                result = self.adb_result('root', check=False)
                evidence['rootCapability']['rootCommand'] = command_observation(result)
                self.adb('wait-for-device')
                evidence['rootCapability']['qemuAfterReconnect'] = self.require_emulator()
                uid = encryption_acceptance.observe_shell_identity(self, '0')
                evidence['rootCapability']['observedUid'] = uid
                evidence['rootCapability']['available'] = result.returncode == 0 and uid == '0'
            except (subprocess.SubprocessError, OSError, RuntimeError, ValueError) as error:
                evidence['rootCapability']['observationError'] = type(error).__name__
            finally:
                self.require_emulator()
                if before == '2000':
                    result = self.adb_result('unroot', check=False)
                    evidence['rootCapability']['unrootCommand'] = command_observation(result)
                    # adbd can drop the transport before acknowledging its
                    # own restart. Re-read the identity on the same emulator.
                    if (result.returncode and
                            result.stderr.strip() != 'adb: unable to connect for unroot: closed'):
                        raise AdbCommandError(('unroot',), result)
                    self.adb('wait-for-device')
                restored = encryption_acceptance.observe_shell_identity(self, before)
                evidence['rootCapability']['restoredUid'] = restored
                if restored != before:
                    raise RuntimeError('The original emulator shell identity was not restored')
                evidence['originalShellUidRestored'] = True
                self.require_fresh()
                evidence['freshBeforeInstall'] = True
                self.synthetic_ui_allowed = True
        finally:
            (output / 'emulator-runtime.json').write_text(json.dumps(evidence, indent=2) + '\n')
        self.network_evidence_path = output / 'network-observations.json'
        self.network_evidence = {
            'version': 1, 'sourceCommit': source, 'emulator': self.serial,
            'rawNetworkDumpRetained': False, 'observations': [],
        }
        return evidence

    def record_network_observation(self, phase, attempts, state=None, reason=None):
        if (getattr(self, 'synthetic_ui_allowed', False) is not True or
                not hasattr(self, 'network_evidence_path') or phase not in NETWORK_PHASES):
            raise network_observation.NetworkObservationError('provenance-unavailable')
        if type(attempts) is not int or not 0 <= attempts <= 128:
            raise network_observation.NetworkObservationError('unknown-format')
        records = self.network_evidence['observations']
        if len(records) >= MAX_NETWORK_OBSERVATIONS:
            raise network_observation.NetworkObservationError('evidence-limit')
        record = {'phase': phase, 'attempts': attempts, 'observed': state is not None}
        if state is not None:
            record.update(network_observation.public_network_state(state))
        if reason is not None:
            record['reason'] = network_observation.NetworkObservationError(reason).reason
        payload = {**self.network_evidence, 'observations': [*records, record]}
        serialized = json.dumps(payload, indent=2) + '\n'
        if len(serialized.encode('utf-8')) > 16384:
            raise network_observation.NetworkObservationError('evidence-limit')
        self.network_evidence_path.write_text(serialized)
        self.network_evidence = payload

    def observe_default_network(self, phase, connected=None):
        if (getattr(self, 'synthetic_ui_allowed', False) is not True or
                not hasattr(self, 'network_evidence_path') or phase not in NETWORK_PHASES):
            raise network_observation.NetworkObservationError('provenance-unavailable')
        if connected is not None and type(connected) is not bool:
            raise network_observation.NetworkObservationError('unknown-format')
        self.require_emulator()
        deadline = time.monotonic() + NETWORK_SETTLE_TIMEOUT
        attempts = 0
        last_state = None
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0 or attempts >= 128:
                reason = ('online-unsettled' if connected else 'offline-unsettled') if last_state else 'timeout'
                self.record_network_observation(phase, attempts, state=last_state, reason=reason)
                raise network_observation.NetworkObservationError(reason)
            attempts += 1
            try:
                state = network_observation.read_default_network(
                    self.serial, timeout=min(network_observation.COMMAND_TIMEOUT, remaining),
                )
            except network_observation.NetworkObservationError as error:
                self.record_network_observation(phase, attempts, reason=error.reason)
                raise
            last_state = state
            if time.monotonic() >= deadline:
                reason = 'online-unsettled' if connected else 'offline-unsettled'
                self.record_network_observation(phase, attempts, state=state, reason=reason)
                raise network_observation.NetworkObservationError(reason)
            settled = (
                connected is None or
                (connected is False and state['disconnected']) or
                (connected is True and state['defaultNetworkPresent'] and
                 state['defaultInternetCapable'] and state['defaultValidated'])
            )
            if settled:
                self.record_network_observation(phase, attempts, state=state)
                return state
            if time.monotonic() >= deadline:
                reason = 'online-unsettled' if connected else 'offline-unsettled'
                self.record_network_observation(phase, attempts, state=state, reason=reason)
                raise network_observation.NetworkObservationError(reason)
            time.sleep(0.5)

    def xml(self):
        self.adb('shell', 'rm', '-f', DUMP)
        self.adb('shell', 'uiautomator', 'dump', DUMP)
        return self.adb('shell', 'cat', DUMP)

    def wait(self, *labels, editable=False, timeout=90):
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            try:
                xml = self.xml()
                points = matches(xml, labels, editable)
                if points:
                    return points[0]
                close = system_launcher_anr_wait_button(xml)
            except (subprocess.SubprocessError, RuntimeError, ET.ParseError):
                time.sleep(1)
                continue
            if close and getattr(self, 'synthetic_ui_allowed', False) is True:
                self.require_emulator()
                count = getattr(self, 'launcher_recoveries', 0)
                if count >= MAX_LAUNCHER_RECOVERIES:
                    raise RuntimeError('Unrelated launcher ANR exceeded recovery limit')
                self.launcher_recoveries = count + 1
                self.adb('shell', 'input', 'tap', str(close[0]), str(close[1]))
            time.sleep(1)
        raise RuntimeError('Expected preview UI was not found: ' + ', '.join(str(label) for label in labels))

    def tap(self, *labels, editable=False):
        x, y = self.wait(*labels, editable=editable)
        self.adb('shell', 'input', 'tap', str(x), str(y))

    def create_named_lead_draft(self, name):
        if (getattr(self, 'synthetic_ui_allowed', False) is not True or
                name not in (DRAFT, *encryption_acceptance.CANARIES)):
            raise RuntimeError('Unexpected synthetic lead draft')
        self.tap('New local draft')
        self.wait('Saved locally · not submitted')
        self.tap('Name *', 'Name', editable=True)
        # A single ADB text burst can outrun the controlled input's cursor updates.
        # Check every exact prefix before emitting the next key, then use the
        # ordinary save and register/restart assertions for durable evidence.
        for count, character in enumerate(name, start=1):
            self.adb('shell', 'input', 'text', character)
            self.wait(name[:count], editable=True)
        self.adb('shell', 'input', 'keyevent', '4')
        self.wait('Saved locally · not submitted')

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

    def launch_activity(self):
        try:
            output = self.adb(*RESOLVE_LAUNCHER)
        except (AdbCommandError, subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
            raise PreviewLaunchError(error, 'resolve-main-launcher') from error
        output, truncated = bounded_output(output)
        if truncated:
            raise RuntimeError('Launcher resolution output exceeded its bound')
        resolved = output.strip().splitlines()
        component = resolved[-1].strip() if resolved else ''
        # The independently inspected preview manifest declares this fixed activity.
        # Accept Android's short and fully qualified forms, never arbitrary targets.
        if component not in LAUNCHER_COMPONENTS:
            raise RuntimeError('Unable to resolve launcher activity for ' + PACKAGE)
        try:
            started = self.adb('shell', 'am', 'start', '-W', '-n', component)
        except (AdbCommandError, subprocess.CalledProcessError, subprocess.TimeoutExpired) as error:
            raise PreviewLaunchError(error, 'am-start-resolved-launcher') from error
        _, truncated = bounded_output(started)
        statuses = [value.strip() for value in re.findall(r'^Status:[ \t]*([^\r\n]*)$', started, re.MULTILINE)]
        if truncated or statuses != ['ok']:
            raise PreviewLaunchError(
                subprocess.CompletedProcess([], 0, started, ''),
                'am-start-resolved-launcher', 'Native preview did not launch',
            )
        return public_launch_metrics(started)

    def launch(self):
        metrics = self.launch_activity()
        self.wait('Offline · saved on device')
        return metrics


    def wait_global_setting(self, key, expected, timeout=15):
        end = time.monotonic() + timeout
        while True:
            if self.adb('shell', 'settings', 'get', 'global', key).strip() == expected:
                return True
            if time.monotonic() >= end:
                return False
            time.sleep(0.5)

    def online(self):
        self.observe_default_network('before-online')
        self.adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'disable')
        self.adb('shell', 'svc', 'wifi', 'enable')
        self.adb('shell', 'svc', 'data', 'enable')
        if not self.wait_global_setting('airplane_mode_on', '0'):
            raise RuntimeError('Airplane mode did not deactivate')
        self.observe_default_network('after-online', connected=True)
        self.wait('Network available', 'Online')

    def offline(self):
        self.observe_default_network('before-offline')
        self.adb('shell', 'cmd', 'connectivity', 'airplane-mode', 'enable')
        self.adb('shell', 'svc', 'wifi', 'disable')
        self.adb('shell', 'svc', 'data', 'disable')
        if not self.wait_global_setting('airplane_mode_on', '1'):
            raise RuntimeError('Airplane mode did not activate')
        if not self.wait_global_setting('wifi_on', '0'):
            raise RuntimeError('Wi-Fi did not turn off')
        self.observe_default_network('after-offline', connected=False)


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


def verify_connection_presentation(device, subject, assert_ready):
    """Compare a ready, mounted screen without navigation or regeneration."""
    assert_ready()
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
        assert_ready()
        if device.adb('shell', 'pidof', PACKAGE).strip() != process:
            raise RuntimeError('Connection change restarted the preview process')
        if visible_presentation(device.xml()) != before:
            raise RuntimeError('Connection change altered the native ' + subject + ' presentation')


def verify_connection_parity(device):
    device.route('/modules/leads', 'Leads')
    device.tap('Open ' + DRAFT, DRAFT)

    def assert_ready():
        device.wait(DRAFT, editable=True)
        device.wait('Saved locally · not submitted')

    verify_connection_presentation(device, 'lead', assert_ready)


def verify_calculator_connection_parity(device, path, title, saved_marker, result_marker):
    # Only recovered, persisted results qualify. Never regenerate them.
    device.route(path, title)
    device.wait(saved_marker)
    device.scroll_to(result_marker)
    verify_connection_presentation(device, title, lambda: device.wait(result_marker))


def run(directory, source, output, context=None):
    apk, digest = verify_artifact(directory, source)
    device = Emulator()
    if context is not None:
        context['device'] = device
    runtime = device.observe_capabilities(source, output)
    # Disconnect before the first app launch, not after a warm online load.
    device.offline()
    installed = device.adb('install', str(apk))
    if 'Success' not in installed.splitlines():
        raise RuntimeError('Preview installation was not confirmed: ' + bounded_output(installed, 1000)[0])
    if not device.adb('shell', 'pm', 'path', PACKAGE).startswith('package:'):
        raise RuntimeError('Verified preview is not installed for the test user')
    first_launch_started = time.monotonic()
    first_launch_metrics = device.launch()
    first_indicator_ms = observed_duration_ms(first_launch_started)
    first_lead_navigation_started = time.monotonic()
    device.route('/modules/leads', 'Leads')
    device.wait('Open Sample villa enquiry', 'Sample villa enquiry')
    first_lead_navigation_ms = observed_duration_ms(first_lead_navigation_started)
    device.create_named_lead_draft(DRAFT)
    device.route('/modules/leads', 'Leads')
    device.wait('Open ' + DRAFT, DRAFT)
    verify_quotation(device, create=True)
    verify_boq(device, create=True)
    device.adb('shell', 'am', 'force-stop', PACKAGE)
    if device.adb('shell', 'pidof', PACKAGE, check=False).strip():
        raise RuntimeError('The preview process did not stop')
    device.offline()
    draft_recovery_started = time.monotonic()
    restart_launch_metrics = device.launch()
    device.route('/modules/leads', 'Leads')
    device.tap('Open ' + DRAFT, DRAFT)
    device.wait(DRAFT, editable=True)
    device.wait('Saved locally · not submitted')
    draft_recovery_ms = observed_duration_ms(draft_recovery_started)
    verify_quotation(device, create=False)
    verify_boq(device, create=False)
    verify_connection_parity(device)
    verify_calculator_connection_parity(
        device, '/quotations', 'Prepare quotation', 'Draft saved on this device', QUOTE_TOTAL,
    )
    verify_calculator_connection_parity(
        device, '/boq', 'Construction BOQ', 'Local draft', BOQ_FLOORS,
    )
    encryption_acceptance.run_acceptance(device, source, digest, output, runtime)
    performance_observation = {
        'version': 1,
        'firstLaunchAndroidReported': first_launch_metrics,
        'forceStopRelaunchAndroidReported': restart_launch_metrics,
        'firstLaunchToOfflineIndicatorObservedMs': first_indicator_ms,
        'firstLocalLeadNavigationObservedMs': first_lead_navigation_ms,
        'forceStopRelaunchToDraftRecoveredObservedMs': draft_recovery_ms,
        'qualification': 'One synthetic emulator sample. Host durations include ADB and UIAutomator overhead; the offline indicator alone does not prove workspace readiness.',
        'warmStartMeasured': False, 'memoryMeasured': False,
        'largeDatasetMeasured': False, 'productionPerformanceAccepted': False,
    }
    output.mkdir(parents=True, exist_ok=True)
    (output / 'offline-smoke.json').write_text(json.dumps({
        'sourceCommit': source, 'apkSha256': digest, 'package': PACKAGE,
        'emulator': device.serial, 'offlineFirstLaunch': True,
        'localDraftSaved': True, 'processRestartDraftRecovered': True,
        'quotationCalculatedOffline': True, 'quotationRecoveredOffline': True,
        'boqCalculatedOffline': True, 'boqRecoveredOffline': True,
        'connectionTransitionPresentationMatched': True,
        'connectionTransitionSameProcess': True,
        'unrelatedLauncherRecoveries': device.launcher_recoveries,
        'quotationConnectionPresentationMatched': True,
        'boqConnectionPresentationMatched': True,
        'defaultNetworkAbsenceVerified': True,
        'nativeEncryptionFunctionalChecksPassed': True,
        'performanceObservation': performance_observation,
        'syntheticDataOnly': True, 'physicalDeviceVerified': False,
        'liveSynchronizationVerified': False, 'productionReleaseAccepted': False,
    }, indent=2) + '\n')
    print('ANDROID_PREVIEW_TIMINGS ' + json.dumps(performance_observation, sort_keys=True, allow_nan=False))


if __name__ == '__main__':
    import argparse
    parser = argparse.ArgumentParser()
    parser.add_argument('--artifact', required=True, type=Path)
    parser.add_argument('--source', required=True)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    context = {}
    try:
        run(args.artifact, args.source, args.output, context)
    except Exception as error:
        args.output.mkdir(parents=True, exist_ok=True)
        (args.output / 'failure.json').write_text(json.dumps(failure_evidence(args.source, error), indent=2) + '\n')
        # A failed acceptance run never creates offline-smoke.json.
        # Do not create a new device handle or capture preexisting emulator UI.
        preserve_failure_network(context.get('device'))
        preserve_failure_ui(context.get('device'), args.output)
        raise
