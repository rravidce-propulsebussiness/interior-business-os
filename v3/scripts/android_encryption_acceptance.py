"""Functional SQLCipher/key-loss checks on this run's synthetic disposable AVD.

All private bytes stay on the device. This harness does not extract keys, change
the application, or assess cryptographic strength. Opaque backups are retained
inside the disposable package's data directory until the AVD is discarded.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import selectors
import shlex
import subprocess
import tempfile
import time
import uuid
import xml.etree.ElementTree as ET

PACKAGE = 'in.sghomes.businessos.v3development'
PRODUCTION_PACKAGE = 'com.propulse.businessos'
APP_ROOT = '/data/user/0/' + PACKAGE
APP_ALIAS = '/data/data/' + PACKAGE
CANARIES = ('NativeCipherCanaryA147', 'NativeCipherCanaryB258')
STORAGE_PREFIX = 'The workspace could not be opened. Your saved drafts have not been replaced. Storage stage: '
STORAGE_STAGES = {
    'wrong-workspace-key': 'key-validation',
    'missing-key': 'key-file-inspection',
}


def expected_storage_error(case):
    return STORAGE_PREFIX + STORAGE_STAGES[case] + '.'


# Keep the first case's exact label available to standalone fixture checks.
STORAGE_ERROR = expected_storage_error('wrong-workspace-key')
SCOPES = (
    ('00000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000002'),
    ('00000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-000000000005'),
)
CASE_NAMES = ('wrong-workspace-key', 'missing-key')
MAX_FILE_BYTES = 16 * 1024 * 1024
MAX_PREF_BYTES = 128 * 1024
MAX_OUTPUT_BYTES = 8192
MAX_STDERR_BYTES = 4096
COMMAND_TIMEOUT = 30
REASONS = frozenset({
    'prerequisite', 'package-identity', 'root-unavailable', 'shell-restoration',
    'command', 'command-timeout', 'command-output', 'filesystem-guard',
    'invalid-manifest', 'mutation', 'storage-did-not-fail', 'canary-visible',
    'canary-missing', 'preservation', 'restoration', 'ui', 'unknown',
})


class EncryptionAcceptanceError(RuntimeError):
    def __init__(self, reason):
        self.reason = reason if reason in REASONS else 'unknown'
        super().__init__('Synthetic native encryption acceptance failed: ' + self.reason)


FAILURE_PHASES = frozenset({
    'prepare', 'mutate', 'negative-open', 'negative-launch',
    'negative-storage-message', 'negative-offline-indicator',
    'negative-canary-check', 'preservation', 'restore', 'reopen',
})
DIAGNOSTIC_SLOTS = ('a-db', 'a-wal', 'b-db', 'b-wal', 'secure', 'secure-bak')
MAX_FAILURE_SUMMARY_BYTES = 4096
ROOT_TRANSPORT_CLASSES = frozenset({
    'device-offline', 'device-not-found', 'no-devices', 'connection-closed',
    'production-build-refusal', 'empty-output', 'unclassified',
})


def public_root_attempt(value):
    if type(value) is not dict:
        return None
    count, transport = value.get('count'), value.get('transport')
    if (type(count) is not int or not 1 <= count <= 3 or
            type(transport) is not str or transport not in ROOT_TRANSPORT_CLASSES):
        return None
    return {'count': count, 'transport': transport}


def root_transport_classification(result, serial):
    """Classify only fixed public root-command responses; never retain text."""
    if type(serial) is not str or not re.fullmatch(r'emulator-[0-9]+', serial):
        return 'unclassified'
    parts = (getattr(result, 'stdout', None), getattr(result, 'stderr', None))
    if any(value is not None and (type(value) is not str or len(value) > MAX_STDERR_BYTES)
           for value in parts):
        return 'unclassified'
    detail = '\n'.join(value or '' for value in parts).strip()
    return {
        'adb: device offline': 'device-offline',
        'error: device offline': 'device-offline',
        "adb: device '" + serial + "' not found": 'device-not-found',
        'adb: no devices/emulators found': 'no-devices',
        'adb: unable to connect for root: closed': 'connection-closed',
        'adbd cannot run as root in production builds': 'production-build-refusal',
        '': 'empty-output',
    }.get(detail, 'unclassified')


def public_exit_code(value):
    return value if type(value) is int and -255 <= value <= 255 else None


def public_enum(value, allowed):
    return value if type(value) is str and value in allowed else 'unknown'


def failure_detail(error, phase):
    if error is None:
        return None
    detail = {
        'phase': public_enum(phase, FAILURE_PHASES),
        'reason': public_enum(getattr(error, 'reason', None), REASONS),
        'rootCommandExitCode': public_exit_code(getattr(error, 'root_exit_code', None)),
        'commandExitCode': public_exit_code(getattr(error, 'command_exit_code', getattr(error, 'returncode', None))),
    }
    root_attempt = public_root_attempt({
        'count': getattr(error, 'root_attempt_count', None),
        'transport': getattr(error, 'root_transport', None),
    })
    if root_attempt is not None:
        detail['rootAttempt'] = root_attempt
    return detail


def print_failure_summary(report):
    """Retain fixed diagnostics only; logging must not replace the fatal error."""
    if type(report) is not dict:
        return
    source = report.get('sourceCommit')
    summary = {
        'version': 1,
        'sourceCommit': source if type(source) is str and re.fullmatch(r'[0-9a-f]{40}', source) else None,
        'passed': False,
        'case': public_enum(report.get('case'), CASE_NAMES),
        'phase': public_enum(report.get('phase'), FAILURE_PHASES),
        'reason': public_enum(report.get('reason'), REASONS),
        'rootCommandExitCode': public_exit_code(report.get('rootCommandExitCode')),
        'privateBytesExported': False,
        'productionReleaseAccepted': False,
    }
    for name in ('primaryFailure', 'restorationFailure'):
        detail = report.get(name)
        summary[name] = None if type(detail) is not dict else {
            'phase': public_enum(detail.get('phase'), FAILURE_PHASES),
            'reason': public_enum(detail.get('reason'), REASONS),
            'rootCommandExitCode': public_exit_code(detail.get('rootCommandExitCode')),
            'commandExitCode': public_exit_code(detail.get('commandExitCode')),
        }
        if type(detail) is dict:
            root_attempt = public_root_attempt(detail.get('rootAttempt'))
            if root_attempt is not None:
                summary[name]['rootAttempt'] = root_attempt
    for name in ('previewProcessObserved', 'restorationAttempted', 'restorationVerified'):
        value = report.get(name)
        summary[name] = value if type(value) is bool else None
    changed = report.get('changedSlots')
    summary['changedSlots'] = [name for name in DIAGNOSTIC_SLOTS if name in changed] if type(changed) is list and len(changed) <= len(DIAGNOSTIC_SLOTS) else []
    changes = report.get('preservationChanges')
    summary['preservationChanges'] = []
    if type(changes) is list and len(changes) <= len(DIAGNOSTIC_SLOTS):
        for slot in DIAGNOSTIC_SLOTS:
            for change in changes:
                fields = ('beforePresent', 'afterPresent', 'contentChanged')
                if (type(change) is dict and change.get('slot') == slot and
                        all(type(change.get(name)) is bool for name in fields)):
                    summary['preservationChanges'].append({'slot': slot, **{name: change[name] for name in fields}})
                    break
    try:
        payload = json.dumps(summary, separators=(',', ':'), sort_keys=True)
        if len(payload.encode('utf-8')) > MAX_FAILURE_SUMMARY_BYTES:
            payload = '{"passed":false,"summaryOmitted":"size-limit"}'
        print('V3_NATIVE_ENCRYPTION_FAILURE ' + payload, flush=True)
    except (OSError, ValueError):
        pass


def scope_digest(scope):
    if scope not in SCOPES:
        raise EncryptionAcceptanceError('prerequisite')
    value = json.dumps(['fixture', *scope], separators=(',', ':'))
    return hashlib.sha256(value.encode()).hexdigest()


def fixed_slots():
    rows = []
    for label, scope in zip(('a', 'b'), SCOPES):
        base = APP_ROOT + '/files/SQLite/business-os-v3-fixture-' + scope_digest(scope) + '.sqlite'
        for kind, suffix in (('db', ''), ('wal', '-wal'), ('shm', '-shm'), ('journal', '-journal')):
            rows.append((label + '-' + kind, base + suffix, MAX_FILE_BYTES))
    rows.extend((
        ('secure', APP_ROOT + '/shared_prefs/SecureStore.xml', MAX_PREF_BYTES),
        ('secure-bak', APP_ROOT + '/shared_prefs/SecureStore.xml.bak', MAX_PREF_BYTES),
    ))
    return tuple(rows)


def bounded_private_command(serial, script):
    """Run a generated fixed script; discard stderr and never retain private bytes."""
    if (not isinstance(serial, str) or not re.fullmatch(r'emulator-[0-9]+', serial) or
            not isinstance(script, str) or len(script.encode()) > 32768):
        raise EncryptionAcceptanceError('prerequisite')
    output, stderr_size = bytearray(), 0
    deadline = time.monotonic() + COMMAND_TIMEOUT
    process = None
    selector = selectors.DefaultSelector()
    try:
        # A file avoids a blocking stdin write while adb reconnects. It contains
        # only source-derived paths and fixed commands, never data read on-device.
        with tempfile.TemporaryFile() as source:
            source.write(script.encode('utf-8'))
            source.seek(0)
            process = subprocess.Popen(
                ['adb', '-s', serial, 'shell', 'sh', '-s'], stdin=source,
                stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            )
            selector.register(process.stdout, selectors.EVENT_READ, 'stdout')
            selector.register(process.stderr, selectors.EVENT_READ, 'stderr')
            while selector.get_map():
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise EncryptionAcceptanceError('command-timeout')
                events = selector.select(remaining)
                if not events:
                    raise EncryptionAcceptanceError('command-timeout')
                for key, _ in events:
                    chunk = os.read(key.fileobj.fileno(), 8192)
                    if not chunk:
                        selector.unregister(key.fileobj)
                    elif key.data == 'stdout':
                        if len(output) + len(chunk) > MAX_OUTPUT_BYTES:
                            raise EncryptionAcceptanceError('command-output')
                        output.extend(chunk)
                    else:
                        stderr_size += len(chunk)
                        if stderr_size > MAX_STDERR_BYTES:
                            raise EncryptionAcceptanceError('command-output')
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise EncryptionAcceptanceError('command-timeout')
            exit_code = process.wait(timeout=remaining)
            if exit_code != 0:
                error = EncryptionAcceptanceError('filesystem-guard')
                error.command_exit_code = exit_code
                raise error
        return output.decode('ascii', 'strict')
    except subprocess.TimeoutExpired:
        raise EncryptionAcceptanceError('command-timeout') from None
    except (OSError, UnicodeError, ValueError):
        raise EncryptionAcceptanceError('command') from None
    finally:
        selector.close()
        if process is not None:
            if process.poll() is None:
                try:
                    process.kill()
                    process.wait(timeout=1)
                except (OSError, subprocess.TimeoutExpired):
                    pass
            process.stdout.close()
            process.stderr.close()


def parse_manifest(value):
    rows = {}
    slots = {name: limit for name, _, limit in fixed_slots()}
    if not isinstance(value, str) or len(value.encode()) > MAX_OUTPUT_BYTES:
        raise EncryptionAcceptanceError('invalid-manifest')
    for line in value.splitlines():
        match = re.fullmatch(r'([a-z-]+):(absent|[0-9]+:[0-9a-f]{64})', line)
        if not match or match[1] not in slots or match[1] in rows:
            raise EncryptionAcceptanceError('invalid-manifest')
        if match[2] == 'absent':
            rows[match[1]] = None
        else:
            size, digest = match[2].split(':')
            if len(size) > 9 or int(size) > slots[match[1]]:
                raise EncryptionAcceptanceError('invalid-manifest')
            rows[match[1]] = {'bytes': int(size), 'sha256': digest}
    if set(rows) != set(slots):
        raise EncryptionAcceptanceError('invalid-manifest')
    return rows


def validate_runtime(device, source, runtime):
    if not isinstance(runtime, dict) or not re.fullmatch(r'[0-9a-f]{40}', source or ''):
        raise EncryptionAcceptanceError('prerequisite')
    root = runtime.get('rootCapability', {})
    properties = runtime.get('publicProperties', {})
    if (getattr(device, 'synthetic_ui_allowed', False) is not True or
            runtime.get('sourceCommit') != source or runtime.get('emulator') != device.serial or
            runtime.get('freshBeforeProbe') is not True or runtime.get('freshBeforeInstall') is not True or
            runtime.get('originalShellUidRestored') is not True or
            root.get('available') is not True or root.get('observedUid') != '0' or
            root.get('originalUid') not in ('0', '2000') or root.get('restoredUid') != root.get('originalUid') or
            '1' not in (properties.get('ro.kernel.qemu'), properties.get('ro.boot.qemu')) or
            properties.get('ro.build.version.sdk') != '35'):
        raise EncryptionAcceptanceError('prerequisite')
    device.require_emulator()
    if device.shell_uid() != root['originalUid']:
        raise EncryptionAcceptanceError('prerequisite')
    return root['originalUid']


def stopped(device):
    device.adb('shell', 'am', 'force-stop', PACKAGE)
    if device.adb('shell', 'pidof', PACKAGE, check=False).strip():
        raise EncryptionAcceptanceError('prerequisite')


def observe_shell_identity(device, expected):
    # ADB can reconnect to the old daemon before the disposable emulator
    # finishes switching identities. Observe only; do not repeat elevation.
    for attempt in range(12):
        device.require_emulator()
        observed = device.shell_uid()
        if observed == expected:
            return observed
        if attempt < 11:
            time.sleep(0.5)
    return observed


def wait_for_shell_identity(device, expected, reason):
    if observe_shell_identity(device, expected) != expected:
        raise EncryptionAcceptanceError(reason)


def transient_root_transport(result, serial):
    # Only fixed public ADB transport failures permit another elevation
    # attempt. Production-build refusal, ambiguous output and ordinary
    # permission errors remain failures.
    return result.returncode != 0 and root_transport_classification(result, serial) in (
        'device-offline', 'device-not-found', 'no-devices', 'connection-closed',
    )


def unroot_restart_acknowledged(result):
    # The daemon can restart before returning its acknowledgement. A caller
    # must still reconnect and independently prove the original shell UID.
    return result.returncode == 0 or (
        isinstance(result.stderr, str)
        and len(result.stderr) <= MAX_STDERR_BYTES
        and result.stderr.strip() == 'adb: unable to connect for unroot: closed'
        and not result.stdout
    )


def enter_root(device, original_uid):
    # A root command may race a transport reconnect on a loaded CI host.
    # Retry only the public elevation command, never a filesystem action.
    # Every retry must prove the same emulator and unchanged shell identity.
    for attempt in range(3):
        device.require_emulator()
        if device.shell_uid() != original_uid:
            raise EncryptionAcceptanceError('prerequisite')
        result = device.adb_result('root', check=False)
        device.adb('wait-for-device')
        device.require_emulator()
        if result.returncode == 0:
            wait_for_shell_identity(device, '0', 'root-unavailable')
            return
        transport = root_transport_classification(result, device.serial)
        if transient_root_transport(result, device.serial):
            observed = device.shell_uid()
            # The daemon can restart before acknowledging root. Continue only
            # after an observed transition from the non-root UID on this AVD.
            if transport == 'connection-closed' and original_uid == '2000' and observed == '0':
                return
            if attempt < 2 and observed == original_uid:
                time.sleep(0.5)
                continue
        error = EncryptionAcceptanceError('root-unavailable')
        error.root_exit_code = result.returncode
        error.root_attempt_count = attempt + 1
        error.root_transport = transport
        raise error


def under_root(device, original_uid, action):
    device.require_emulator()
    if device.shell_uid() != original_uid:
        raise EncryptionAcceptanceError('prerequisite')
    try:
        enter_root(device, original_uid)
        if device.adb('shell', 'pidof', PACKAGE, check=False).strip():
            raise EncryptionAcceptanceError('prerequisite')
        return action()
    finally:
        result = None
        try:
            device.require_emulator()
            if original_uid == '2000':
                result = device.adb_result('unroot', check=False)
                if not unroot_restart_acknowledged(result):
                    raise EncryptionAcceptanceError('shell-restoration')
                device.adb('wait-for-device')
            wait_for_shell_identity(device, original_uid, 'shell-restoration')
        except Exception as caught:
            error = EncryptionAcceptanceError('shell-restoration')
            error.command_exit_code = (
                result.returncode if result is not None and result.returncode
                else getattr(caught, 'returncode', None)
            )
            raise error from None


class NativeFiles:
    """Only the two known fixture DB families and opaque SecureStore files."""
    def __init__(self, device, source, case):
        if case not in CASE_NAMES or not re.fullmatch(r'[0-9a-f]{40}', source or ''):
            raise EncryptionAcceptanceError('prerequisite')
        self.device, self.source, self.case = device, source, case
        self.backup = APP_ROOT + '/files/SQLite/.v3-encryption-' + source + '-' + case
        self.control = self.backup + '-control'
        self.owner_token = uuid.uuid4().hex
        self.uid = None
        self.original = None
        self.mutated = None
        self.mutation_attempted = False
        self.restored = False
        self.preservation_changes = []

    def identify(self):
        value = self.device.adb('shell', 'pm', 'list', 'packages', '-U', '--user', '0', PACKAGE)
        match = re.fullmatch(r'package:' + re.escape(PACKAGE) + r' uid:(1[0-9]{4})\s*', value)
        if not match or self.device.adb('shell', 'pm', 'path', PRODUCTION_PACKAGE, check=False).strip():
            raise EncryptionAcceptanceError('package-identity')
        uid = int(match[1])
        if self.uid is not None and self.uid != uid:
            raise EncryptionAcceptanceError('package-identity')
        self.uid = uid

    def header(self):
        if self.uid is None or not 10000 <= self.uid <= 19999:
            raise EncryptionAcceptanceError('package-identity')
        q = shlex.quote
        return f'''set -eu
umask 077
[ "$(id -u)" = 0 ]
[ -z "$(pidof {PACKAGE} || true)" ]
root={q(APP_ROOT)}
alias={q(APP_ALIAS)}
backup={q(self.backup)}
control={q(self.control)}
uid={self.uid}
canonical=$(readlink -f "$root")
[ "$canonical" = "$root" ] || [ "$canonical" = "$alias" ]
for d in "$root" "$root/files" "$root/files/SQLite" "$root/shared_prefs"; do
  [ -d "$d" ] && [ ! -L "$d" ]
  [ "$(stat -c %u "$d")" = "$uid" ]
  [ "$(stat -c %g "$d")" = "$uid" ]
  case "$(stat -c %a "$d")" in 700|710|750|770|771) ;; *) exit 30 ;; esac
done
file_guard() {{
  p=$1; maximum=$2
  [ -f "$p" ] && [ ! -L "$p" ]
  [ "$(stat -c %u "$p")" = "$uid" ]
  [ "$(stat -c %g "$p")" = "$uid" ]
  [ "$(stat -c %h "$p")" = 1 ]
  case "$(stat -c %a "$p")" in 600|640|644|660|664) ;; *) exit 31 ;; esac
  size=$(stat -c %s "$p")
  case "$size" in ''|*[!0-9]*) exit 32 ;; esac
  [ "$size" -le "$maximum" ]
}}
backup_guard() {{
  [ -d "$backup" ] && [ ! -L "$backup" ]
  [ "$(stat -c %u "$backup")" = 0 ]
  [ "$(stat -c %a "$backup")" = 700 ]
  [ -f "$backup/READY" ] && [ ! -L "$backup/READY" ]
  [ "$(cat "$backup/READY")" = {q(self.source)} ]
}}
control_guard() {{
  [ -d "$control" ] && [ ! -L "$control" ]
  [ "$(stat -c %u "$control")" = 0 ]
  [ "$(stat -c %a "$control")" = 700 ]
  for f in OWNER STATE; do
    [ -f "$control/$f" ] && [ ! -L "$control/$f" ]
    [ "$(stat -c %u "$control/$f")" = 0 ]
    [ "$(stat -c %h "$control/$f")" = 1 ]
    [ "$(stat -c %s "$control/$f")" -le 128 ]
  done
  [ "$(cat "$control/OWNER")" = {q(self.owner_token)} ]
}}
'''

    def manifest_script(self):
        lines = []
        for name, path, limit in fixed_slots():
            p = shlex.quote(path)
            lines.append(f'''if [ -e {p} ] || [ -L {p} ]; then
  file_guard {p} {limit}
  size=$(stat -c %s {p})
  hash=$(sha256sum {p}); hash=${{hash%% *}}
  printf '%s:%s:%s\\n' {shlex.quote(name)} "$size" "$hash"
else printf '%s:absent\\n' {shlex.quote(name)}; fi''')
        return '\n'.join(lines) + '\n'

    def initialize_control(self):
        # Initializing this separate root-owned control directory cannot modify
        # application files. An unknown initialization result aborts the test.
        body = f'''[ ! -e "$control" ] && [ ! -L "$control" ]
mkdir -m 700 "$control"
printf '%s\\n' {shlex.quote(self.owner_token)} > "$control/OWNER"
printf 'new\\n' > "$control/STATE"
printf 'terminal:initialize:{self.owner_token}\\n'
'''
        value = bounded_private_command(self.device.serial, self.header() + body)
        if value != 'terminal:initialize:' + self.owner_token + '\n':
            raise EncryptionAcceptanceError('command-output')

    def run(self, body, phase):
        transitions = {
            'prepare': ('new', 'preparing', 'ready'),
            'mutate': ('ready', 'mutating', 'mutated'),
            'inspect': ('mutated', 'inspecting', 'checked'),
            'restore': ('ready|mutating|mutated|inspecting|checked|failed-mutate|failed-inspect', 'restoring', 'restored'),
        }
        if phase not in transitions:
            raise EncryptionAcceptanceError('prerequisite')
        self.identify()
        expected, active, finished = transitions[phase]
        token = uuid.uuid4().hex
        # All private operations, including restoration, share this atomic lock.
        # A late mutation cannot follow restoration: it still requires "ready".
        # There is deliberately no EXIT/signal unlock trap. A signal or unknown
        # remote termination retains the lock and blocks restoration. Killing
        # the local adb client never establishes that remote writes have ended.
        prefix = f'''control_guard
mkdir -m 700 "$control/lock"
printf '%s\\n' {token} > "$control/lock/OWNER"
state=$(cat "$control/STATE")
case "$state" in {expected}) ;; *)
  rm "$control/lock/OWNER"
  rmdir "$control/lock"
  printf 'terminal:{phase}:{token}:failed\\n'
  exit 0 ;;
esac
printf '%s\\n' {active} > "$control/STATE"
set +e
(
set -eu
'''
        suffix = f''')
result=$?
set -e
# A signalled subshell might have an orphan writer. Never release its lock.
if [ "$result" -ge 128 ]; then exit 74; fi
[ "$(cat "$control/lock/OWNER")" = {token} ]
if [ "$result" = 0 ]; then
  printf '%s\\n' {finished} > "$control/STATE"
  outcome=ok
else
  printf '%s\\n' failed-{phase} > "$control/STATE"
  outcome=failed
fi
rm "$control/lock/OWNER"
rmdir "$control/lock"
printf 'terminal:{phase}:{token}:%s\\n' "$outcome"
'''
        value = bounded_private_command(self.device.serial, self.header() + prefix + body + self.manifest_script() + suffix)
        lines = value.splitlines()
        if not lines or lines[-1] not in ('terminal:' + phase + ':' + token + ':ok', 'terminal:' + phase + ':' + token + ':failed'):
            raise EncryptionAcceptanceError('command-output')
        if lines[-1].endswith(':failed'):
            raise EncryptionAcceptanceError('filesystem-guard')
        return parse_manifest('\n'.join(lines[:-1]) + '\n')

    def prepare(self):
        self.identify()
        self.initialize_control()
        lines = ['[ ! -e "$backup" ] && [ ! -L "$backup" ]', 'mkdir -m 700 "$backup"']
        for name, path, limit in fixed_slots():
            p, dest = shlex.quote(path), '"$backup/' + name + '"'
            lines.append(f'''if [ -e {p} ] || [ -L {p} ]; then
  file_guard {p} {limit}
  cp -p {p} {dest}
  cmp -s {p} {dest}
  stat -c %a {p} > "$backup/{name}.mode"
  stat -c %C {p} > "$backup/{name}.context"
  grep -Eq '^u:object_r:app_data_file:s0(:c[0-9]+(,c[0-9]+)*)?$' "$backup/{name}.context"
else : > "$backup/{name}.absent"; fi''')
        # Only the known synthetic canaries are searched; no matched bytes leave
        # the device. A plaintext SQLite header is independently rejected.
        for name, path, _ in fixed_slots():
            if name.endswith(('-db', '-wal')):
                p = shlex.quote(path)
                lines.append(f'''if [ -f {p} ]; then
  set +e
  grep -aFq -e {CANARIES[0]} -e {CANARIES[1]} {p}
  found=$?
  set -e
  [ "$found" = 1 ]
fi''')
            if name.endswith('-db'):
                p = shlex.quote(path)
                lines.append(f'''[ -s {p} ]
header=$(head -c 16 {p} | od -An -tx1 | tr -d ' \\n')
[ "$header" != 53514c69746520666f726d6174203300 ]''')
        lines.extend((
            '[ -s "$backup/secure" ]',
            'printf \'%s\\n\' ' + shlex.quote(self.source) + ' > "$backup/READY"',
        ))
        self.original = self.run('\n'.join(lines) + '\n', 'prepare')
        if not self.original['a-db'] or not self.original['b-db'] or not self.original['secure']:
            raise EncryptionAcceptanceError('filesystem-guard')
        return self.original

    def mutate(self):
        if self.original is None:
            raise EncryptionAcceptanceError('prerequisite')
        self.mutation_attempted = True
        lines = ['backup_guard']
        slots = {name: (path, limit) for name, path, limit in fixed_slots()}
        targets = [name for name in slots if name.startswith('a-')] if self.case == 'wrong-workspace-key' else ['secure', 'secure-bak']
        for name in targets:
            path, limit = slots[name]
            p = shlex.quote(path)
            lines.append(f'''[ ! -e "$backup/{name}.displaced" ] && [ ! -L "$backup/{name}.displaced" ]
if [ -e {p} ] || [ -L {p} ]; then file_guard {p} {limit}; mv {p} "$backup/{name}.displaced"; fi''')
            if self.case == 'wrong-workspace-key':
                b = 'b-' + name[2:]
                if self.original[b] is not None:
                    lines.append(f'''cp -p "$backup/{b}" {p}
restorecon -D -F {p}
file_guard {p} {limit}
[ "$(stat -c %C {p})" = "$(cat "$backup/{b}.context")" ]
cmp -s "$backup/{b}" {p}''')
        self.mutated = self.run('\n'.join(lines) + '\n', 'mutate')
        return self.mutated

    def verify_failure_preserved(self):
        if self.mutated is None:
            raise EncryptionAcceptanceError('prerequisite')
        current = self.run('backup_guard\n', 'inspect')
        # SHM/lock metadata is volatile; committed DB/WAL and key storage are not.
        required = ('a-db', 'a-wal', 'b-db', 'b-wal', 'secure', 'secure-bak')
        changed = [name for name in required if current[name] != self.mutated[name]]
        if changed:
            # Diagnose only which fixed slot changed. No private paths, file
            # sizes, digests or contents cross the retained evidence boundary.
            self.preservation_changes = [{
                'slot': name,
                'beforePresent': self.mutated[name] is not None,
                'afterPresent': current[name] is not None,
                'contentChanged': self.mutated[name] is not None and current[name] is not None,
            } for name in changed]
            error = EncryptionAcceptanceError('preservation')
            error.changed_slots = changed
            raise error
        return True

    def restore(self):
        if self.original is None:
            raise EncryptionAcceptanceError('restoration')
        lines = ['backup_guard']
        # Validate every retained source before any restoration mutation.
        for name, _, limit in fixed_slots():
            if self.original[name] is None:
                lines.append(f'[ -f "$backup/{name}.absent" ] && [ ! -L "$backup/{name}.absent" ]')
            else:
                expected = self.original[name]
                lines.append(f'''file_guard "$backup/{name}" {limit}
[ "$(stat -c %s "$backup/{name}")" = {expected['bytes']} ]
hash=$(sha256sum "$backup/{name}"); hash=${{hash%% *}}
[ "$hash" = {expected['sha256']} ]
[ -f "$backup/{name}.mode" ] && [ ! -L "$backup/{name}.mode" ]
[ -f "$backup/{name}.context" ] && [ ! -L "$backup/{name}.context" ]''')
        for name, path, limit in fixed_slots():
            p = shlex.quote(path)
            lines.append(f'''[ ! -e "$backup/{name}.after" ] && [ ! -L "$backup/{name}.after" ]
if [ -e {p} ] || [ -L {p} ]; then file_guard {p} {limit}; mv {p} "$backup/{name}.after"; fi''')
            if self.original[name] is not None:
                lines.append(f'''cp -p "$backup/{name}" {p}
restorecon -D -F {p}
file_guard {p} {limit}
[ "$(stat -c %a {p})" = "$(cat "$backup/{name}.mode")" ]
[ "$(stat -c %C {p})" = "$(cat "$backup/{name}.context")" ]
cmp -s "$backup/{name}" {p}''')
        current = self.run('\n'.join(lines) + '\n', 'restore')
        if current != self.original:
            raise EncryptionAcceptanceError('restoration')
        self.restored = True
        return True


def app_contains(device, value):
    return any(node.get('package') == PACKAGE and value in (
        node.get('text', '') + '\n' + node.get('content-desc', '')
    ) for node in ET.fromstring(device.xml()).iter('node'))


def fixture(device, label):
    if label not in ('A', 'B'):
        raise EncryptionAcceptanceError('prerequisite')
    expected = 'V3 development · Isolated test workspace ' + label + ' · No production connection'
    if not app_contains(device, expected):
        device.route('/settings', 'Sync & settings')
        device.scroll_tap('Switch to test workspace ' + label)
    device.wait(expected)


def create_canary(device, label):
    fixture(device, label)
    canary = CANARIES[0 if label == 'A' else 1]
    device.route('/modules/leads', 'Leads')
    device.create_named_lead_draft(canary)
    device.route('/modules/leads', 'Leads')
    device.wait('Open ' + canary, canary)


def verify_canary(device, label):
    fixture(device, label)
    own = CANARIES[0 if label == 'A' else 1]
    other = CANARIES[1 if label == 'A' else 0]
    device.route('/modules/leads', 'Leads')
    device.wait('Open ' + own, own)
    if app_contains(device, other):
        raise EncryptionAcceptanceError('canary-visible')
    device.tap('Open ' + own, own)
    device.wait(own, editable=True)
    device.wait('Saved locally · not submitted')


def run_acceptance(device, source, apk_digest, output, runtime):
    if not re.fullmatch(r'[0-9a-f]{64}', apk_digest or ''):
        raise EncryptionAcceptanceError('prerequisite')
    original_uid = validate_runtime(device, source, runtime)
    device.observe_default_network('after-offline', connected=False)
    device.wait('Offline · saved on device')
    create_canary(device, 'A')
    create_canary(device, 'B')
    verify_canary(device, 'A')
    completed = []
    for case in CASE_NAMES:
        files = NativeFiles(device, source, case)
        phase = 'prepare'
        preview_running = None
        error = None
        try:
            stopped(device)

            def prepare_and_mutate():
                nonlocal phase
                files.prepare()
                phase = 'mutate'
                # Both private operations independently verify the package,
                # stopped process, root UID and guarded filesystem state.
                files.mutate()

            # No application launch occurs between these two guarded steps.
            # Avoid a redundant adbd restart, while keeping failure phases and
            # the independent restoration path intact.
            under_root(device, original_uid, prepare_and_mutate)
            phase = 'negative-open'
            device.observe_default_network('after-offline', connected=False)
            phase = 'negative-launch'
            device.launch_activity()
            phase = 'negative-storage-message'
            device.wait(expected_storage_error(case))
            phase = 'negative-offline-indicator'
            device.wait('Offline')
            phase = 'negative-canary-check'
            if any(app_contains(device, value) for value in CANARIES):
                raise EncryptionAcceptanceError('canary-visible')
            stopped(device)
            phase = 'preservation'
            under_root(device, original_uid, files.verify_failure_preserved)
        except Exception as caught:
            error = caught if isinstance(caught, EncryptionAcceptanceError) else EncryptionAcceptanceError('ui')
            if phase.startswith('negative-') and error.reason == 'ui':
                # Only a boolean is retained. Never record process IDs or app logs.
                try:
                    device.require_emulator()
                    preview_running = bool(device.adb('shell', 'pidof', PACKAGE, check=False).strip())
                except Exception:
                    preview_running = None
        finally:
            primary_error = error
            restoration_error = None
            if files.mutation_attempted:
                try:
                    stopped(device)
                    under_root(device, original_uid, files.restore)
                except Exception as caught:
                    restoration_error = caught
                    error = EncryptionAcceptanceError('restoration')
            if error is not None:
                failure = {
                    'version': 1, 'sourceCommit': source, 'case': case, 'phase': phase,
                    'passed': False, 'reason': error.reason,
                    'rootCommandExitCode': public_exit_code(getattr(error, 'root_exit_code', None)),
                    'primaryFailure': failure_detail(primary_error, phase),
                    'restorationFailure': failure_detail(restoration_error, 'restore'),
                    'previewProcessObserved': preview_running,
                    'restorationAttempted': files.mutation_attempted,
                    'restorationVerified': files.restored,
                    'preservationChanges': files.preservation_changes,
                    # Fixed slot names only: no hashes, values, paths or key bytes.
                    'changedSlots': [name for name in ('a-db', 'a-wal', 'b-db', 'b-wal', 'secure', 'secure-bak')
                                     if name in getattr(primary_error or error, 'changed_slots', ())],
                    'privateBytesExported': False, 'productionReleaseAccepted': False,
                }
                (Path(output) / 'native-encryption-failure.json').write_text(json.dumps(failure, indent=2) + '\n')
                print_failure_summary(failure)
        if error is not None:
            raise error from None
        try:
            device.observe_default_network('after-offline', connected=False)
            device.launch()
            verify_canary(device, 'A')
            verify_canary(device, 'B')
            verify_canary(device, 'A')
        except Exception:
            failure = {
                'version': 1, 'sourceCommit': source, 'case': case, 'phase': 'reopen',
                'passed': False, 'reason': 'canary-missing',
                'restorationAttempted': True, 'restorationVerified': files.restored,
                'privateBytesExported': False, 'productionReleaseAccepted': False,
            }
            (Path(output) / 'native-encryption-failure.json').write_text(json.dumps(failure, indent=2) + '\n')
            print_failure_summary(failure)
            raise EncryptionAcceptanceError('canary-missing') from None
        completed.append({
            'case': case, 'failedClosed': True, 'committedDataPreserved': True,
            'restorationVerified': files.restored, 'bothCanariesReopened': True,
        })
    result = {
        'version': 1, 'sourceCommit': source, 'apkSha256': apk_digest,
        'package': PACKAGE, 'emulator': device.serial, 'passed': True,
        'plaintextCanaryAbsentFromDatabaseAndWal': True,
        'plainSQLiteHeaderAbsent': True, 'cases': completed,
        'nativeEncryptionFunctionalChecksPassed': True,
        'originalShellUidRestored': device.shell_uid() == original_uid,
        'opaqueBackupsRemainOnlyOnDisposableDevice': True,
        'opaqueSyntheticFilesReadOnlyOnDevice': True,
        'privateBytesExported': False, 'keysReadOrExported': False,
        'cryptographicStrengthAssessed': False, 'physicalDeviceVerified': False,
        'productionReleaseAccepted': False,
    }
    if not result['originalShellUidRestored']:
        raise EncryptionAcceptanceError('shell-restoration')
    (Path(output) / 'native-encryption-acceptance.json').write_text(json.dumps(result, indent=2) + '\n')
    return result
