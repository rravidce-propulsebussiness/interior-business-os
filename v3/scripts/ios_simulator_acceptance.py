"""Verify and exercise only a freshly built, isolated iOS simulator preview.

This harness does not control the Mac's network, read application containers or
Keychain data, or claim offline/physical-device/production acceptance.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import selectors
import shutil
import signal
import stat
import subprocess
import time
import uuid
import zipfile

import ios_simulator_signing as signing


BUNDLE_ID = 'in.sghomes.businessos.v3development'
PRODUCTION_ID = 'com.propulse.businessos'
APP_NAME = 'Business-OS-V3-Simulator-Preview.app'
ARCHIVE_NAME = 'Business-OS-V3-Simulator-Preview.zip'
SCHEME = 'BusinessOSPreviewRuntime'
TEST_METHOD = SCHEME + '/StandalonePreviewTests/testStandaloneLocalRecovery'
TEST_MARKER = 'BUSINESS_OS_IOS_ACCEPTANCE='
STAGE_MARKER = 'BUSINESS_OS_IOS_STAGE='
NAV_DIAGNOSTIC_STAGES = frozenset({
    'diag-destination-failure',
    'diag-content-count-0',
    'diag-content-count-1',
    'diag-content-count-multiple',
    'diag-content-hittable-yes',
    'diag-content-hittable-no',
    'diag-link-selected-yes',
    'diag-link-selected-no',
    'diag-route-keyboard-before-tap-yes',
    'diag-route-keyboard-before-tap-no',
    'diag-heading-scoped-yes',
    'diag-heading-scoped-no',
    'diag-heading-global-yes',
    'diag-heading-global-no',
    'diag-heading-global-hit-yes',
    'diag-heading-global-hit-no',
    'diag-settings-marker-yes',
    'diag-settings-marker-no',
    'diag-nav-failure',
    'diag-nav-hittable-yes',
    'diag-nav-hittable-no',
    'diag-link-scoped-yes',
    'diag-link-scoped-no',
    'diag-link-scoped-hit-yes',
    'diag-link-scoped-hit-no',
    'diag-link-global-yes',
    'diag-link-global-no',
    'diag-link-global-hit-yes',
    'diag-link-global-hit-no',
    'diag-ready-content-yes',
    'diag-ready-content-no',
    'diag-storage-error-yes',
    'diag-storage-error-no',
    'diag-storage-loading-yes',
    'diag-storage-loading-no',
    'diag-storage-key-storage',
    'diag-storage-workspace-identity',
    'diag-storage-key-read',
    'diag-storage-key-file-inspection',
    'diag-storage-key-generation',
    'diag-storage-key-persistence',
    'diag-storage-database-open',
    'diag-storage-cipher-check',
    'diag-storage-key-application',
    'diag-storage-key-validation',
    'diag-storage-schema',
    'diag-storage-store',
    'diag-storage-stage-unknown',
})
STAGES = frozenset({
    'launch', 'draft-a', 'quotation', 'boq', 'workspace-b',
    'restart-a', 'recover-calculations', 'restart-b', 'complete',
    'draft-register-ready', 'draft-name-saved',
    'diag-draft-entry-failure',
    'diag-draft-field-yes', 'diag-draft-field-no',
    'diag-draft-value-yes', 'diag-draft-value-no',
    'diag-draft-changed-yes', 'diag-draft-changed-no',
    'diag-draft-keyboard-yes', 'diag-draft-keyboard-no',
    'diag-draft-first-key', 'diag-draft-later-key',
    'diag-draft-exact-after-timeout', 'diag-draft-case-only',
    'diag-draft-shorter', 'diag-draft-longer', 'diag-draft-different-same-length',
}) | NAV_DIAGNOSTIC_STAGES
ARCHITECTURES = frozenset({'arm64', 'x86_64'})
MAX_APP_BYTES = 2 * 1024 * 1024 * 1024
MAX_APP_FILES = 20000
MAX_COMMAND_BYTES = 1024 * 1024
MAX_BUILD_OUTPUT_BYTES = 16 * 1024 * 1024
COMMAND_SETTLEMENT_TIMEOUT = 3
UUID = re.compile(r'[A-Fa-f0-9]{8}(?:-[A-Fa-f0-9]{4}){3}-[A-Fa-f0-9]{12}')
SHA = re.compile(r'[a-f0-9]{40}')
HASH = re.compile(r'[a-f0-9]{64}')


class PreviewError(RuntimeError):
    """Only fixed harness reasons cross the public evidence boundary."""


@dataclass(frozen=True)
class CommandResult:
    code: int
    stdout: str
    stderr: str


class Commands:
    def __init__(self):
        self.settled = True

    def settle_group(self, process, force):
        deadline = time.monotonic() + COMMAND_SETTLEMENT_TIMEOUT
        lingering = False
        signalled = False
        try:
            if force:
                # The leader may already have exited while a descendant still
                # owns its pipes or can issue a late simulator command.
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                signalled = True
            try:
                process.wait(timeout=max(0.001, deadline - time.monotonic()))
            except subprocess.TimeoutExpired:
                return False, True
            while time.monotonic() < deadline:
                # Reap any adopted children in our own group when the host
                # makes them waitable. Other descendants are reaped by init.
                try:
                    while os.waitpid(-process.pid, os.WNOHANG)[0]:
                        pass
                except ChildProcessError:
                    pass
                try:
                    os.killpg(process.pid, 0)
                except ProcessLookupError:
                    return True, lingering
                lingering = True
                if not signalled:
                    os.killpg(process.pid, signal.SIGKILL)
                    signalled = True
                time.sleep(0.01)
        except (OSError, ValueError):
            return False, True
        return False, lingering

    def run(self, args, *, timeout=60, max_bytes=MAX_COMMAND_BYTES, check=True, input_bytes=None):
        if not self.settled:
            raise PreviewError('command-group-unsettled')
        if input_bytes is not None and (not isinstance(input_bytes, bytes) or len(input_bytes) > 4 * MAX_COMMAND_BYTES):
            raise PreviewError('command-input-limit')
        process = subprocess.Popen(
            args, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            stdin=subprocess.PIPE if input_bytes is not None else subprocess.DEVNULL,
            start_new_session=True,
        )
        self.settled = False
        finished = False
        streams = [bytearray(), bytearray()]
        selector = selectors.DefaultSelector()
        for index, stream in enumerate((process.stdout, process.stderr)):
            os.set_blocking(stream.fileno(), False)
            selector.register(stream, selectors.EVENT_READ, index)
        pending_input = memoryview(input_bytes or b'')
        if process.stdin:
            os.set_blocking(process.stdin.fileno(), False)
            selector.register(process.stdin, selectors.EVENT_WRITE, 'input')
        deadline = time.monotonic() + timeout
        try:
            while selector.get_map():
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise PreviewError('command-timeout')
                for key, _ in selector.select(min(remaining, 0.2)):
                    if key.data == 'input':
                        if pending_input:
                            written = os.write(key.fileobj.fileno(), pending_input[:65536])
                            pending_input = pending_input[written:]
                        if not pending_input:
                            selector.unregister(key.fileobj)
                            key.fileobj.close()
                        continue
                    chunk = os.read(key.fileobj.fileno(), 65536)
                    if not chunk:
                        selector.unregister(key.fileobj)
                        continue
                    streams[key.data].extend(chunk)
                    if sum(map(len, streams)) > max_bytes:
                        raise PreviewError('command-output-limit')
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise PreviewError('command-timeout')
            try:
                code = process.wait(timeout=remaining)
            except subprocess.TimeoutExpired as error:
                raise PreviewError('command-timeout') from error
            if time.monotonic() >= deadline:
                raise PreviewError('command-timeout')
            result = CommandResult(code, *(bytes(s).decode('utf-8', 'strict') for s in streams))
            if check and code != 0:
                raise PreviewError('command-failed')
            finished = True
            return result
        finally:
            settled, lingering = self.settle_group(process, force=not finished)
            self.settled = settled
            selector.close()
            process.stdout.close()
            process.stderr.close()
            if process.stdin and not process.stdin.closed:
                process.stdin.close()
            if not settled:
                raise PreviewError('command-group-unsettled')
            if finished and lingering:
                raise PreviewError('command-descendants-remained')


def strict_json(text):
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise PreviewError('duplicate-json-key')
            result[key] = value
        return result
    try:
        return json.loads(text, object_pairs_hook=pairs,
                          parse_constant=lambda _: (_ for _ in ()).throw(PreviewError('invalid-json')))
    except (ValueError, RecursionError) as error:
        raise PreviewError('invalid-json') from error


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def json_hash(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, indent=2) + '\n')


def read_json(path, limit):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > limit:
        raise PreviewError('invalid-evidence-file')
    return strict_json(path.read_text())


def source_identity(source):
    if not isinstance(source, str) or SHA.fullmatch(source) is None:
        raise PreviewError('invalid-source-identity')


def app_manifest(app):
    if app.is_symlink() or not app.is_dir():
        raise PreviewError('invalid-app-directory')
    root = app.resolve(strict=True)
    entries = {}
    total = 0
    for directory, dirs, files in os.walk(root, followlinks=False):
        for name in sorted(dirs + files):
            if len(entries) >= MAX_APP_FILES:
                raise PreviewError('app-size-limit')
            path = Path(directory) / name
            relative = path.relative_to(root).as_posix()
            if any(ord(c) < 32 for c in relative):
                raise PreviewError('invalid-app-path')
            info = path.lstat()
            mode = stat.S_IMODE(info.st_mode)
            if stat.S_ISLNK(info.st_mode):
                target = os.readlink(path)
                if os.path.isabs(target) or any(ord(c) < 32 for c in target):
                    raise PreviewError('unsafe-app-link')
                try:
                    resolved = path.resolve(strict=True)
                except (OSError, RuntimeError) as error:
                    raise PreviewError('unsafe-app-link') from error
                if not resolved.is_relative_to(root) or resolved == root:
                    raise PreviewError('unsafe-app-link')
                entries[relative] = {'kind': 'link', 'target': target, 'mode': mode}
            elif stat.S_ISDIR(info.st_mode):
                entries[relative] = {'kind': 'directory', 'mode': mode}
            elif stat.S_ISREG(info.st_mode):
                total += info.st_size
                if total > MAX_APP_BYTES:
                    raise PreviewError('app-size-limit')
                entries[relative] = {
                    'kind': 'file', 'bytes': info.st_size, 'sha256': digest(path), 'mode': mode,
                }
            else:
                raise PreviewError('unsupported-app-file')
    return entries


def regular_file(app, name):
    path = app / name
    if path.is_symlink() or not path.is_file():
        raise PreviewError('required-app-file-missing')
    return path


def app_info(app):
    info_path = regular_file(app, 'Info.plist')
    if info_path.stat().st_size > MAX_COMMAND_BYTES:
        raise PreviewError('invalid-app-info')
    try:
        info = plistlib.loads(info_path.read_bytes())
    except (ValueError, plistlib.InvalidFileException) as error:
        raise PreviewError('invalid-app-info') from error
    if (not isinstance(info, dict) or info.get('CFBundleIdentifier') != BUNDLE_ID or
            info.get('CFBundleSupportedPlatforms') != ['iPhoneSimulator'] or
            info.get('DTPlatformName') != 'iphonesimulator' or
            not isinstance(info.get('CFBundleExecutable'), str) or
            not re.fullmatch(r'[A-Za-z0-9_-]+', info['CFBundleExecutable'])):
        raise PreviewError('non-isolated-simulator-app')
    minimum = info.get('MinimumOSVersion')
    if version_tuple(minimum) < (16, 4, 0):
        raise PreviewError('unsupported-deployment-target')
    regular_file(app, info['CFBundleExecutable'])
    return info


def version_tuple(value):
    if not isinstance(value, str) or not re.fullmatch(r'\d{1,2}\.\d{1,2}(?:\.\d{1,2})?', value):
        raise PreviewError('invalid-platform-version')
    parts = tuple(int(part) for part in value.split('.'))
    return (*parts, 0) if len(parts) == 2 else parts


def executable_metadata(commands, executable):
    architectures = commands.run(['xcrun', 'lipo', '-archs', str(executable)]).stdout.strip().split()
    if (not architectures or len(architectures) != len(set(architectures)) or
            not set(architectures) <= ARCHITECTURES):
        raise PreviewError('unsupported-executable-architecture')
    builds = commands.run(['xcrun', 'vtool', '-show-build', str(executable)]).stdout
    platforms = re.findall(r'^\s*platform\s+([A-Za-z0-9_]+)\s*$', builds, flags=re.MULTILINE)
    if len(platforms) != len(architectures) or any(p != 'IOSSIMULATOR' for p in platforms):
        raise PreviewError('non-simulator-executable')
    return sorted(architectures)


def verify_simulator_signing(app, architectures, commands):
    try:
        return signing.verify_simulator_signing(app, architectures, commands)
    except signing.SimulatorSigningError as error:
        raise PreviewError(error.reason) from None
    except PreviewError:
        raise
    except Exception:
        raise PreviewError('invalid-simulator-signing-input') from None


def archive_app(app, archive, manifest):
    with zipfile.ZipFile(archive, 'x', compression=zipfile.ZIP_DEFLATED) as target:
        for name, entry in sorted(manifest.items()):
            source = app / name
            filename = APP_NAME + '/' + name
            if entry['kind'] == 'directory':
                info = zipfile.ZipInfo(filename + '/')
                info.create_system = 3
                info.external_attr = (stat.S_IFDIR | entry['mode']) << 16
                target.writestr(info, b'')
            elif entry['kind'] == 'link':
                info = zipfile.ZipInfo(filename)
                info.create_system = 3
                info.external_attr = (stat.S_IFLNK | entry['mode']) << 16
                target.writestr(info, entry['target'].encode())
            else:
                target.write(source, filename)
    with zipfile.ZipFile(archive) as result:
        if result.testzip() is not None:
            raise PreviewError('archive-integrity-failed')


def verify_preview(products, source, output, commands):
    source_identity(source)
    if products.name != 'Release-iphonesimulator' or products.is_symlink():
        raise PreviewError('release-products-required')
    candidates = []
    for app in sorted(products.glob('*.app')):
        try:
            info = app_info(app)
        except PreviewError:
            continue
        candidates.append((app, info))
    if len(candidates) != 1:
        raise PreviewError('exactly-one-preview-required')
    app, info = candidates[0]
    manifest = app_manifest(app)
    bundle = regular_file(app, 'main.jsbundle')
    if bundle.stat().st_size < 1024:
        raise PreviewError('embedded-bundle-missing')
    architectures = executable_metadata(commands, app / info['CFBundleExecutable'])
    simulator_signing = verify_simulator_signing(app, architectures, commands)
    if output.exists():
        raise PreviewError('preview-output-must-be-new')
    output.mkdir(parents=True)
    copied = output / APP_NAME
    shutil.copytree(app, copied, symlinks=True)
    if app_manifest(copied) != manifest or app_manifest(app) != manifest:
        raise PreviewError('app-changed-during-copy')
    archive = output / '.unverified-preview.zip'
    archive_app(copied, archive, manifest)
    if app_manifest(copied) != manifest:
        raise PreviewError('app-changed-during-archive')
    evidence = {
        'version': 2, 'kind': 'ad-hoc-release-simulator-preview',
        'sourceCommit': source, 'bundleIdentifier': BUNDLE_ID,
        'configuration': 'Release', 'platform': 'iphonesimulator',
        'minimumOSVersion': info['MinimumOSVersion'], 'architectures': architectures,
        'simulatorSigning': simulator_signing,
        'app': APP_NAME, 'manifestSha256': json_hash(manifest),
        'embeddedBundle': {'bytes': bundle.stat().st_size, 'sha256': digest(bundle)},
        'archive': {'name': ARCHIVE_NAME, 'bytes': archive.stat().st_size, 'sha256': digest(archive)},
        'deviceRuntimeVerified': False, 'offlineVerified': False, 'productionRelease': False,
    }
    write_json(output / 'ios-app-manifest.json', manifest)
    write_json(output / 'ios-integrity.json', evidence)
    archive.rename(output / ARCHIVE_NAME)
    return evidence


def verify_existing_preview(artifact, source):
    source_identity(source)
    evidence = read_json(artifact / 'ios-integrity.json', 65536)
    manifest = read_json(artifact / 'ios-app-manifest.json', 8 * MAX_COMMAND_BYTES)
    fields = {'version', 'kind', 'sourceCommit', 'bundleIdentifier', 'configuration',
              'platform', 'minimumOSVersion', 'architectures', 'app', 'manifestSha256',
              'embeddedBundle', 'archive', 'deviceRuntimeVerified', 'offlineVerified', 'productionRelease',
              'simulatorSigning'}
    if (not isinstance(evidence, dict) or set(evidence) != fields or type(evidence.get('version')) is not int or evidence['version'] != 2 or
            evidence.get('sourceCommit') != source or evidence.get('bundleIdentifier') != BUNDLE_ID or
            evidence.get('kind') != 'ad-hoc-release-simulator-preview' or
            evidence.get('configuration') != 'Release' or evidence.get('platform') != 'iphonesimulator' or
            evidence.get('app') != APP_NAME or evidence.get('productionRelease') is not False or
            evidence.get('offlineVerified') is not False or evidence.get('deviceRuntimeVerified') is not False or
            not isinstance(evidence.get('architectures'), list) or
            not evidence['architectures'] or any(type(a) is not str for a in evidence['architectures']) or
            len(evidence['architectures']) != len(set(evidence['architectures'])) or
            not set(evidence['architectures']) <= ARCHITECTURES or
            evidence.get('manifestSha256') != json_hash(manifest)):
        raise PreviewError('preview-identity-mismatch')
    try:
        signing.validate_signing_evidence(evidence.get('simulatorSigning'), evidence['architectures'])
    except Exception:
        raise PreviewError('preview-signing-mismatch') from None
    app = artifact / APP_NAME
    info = app_info(app)
    if evidence.get('minimumOSVersion') != info['MinimumOSVersion']:
        raise PreviewError('preview-platform-mismatch')
    if app_manifest(app) != manifest:
        raise PreviewError('preview-files-changed')
    bundle = regular_file(app, 'main.jsbundle')
    if evidence.get('embeddedBundle') != {'bytes': bundle.stat().st_size, 'sha256': digest(bundle)}:
        raise PreviewError('preview-bundle-changed')
    archive = artifact / ARCHIVE_NAME
    if archive.is_symlink() or evidence.get('archive') != {
        'name': ARCHIVE_NAME, 'bytes': archive.stat().st_size, 'sha256': digest(archive),
    }:
        raise PreviewError('preview-archive-changed')
    return evidence, app


def select_simulator(catalog, minimum='16.4'):
    required = max((16, 4, 0), version_tuple(minimum))
    if not isinstance(catalog, dict) or not isinstance(catalog.get('runtimes'), list) or not isinstance(catalog.get('devicetypes'), list):
        raise PreviewError('invalid-simulator-inventory')
    if len(catalog['runtimes']) > 128 or len(catalog['devicetypes']) > 512:
        raise PreviewError('simulator-inventory-limit')
    for group in (catalog['runtimes'], catalog['devicetypes']):
        identifiers = [entry.get('identifier') for entry in group if isinstance(entry, dict)]
        if any(type(value) is not str for value in identifiers) or len(identifiers) != len(set(identifiers)):
            raise PreviewError('ambiguous-simulator-inventory')
    choices = []
    for runtime in catalog['runtimes']:
        if not isinstance(runtime, dict) or runtime.get('isAvailable') is not True:
            continue
        identifier = runtime.get('identifier', '')
        if not isinstance(identifier, str) or not re.fullmatch(r'com\.apple\.CoreSimulator\.SimRuntime\.iOS-\d+(?:-\d+){1,2}', identifier):
            continue
        version = version_tuple(runtime.get('version'))
        if version < required:
            continue
        encoded = (version[0] << 16) | (version[1] << 8) | version[2]
        for device in catalog['devicetypes']:
            if not isinstance(device, dict) or device.get('productFamily') != 'iPhone':
                continue
            kind = device.get('identifier', '')
            low, high = device.get('minRuntimeVersion'), device.get('maxRuntimeVersion')
            if (not isinstance(kind, str) or not re.fullmatch(r'com\.apple\.CoreSimulator\.SimDeviceType\.iPhone-[A-Za-z0-9-]{1,48}', kind) or
                    type(low) is not int or type(high) is not int or not 0 <= low <= encoded <= high <= 0xFFFFFFFF):
                continue
            choices.append((version, kind, identifier))
    if not choices:
        raise PreviewError('compatible-simulator-unavailable')
    version, kind, runtime = sorted(choices)[-1]
    return {'runtimeIdentifier': runtime, 'runtimeVersion': '.'.join(map(str, version)), 'deviceTypeIdentifier': kind}


def device_records(listing):
    groups = listing.get('devices') if isinstance(listing, dict) else None
    if not isinstance(groups, dict) or len(groups) > 256:
        raise PreviewError('invalid-device-inventory')
    result = []
    for runtime, devices in groups.items():
        if (not isinstance(runtime, str) or not re.fullmatch(r'[A-Za-z0-9._-]{1,160}', runtime) or
                not isinstance(devices, list)):
            raise PreviewError('invalid-device-inventory')
        for device in devices:
            if (not isinstance(device, dict) or not isinstance(device.get('udid'), str) or
                    UUID.fullmatch(device['udid']) is None or
                    not isinstance(device.get('name'), str) or len(device['name']) > 200 or
                    not isinstance(device.get('state'), str) or len(device['state']) > 40 or
                    type(device.get('isAvailable')) is not bool):
                raise PreviewError('invalid-device-inventory')
            result.append((runtime, device))
            if len(result) > 2000:
                raise PreviewError('device-inventory-limit')
    return result


class OwnedSimulator:
    def __init__(self, commands, selection, source):
        self.commands, self.selection = commands, selection
        self.name = 'BusinessOSV3Preview-' + source[:12] + '-' + uuid.uuid4().hex[:8]
        self.identifier = None
        self.verified_fresh = False

    def verify_owned(self, required_state=None):
        if self.identifier is None or UUID.fullmatch(self.identifier) is None:
            raise PreviewError('simulator-ownership-unavailable')
        listing = strict_json(self.commands.run(['xcrun', 'simctl', 'list', 'devices', '--json']).stdout)
        found = [(runtime, device) for runtime, device in device_records(listing)
                 if device['udid'] == self.identifier]
        if (len(found) != 1 or found[0][0] != self.selection['runtimeIdentifier'] or
                found[0][1].get('name') != self.name or found[0][1].get('isAvailable') is not True or
                (required_state and found[0][1].get('state') != required_state)):
            raise PreviewError('simulator-ownership-mismatch')
        return found[0][1]

    def create(self):
        if self.identifier is not None:
            raise PreviewError('simulator-already-created')
        self.startup_step = 'create'
        result = self.commands.run(['xcrun', 'simctl', 'create', self.name,
                                    self.selection['deviceTypeIdentifier'], self.selection['runtimeIdentifier']])
        identifier = result.stdout.strip()
        if UUID.fullmatch(identifier) is None:
            raise PreviewError('invalid-created-simulator')
        self.identifier = identifier
        self.startup_step = 'verify-shutdown'
        self.verify_owned('Shutdown')
        self.startup_step = 'boot'
        self.commands.run(['xcrun', 'simctl', 'boot', identifier], timeout=90)
        self.startup_step = 'bootstatus'
        self.commands.run(['xcrun', 'simctl', 'bootstatus', identifier, '-b'], timeout=360)
        self.startup_step = 'verify-booted'
        try:
            self.verify_owned('Booted')
        except PreviewError as error:
            if str(error) != 'command-timeout':
                raise
            # The timed-out read has settled. Repeat only the ownership read.
            self.verify_owned('Booted')
        # simctl listapps emits a property list (including OpenStep format on
        # supported Xcode versions). Let the selected Apple tool parse it; retain
        # neither that raw inventory nor any application container paths.
        self.startup_step = 'listapps'
        raw_apps = self.commands.run(['xcrun', 'simctl', 'listapps', identifier], max_bytes=4 * MAX_COMMAND_BYTES).stdout
        self.startup_step = 'parse-inventory'
        apps = strict_json(self.commands.run(
            ['plutil', '-convert', 'json', '-o', '-', '--', '-'],
            input_bytes=raw_apps.encode(), max_bytes=4 * MAX_COMMAND_BYTES,
        ).stdout)
        if not isinstance(apps, dict) or BUNDLE_ID in apps or PRODUCTION_ID in apps:
            raise PreviewError('simulator-not-fresh')
        if len(apps) > 1000 or any(
                not isinstance(key, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9.-]{1,179}', key) or
                not isinstance(value, dict) or value.get('CFBundleIdentifier') != key
                for key, value in apps.items()):
            raise PreviewError('invalid-installed-app-inventory')
        self.verified_fresh = True

    def install(self, app):
        if not self.verified_fresh:
            raise PreviewError('fresh-provenance-required')
        self.verify_owned('Booted')
        self.commands.run(['xcrun', 'simctl', 'install', self.identifier, str(app)], timeout=120)

    def cleanup(self):
        if self.identifier is None:
            return {'createdIdentifierKnown': False, 'deletedOwnedSimulator': False}
        state = self.verify_owned().get('state')
        if state == 'Booted':
            self.commands.run(['xcrun', 'simctl', 'shutdown', self.identifier], timeout=90)
        elif state != 'Shutdown':
            raise PreviewError('simulator-cleanup-state-unknown')
        self.verify_owned('Shutdown')
        self.commands.run(['xcrun', 'simctl', 'delete', self.identifier], timeout=60)
        listing = strict_json(self.commands.run(['xcrun', 'simctl', 'list', 'devices', '--json']).stdout)
        if any(device['udid'] == self.identifier for _, device in device_records(listing)):
            raise PreviewError('owned-simulator-deletion-unverified')
        return {'createdIdentifierKnown': True, 'deletedOwnedSimulator': True}


def runtime_result(log, identifier):
    lines = [line.strip() for line in log.splitlines() if line.strip().startswith(TEST_MARKER)]
    if len(lines) != 1:
        raise PreviewError('exact-runtime-result-required')
    value = strict_json(lines[0][len(TEST_MARKER):])
    flags = {'standaloneLaunch', 'localDraftRecovered', 'workspaceIsolation',
             'quotationRecovered', 'boqRecovered', 'bothWorkspacesRecovered'}
    expected = {'version', 'bundleIdentifier', 'simulatorUDID', 'observedConnectivity'} | flags
    if (not isinstance(value, dict) or set(value) != expected or type(value.get('version')) is not int or
            value['version'] != 1 or value.get('bundleIdentifier') != BUNDLE_ID or
            not isinstance(value.get('simulatorUDID'), str) or
            value['simulatorUDID'].lower() != identifier.lower() or
            value.get('observedConnectivity') not in ('network-available', 'offline') or
            any(value.get(flag) is not True for flag in flags)):
        raise PreviewError('runtime-result-mismatch')
    return value


def public_stages(log):
    result = []
    for line in log.splitlines():
        if line.strip().startswith(STAGE_MARKER):
            stage = line.strip()[len(STAGE_MARKER):]
            if stage in STAGES and len(result) < 32:
                result.append(stage)
    return result


def public_test_diagnostics(log):
    # This one committed source file contains only fixed synthetic assertions.
    # Do not retain app logs, arbitrary tool output or Simulator container paths.
    result = []
    for line in log.splitlines():
        match = re.search(r'StandalonePreviewTests\.swift:(\d{1,6}):(?:(\d{1,6}):)?\s*error:\s*(.*)$', line)
        if match and len(result) < 20:
            message = match[3].lower()
            category = 'test-source-error'
            for fragment, label in (
                ('no such module', 'module-unavailable'), ('cannot find', 'symbol-unavailable'),
                ('cannot convert', 'type-mismatch'), ('has no member', 'member-unavailable'),
                ('isolated', 'actor-isolation'), ('failed', 'assertion-failure'),
            ):
                if fragment in message:
                    category = label
                    break
            result.append({
                'source': 'StandalonePreviewTests.swift', 'line': int(match[1]),
                'column': int(match[2]) if match[2] else None,
                'category': category,
            })
    return result


def run_runtime(artifact, source, project, output, commands):
    evidence, app = verify_existing_preview(artifact, source)
    if verify_simulator_signing(app, evidence['architectures'], commands) != evidence['simulatorSigning']:
        raise PreviewError('preview-signing-mismatch')
    if project.name != 'BusinessOSPreviewRuntime.xcodeproj' or not project.is_dir() or project.is_symlink():
        raise PreviewError('fixed-test-project-required')
    if output.exists():
        raise PreviewError('runtime-output-must-be-new')
    output.mkdir(parents=True)
    summary = {
        'version': 1, 'sourceCommit': source, 'bundleIdentifier': BUNDLE_ID,
        'previewArchiveSha256': evidence['archive']['sha256'],
        'embeddedBundleSha256': evidence['embeddedBundle']['sha256'],
        'passed': False, 'offlineVerified': False, 'physicalDeviceVerified': False,
        'productionReleaseAccepted': False, 'privateApplicationDataExported': False,
        'connectivityQualification': 'Only the app indicator is observed; no network-disconnection control or offline acceptance is asserted.',
        'phase': 'host-prerequisites',
    }
    device = None
    failure = None
    try:
        host = commands.run(['uname', '-m']).stdout.strip()
        if host not in ARCHITECTURES or host not in evidence['architectures']:
            raise PreviewError('host-architecture-not-in-preview')
        metro = commands.run(['lsof', '-nP', '-iTCP:8081', '-sTCP:LISTEN'], check=False)
        if metro.code != 1 or metro.stdout or metro.stderr:
            raise PreviewError('metro-listener-not-proven-absent')
        summary['metroListenerAbsent'] = True
        catalog = strict_json(commands.run(['xcrun', 'simctl', 'list', '--json'], max_bytes=4 * MAX_COMMAND_BYTES).stdout)
        selection = select_simulator(catalog, evidence['minimumOSVersion'])
        summary['simulator'] = selection
        device = OwnedSimulator(commands, selection, source)
        summary['phase'] = 'fresh-simulator'
        device.create()
        summary['ownedSimulatorUDID'] = device.identifier
        summary['freshBeforeInstall'] = True
        verify_existing_preview(artifact, source)
        summary['phase'] = 'install-preview'
        device.install(app)
        summary['phase'] = 'xctest-runtime'
        result = commands.run([
            'xcodebuild', '-project', str(project), '-scheme', SCHEME,
            '-configuration', 'Release', '-sdk', 'iphonesimulator',
            '-destination', 'platform=iOS Simulator,id=' + device.identifier,
            # This fresh tree cannot contain another app with the development
            # bundle ID that XCTest would prefer over the installed preview.
            '-derivedDataPath', str(output / 'derived-data'),
            '-parallel-testing-enabled', 'NO', '-maximum-concurrent-test-simulator-destinations', '1',
            '-only-testing:' + TEST_METHOD, '-test-timeouts-enabled', 'YES',
            '-default-test-execution-time-allowance', '600', '-maximum-test-execution-time-allowance', '600',
            'BUSINESS_OS_EXPECTED_SIMULATOR_UDID=' + device.identifier,
            'CODE_SIGNING_ALLOWED=NO', 'CODE_SIGNING_REQUIRED=NO', 'CODE_SIGN_IDENTITY=', 'test',
        ], timeout=1200, max_bytes=MAX_BUILD_OUTPUT_BYTES, check=False)
        summary['xcodebuildExitCode'] = result.code
        summary['stages'] = public_stages(result.stdout)
        summary['testDiagnostics'] = public_test_diagnostics(result.stdout + '\n' + result.stderr)
        if result.code != 0:
            raise PreviewError('runtime-xcodebuild-failed')
        summary['checks'] = runtime_result(result.stdout, device.identifier)
        summary['phase'] = 'post-runtime-integrity'
        device.verify_owned('Booted')
        verify_existing_preview(artifact, source)
        summary['hostPreviewUnchanged'] = True
    except BaseException as error:
        failure = error
        if device and summary['phase'] == 'fresh-simulator':
            summary['simulatorStep'] = getattr(device, 'startup_step', 'initialization')
        summary['failure'] = str(error) if isinstance(error, PreviewError) else 'unexpected-harness-error'
    finally:
        summary['commandGroupSettled'] = getattr(commands, 'settled', True) is True
        try:
            summary['cleanup'] = device.cleanup() if device else {'createdIdentifierKnown': False, 'deletedOwnedSimulator': False}
        except BaseException:
            summary['cleanup'] = {'createdIdentifierKnown': bool(device and device.identifier), 'deletedOwnedSimulator': False}
            summary['cleanupFailure'] = 'owned-simulator-cleanup-unverified'
            failure = failure or PreviewError('owned-simulator-cleanup-unverified')
        summary['passed'] = (
            failure is None and 'checks' in summary and
            summary.get('hostPreviewUnchanged') is True and
            summary.get('freshBeforeInstall') is True and
            summary.get('metroListenerAbsent') is True and
            summary['cleanup']['deletedOwnedSimulator'] is True
        )
        if not summary['passed'] and failure is None:
            failure = PreviewError('runtime-evidence-incomplete')
            summary['failure'] = 'runtime-evidence-incomplete'
        if summary['passed']:
            summary['phase'] = 'complete'
        write_json(output / ('ios-runtime.json' if summary['passed'] else 'ios-runtime-failure.json'), summary)
    if failure:
        raise PreviewError(summary.get('failure', 'owned-simulator-cleanup-unverified')) from failure
    return summary


def write_preview_verification_failure(output, source, error, commands):
    """A failed preview gate stays fatal; only fixed diagnostics are published."""
    if output is None or output.exists() or output.is_symlink():
        return
    reason = str(error) if isinstance(error, PreviewError) else ''
    allowed = signing.SIGNING_FAILURES | {
        'command-failed', 'command-timeout', 'command-group-unsettled',
        'command-descendants-remained', 'command-output-limit',
        'preview-signing-mismatch',
    }
    report = {
        'version': 1,
        'sourceCommit': source if type(source) is str and SHA.fullmatch(source) else None,
        'phase': 'preview-verification',
        'failure': reason if reason in allowed else 'preview-verification-failed',
        'passed': False, 'offlineVerified': False, 'physicalDeviceVerified': False,
        'productionReleaseAccepted': False, 'privateApplicationDataExported': False,
        'commandGroupSettled': getattr(commands, 'settled', False) is True,
        'cleanup': {'createdIdentifierKnown': False, 'deletedOwnedSimulator': False},
    }
    try:
        output.mkdir(parents=True)
        write_json(output / 'ios-runtime-failure.json', report)
    except OSError:
        pass


def main():
    parser = argparse.ArgumentParser()
    sub = parser.add_subparsers(dest='operation', required=True)
    build = sub.add_parser('verify')
    build.add_argument('--products', type=Path, required=True)
    build.add_argument('--source', required=True)
    build.add_argument('--output', type=Path, required=True)
    build.add_argument('--diagnostic-output', type=Path)
    runtime = sub.add_parser('runtime')
    runtime.add_argument('--artifact', type=Path, required=True)
    runtime.add_argument('--source', required=True)
    runtime.add_argument('--project', type=Path, required=True)
    runtime.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    if args.operation == 'verify':
        commands = Commands()
        try:
            result = verify_preview(args.products, args.source, args.output, commands)
        except Exception as error:
            write_preview_verification_failure(args.diagnostic_output, args.source, error, commands)
            if isinstance(error, PreviewError):
                raise
            raise PreviewError('preview-verification-failed') from None
    else:
        commands = Commands()
        try:
            result = run_runtime(args.artifact, args.source, args.project, args.output, commands)
        except Exception as error:
            # Existing runtime reports remain authoritative and are never
            # replaced. This covers signing/identity failures before setup.
            write_preview_verification_failure(args.output, args.source, error, commands)
            if isinstance(error, PreviewError):
                raise
            raise PreviewError('preview-verification-failed') from None
    print(json.dumps(result, indent=2))


if __name__ == '__main__':
    main()
