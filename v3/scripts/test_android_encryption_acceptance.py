"""Finite synthetic filesystem/protocol fixtures, not Android execution proof."""
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

import android_encryption_acceptance as native

SOURCE = 'a' * 40
DIGEST = 'b' * 64


class Device:
    serial = 'emulator-5554'
    synthetic_ui_allowed = True

    def __init__(self):
        self.uid = '2000'
        self.events = []
        self.root_available = True
        self.restore_available = True
        self.production = False
        self.package_value = 'package:' + native.PACKAGE + ' uid:10001\n'

    def require_emulator(self):
        self.events.append('qemu')
        return {'ro.kernel.qemu': '1', 'ro.boot.qemu': '1'}

    def shell_uid(self):
        return self.uid

    def adb_result(self, *args, check=True):
        if args == ('unroot',):
            return subprocess.CompletedProcess([], 0, self.adb(*args, check=check), '')
        self.events.append(args)
        if args == ('root',):
            if self.root_available:
                self.uid = '0'
            return subprocess.CompletedProcess([], 0 if self.root_available else 1, '', '')
        raise AssertionError(args)

    def adb(self, *args, check=True):
        self.events.append(args)
        if args == ('unroot',):
            if self.restore_available:
                self.uid = '2000'
            return ''
        if args == ('wait-for-device',):
            return ''
        if args in (('shell', 'pidof', native.PACKAGE), ('shell', 'am', 'force-stop', native.PACKAGE)):
            return ''
        if args == ('shell', 'pm', 'list', 'packages', '-U', '--user', '0', native.PACKAGE):
            return self.package_value
        if args == ('shell', 'pm', 'path', native.PRODUCTION_PACKAGE):
            return 'package:production.apk' if self.production else ''
        raise AssertionError(args)


def runtime():
    return {
        'sourceCommit': SOURCE, 'emulator': 'emulator-5554',
        'freshBeforeProbe': True, 'freshBeforeInstall': True,
        'originalShellUidRestored': True,
        'publicProperties': {'ro.kernel.qemu': '1', 'ro.boot.qemu': '1', 'ro.build.version.sdk': '35'},
        'rootCapability': {'available': True, 'originalUid': '2000', 'observedUid': '0', 'restoredUid': '2000'},
    }


class FilesystemFixture:
    """Run the generated shell over real opaque temporary files.

    Only the Android UID/root/SELinux observations are shims; cp/mv/cmp/grep,
    hashing, file/link/mode checks and finally restoration execute for real.
    No fixture bytes are claimed to be an actual SQLCipher database or key.
    """
    def __init__(self, case='wrong-workspace-key'):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name)
        self.app = self.base / 'app'
        for directory in (self.app, self.app / 'files', self.app / 'files/SQLite', self.app / 'shared_prefs'):
            directory.mkdir(exist_ok=True, mode=0o700)
        self.shims = self.base / 'bin'
        self.shims.mkdir()
        self.scripts = []
        self.fail_after_displace = False
        self.wrong_uid = False
        self.device = Device()
        self.files = native.NativeFiles(self.device, SOURCE, case)
        for name, path, _ in native.fixed_slots():
            if name in ('a-db', 'a-wal', 'a-shm', 'b-db', 'secure', 'secure-bak'):
                value = (b'\x80OPAQUE-SYNTHETIC-' + name.encode() + b'\x00') * 256
                p = self.local(path)
                p.write_bytes(value)
                p.chmod(0o600)
        self.before = self.snapshot()
        self.write_shim('id', '#!/bin/sh\nprintf \'0\\n\'\n')
        self.write_shim('pidof', '#!/bin/sh\nexit 1\n')
        self.write_shim('restorecon', '#!/bin/sh\nexit 0\n')
        actual_stat = shutil.which('stat')
        self.write_shim('stat', f'''#!/bin/sh
if [ "$1" = -c ] && [ "$2" = %C ]; then
  printf 'u:object_r:app_data_file:s0:c1,c2\\n'
  exit 0
fi
if [ "$1" = -c ] && [ "$2" = %u ]; then
  case "${{3##*/}}" in .v3-encryption-*) printf '0\\n'; exit 0 ;; esac
  case "$3" in *-control/*) printf '0\\n'; exit 0 ;; esac
fi
exec {shlex.quote(actual_stat)} "$@"
''')

    def write_shim(self, name, value):
        p = self.shims / name
        p.write_text(value)
        p.chmod(0o700)

    def local(self, path):
        assert path.startswith(native.APP_ROOT + '/')
        return self.app / path[len(native.APP_ROOT) + 1:]

    def snapshot(self):
        return {
            name: self.local(path).read_bytes() if self.local(path).is_file() else None
            for name, path, _ in native.fixed_slots()
        }

    def translated(self, script):
        script = script.replace(native.APP_ROOT, str(self.app)).replace(native.APP_ALIAS, str(self.app))
        script = script.replace('uid=10001\n', 'uid=' + str(os.getuid() + int(self.wrong_uid)) + '\n')
        return script

    def environment(self):
        return {**os.environ, 'PATH': str(self.shims) + os.pathsep + os.environ['PATH']}

    def run(self, serial, script):
        self.scripts.append(script)
        assert serial == 'emulator-5554'
        assert len(script.encode()) <= 32768
        script = self.translated(script)
        if self.fail_after_displace and '.displaced' in script:
            self.fail_after_displace = False
            script = script.replace('; fi\n', '; exit 73; fi\n', 1)
        process = subprocess.run(['/bin/sh', '-s'], input=script, text=True, capture_output=True, env=self.environment(), timeout=10)
        if process.returncode:
            raise native.EncryptionAcceptanceError('filesystem-guard')
        return process.stdout

    def __enter__(self):
        self.patcher = patch.object(native, 'bounded_private_command', side_effect=self.run)
        self.patcher.start()
        return self

    def __exit__(self, *_):
        self.patcher.stop()
        self.temp.cleanup()


class FixedScopeAndProvenance(unittest.TestCase):
    def test_scope_paths_match_the_existing_native_algorithm_and_public_fixture_ids(self):
        self.assertEqual(native.scope_digest(native.SCOPES[0]), 'bde7c0ab3fb67c76d587581950013f586ac7e2be1070c76f75fd1455fabfebed')
        self.assertEqual(native.scope_digest(native.SCOPES[1]), '556bf4df134781128c520dd9e603ccaf8c29bbea774cd2ac5877be717b501862')
        root = Path(__file__).parents[2]
        source = (root / 'apps/universal/src/data/workspace-store.native.ts').read_text()
        fixture = (root / 'apps/universal/src/data/demo-workspace.ts').read_text()
        session = (root / 'apps/universal/src/data/workspace-session.ts').read_text()
        self.assertIn(native.STORAGE_PREFIX + '${error.stage}.', session)
        self.assertEqual(set(native.STORAGE_STAGES), set(native.CASE_NAMES))
        for stage in native.STORAGE_STAGES.values():
            self.assertIn("stage = '" + stage + "'", source)
        # Check the exact scope fields and their order, independent of indentation.
        self.assertIn('JSON.stringify([options.access.kind,options.scope.userId,options.scope.organizationId,])', ''.join(source.split()))
        self.assertIn('`business-os-v3-${options.access.kind}-${digest}.sqlite`', source)
        for scope in native.SCOPES:
            for identity in scope:
                self.assertIn(identity, fixture)
        with self.assertRaises(native.EncryptionAcceptanceError):
            native.scope_digest(('arbitrary-user', 'arbitrary-org'))
        for _, path, _ in native.fixed_slots():
            self.assertTrue(path.startswith('/data/user/0/' + native.PACKAGE + '/'))
            self.assertNotIn(native.PRODUCTION_PACKAGE, path)

    def test_fresh_qemu_actual_root_original_uid_and_api35_are_all_mandatory(self):
        self.assertEqual(native.validate_runtime(Device(), SOURCE, runtime()), '2000')
        variants = []
        for key in ('freshBeforeProbe', 'freshBeforeInstall', 'originalShellUidRestored'):
            d = runtime(); d[key] = False; variants.append(d)
        for key, value in (('available', False), ('observedUid', '2000'), ('restoredUid', '0')):
            d = runtime(); d['rootCapability'][key] = value; variants.append(d)
        for key, value in (('ro.build.version.sdk', '34'), ('ro.kernel.qemu', '0')):
            d = runtime(); d['publicProperties'][key] = value
            if key == 'ro.kernel.qemu': d['publicProperties']['ro.boot.qemu'] = '0'
            variants.append(d)
        d = runtime(); d['sourceCommit'] = 'c' * 40; variants.append(d)
        for d in variants:
            device = Device()
            with self.assertRaises(native.EncryptionAcceptanceError):
                native.validate_runtime(device, SOURCE, d)
            self.assertEqual(device.events, [])

    def test_root_action_restores_original_uid_when_the_action_fails(self):
        device = Device()
        def action():
            self.assertEqual(device.uid, '0')
            raise native.EncryptionAcceptanceError('preservation')
        with self.assertRaises(native.EncryptionAcceptanceError) as caught:
            native.under_root(device, '2000', action)
        self.assertEqual(caught.exception.reason, 'preservation')
        self.assertEqual(device.uid, '2000')
        self.assertIn(('unroot',), device.events)
        self.assertIn(('wait-for-device',), device.events)

    def test_delayed_emulator_identity_does_not_replay_private_work(self):
        device = Device()
        action = Mock(return_value='ok')
        with patch.object(device, 'shell_uid', side_effect=['2000', '2000', '2000', '0', '0', '2000']), patch.object(native.time, 'sleep'):
            self.assertEqual(native.under_root(device, '2000', action), 'ok')
        action.assert_called_once_with()
        self.assertEqual(device.events.count(('root',)), 1)
        self.assertEqual(device.events.count(('unroot',)), 1)
        self.assertEqual(device.uid, '2000')

    def test_unroot_disconnect_requires_the_original_uid_after_private_action(self):
        closed = 'adb: unable to connect for unroot: closed'
        for stderr, restored, accepted in (
            (closed, '2000', True),
            (closed, '0', False),
            ('adb: unexpected failure', '2000', False),
        ):
            with self.subTest(restored=restored, accepted=accepted):
                device = Device()
                original = device.adb_result
                action = Mock(return_value='verified')

                def adb_result(*args, check=True):
                    if args == ('unroot',):
                        device.uid = restored
                        return subprocess.CompletedProcess([], 1, '', stderr)
                    return original(*args, check=check)

                with patch.object(device, 'adb_result', side_effect=adb_result) as adb, patch.object(native.time, 'sleep'):
                    if accepted:
                        self.assertEqual(native.under_root(device, '2000', action), 'verified')
                    else:
                        with self.assertRaises(native.EncryptionAcceptanceError) as caught:
                            native.under_root(device, '2000', action)
                        self.assertEqual(caught.exception.reason, 'shell-restoration')
                        self.assertEqual(caught.exception.command_exit_code, 1)
                self.assertEqual([call.args for call in adb.call_args_list], [('root',), ('unroot',)])
                action.assert_called_once_with()

    def test_stale_shell_identity_never_runs_private_action(self):
        device = Device()
        action = Mock()
        with patch.object(device, 'shell_uid', return_value='2000'), patch.object(native.time, 'sleep') as sleep:
            with self.assertRaises(native.EncryptionAcceptanceError) as caught:
                native.under_root(device, '2000', action)
            self.assertEqual(caught.exception.reason, 'root-unavailable')
            self.assertEqual(sleep.call_count, 11)
        action.assert_not_called()
        self.assertEqual(device.uid, '2000')

    def test_unavailable_root_or_failed_restoration_cannot_pass(self):
        device = Device(); device.root_available = False
        action = Mock()
        with self.assertRaises(native.EncryptionAcceptanceError) as caught:
            native.under_root(device, '2000', action)
        self.assertEqual(caught.exception.reason, 'root-unavailable')
        self.assertEqual(caught.exception.root_exit_code, 1)
        action.assert_not_called()
        self.assertEqual(device.uid, '2000')
        self.assertEqual(device.events.count(('root',)), 1)
        device = Device(); device.restore_available = False
        with patch.object(native.time, 'sleep'), self.assertRaises(native.EncryptionAcceptanceError) as caught:
            native.under_root(device, '2000', lambda: True)
        self.assertEqual(caught.exception.reason, 'shell-restoration')

    def test_transient_root_transport_retries_only_elevation_and_never_private_work(self):
        device = Device()
        original = device.adb_result
        action = Mock(return_value='verified')
        attempts = []

        def root(*args, check=True):
            if args != ('root',):
                return original(*args, check=check)
            attempts.append(args)
            if len(attempts) == 1:
                return subprocess.CompletedProcess([], 1, '', 'adb: unable to connect for root: closed\n')
            return original(*args, check=check)

        with patch.object(device, 'adb_result', side_effect=root), patch.object(native.time, 'sleep'):
            self.assertEqual(native.under_root(device, '2000', action), 'verified')
        self.assertEqual(attempts, [('root',), ('root',)])
        action.assert_called_once_with()
        self.assertEqual(device.uid, '2000')

    def test_transport_retry_cannot_run_private_work_on_exhaustion_or_ambiguous_root(self):
        for change_identity in (False, True):
            device = Device()
            original = device.adb_result
            action = Mock()

            def root(*args, check=True):
                if args != ('root',):
                    return original(*args, check=check)
                if change_identity:
                    device.uid = '0'
                return subprocess.CompletedProcess([], 1, '', 'adb: device offline')

            with patch.object(device, 'adb_result', side_effect=root) as command, patch.object(native.time, 'sleep'):
                with self.assertRaises(native.EncryptionAcceptanceError):
                    native.under_root(device, '2000', action)
                self.assertEqual(command.call_count, 2 if change_identity else 4)
            action.assert_not_called()
            self.assertEqual(device.uid, '2000')

    def test_root_transport_diagnostics_are_exact_bounded_and_public(self):
        cases = (
            ('adb: device offline', 'device-offline', True),
            ('error: device offline', 'device-offline', True),
            ("adb: device 'emulator-5554' not found", 'device-not-found', True),
            ('adb: no devices/emulators found', 'no-devices', True),
            ('adb: unable to connect for root: closed', 'connection-closed', True),
            ('adbd cannot run as root in production builds', 'production-build-refusal', False),
            ('', 'empty-output', False),
            ('PRIVATE /data/user/0/keys', 'unclassified', False),
            ('adb: device offline\nPRIVATE', 'unclassified', False),
            ('PRIVATE' * 1000, 'unclassified', False),
        )
        for message, expected, retryable in cases:
            with self.subTest(expected=expected, retryable=retryable):
                result = subprocess.CompletedProcess([], 1, '', message)
                observed = native.root_transport_classification(result, Device.serial)
                self.assertEqual(observed, expected)
                self.assertEqual(native.transient_root_transport(result, Device.serial), retryable)
                self.assertNotIn('PRIVATE', observed)
                self.assertNotIn('emulator-', observed)
        result = subprocess.CompletedProcess([], 1, 'PRIVATE', 'adb: device offline')
        self.assertEqual(native.root_transport_classification(result, Device.serial), 'unclassified')
        self.assertEqual(native.root_transport_classification(result, '/data/PRIVATE'), 'unclassified')
        for invalid in (b'PRIVATE', 1, ['PRIVATE']):
            result = subprocess.CompletedProcess([], 1, invalid, None)
            self.assertEqual(native.root_transport_classification(result, Device.serial), 'unclassified')

    def test_root_attempt_diagnostics_do_not_change_retry_limits_or_private_actions(self):
        cases = (
            ('adb: device offline', False, 3, 'device-offline'),
            ('adb: device offline', True, 1, 'device-offline'),
            ('adb: unable to connect for root: closed', False, 3, 'connection-closed'),
            ('adbd cannot run as root in production builds', False, 1, 'production-build-refusal'),
            ('PRIVATE', False, 1, 'unclassified'),
        )
        for message, change_identity, expected_attempts, transport in cases:
            with self.subTest(transport=transport, changed_identity=change_identity):
                device = Device()
                original = device.adb_result
                action = Mock()
                def root(*args, check=True):
                    if args != ('root',):
                        return original(*args, check=check)
                    if change_identity:
                        device.uid = '0'
                    return subprocess.CompletedProcess([], 1, '', message)
                with patch.object(device, 'adb_result', side_effect=root) as command, patch.object(native.time, 'sleep') as sleep:
                    with self.assertRaises(native.EncryptionAcceptanceError) as caught:
                        native.under_root(device, '2000', action)
                self.assertEqual(command.call_count, expected_attempts + 1)
                self.assertEqual(sleep.call_count, expected_attempts - 1)
                self.assertEqual(caught.exception.reason, 'root-unavailable')
                self.assertEqual(caught.exception.root_exit_code, 1)
                self.assertEqual(native.failure_detail(caught.exception, 'preservation')['rootAttempt'], {
                    'count': expected_attempts, 'transport': transport,
                })
                self.assertNotIn('PRIVATE', str(caught.exception))
                action.assert_not_called()
                self.assertEqual(device.uid, '2000')
                self.assertEqual(device.events.count(('unroot',)), 1)

    def test_root_disconnect_accepts_only_a_confirmed_transition(self):
        device = Device()
        original = device.adb_result
        action = Mock(return_value='verified')

        def adb_result(*args, check=True):
            if args == ('root',):
                device.uid = '0'
                return subprocess.CompletedProcess([], 1, '', 'adb: unable to connect for root: closed')
            return original(*args, check=check)

        with patch.object(device, 'adb_result', side_effect=adb_result) as commands:
            self.assertEqual(native.under_root(device, '2000', action), 'verified')
        self.assertEqual([call.args for call in commands.call_args_list], [('root',), ('unroot',)])
        action.assert_called_once_with()
        self.assertEqual(device.uid, '2000')

    def test_public_package_uid_is_exact_and_production_package_is_forbidden(self):
        for value in ('package:other uid:10001\n', 'package:' + native.PACKAGE + ' uid:20001\n',
                      'package:' + native.PACKAGE + ' uid:10001\nextra\n'):
            device = Device(); device.package_value = value
            with self.assertRaises(native.EncryptionAcceptanceError):
                native.NativeFiles(device, SOURCE, 'missing-key').identify()
        device = Device(); device.production = True
        with self.assertRaises(native.EncryptionAcceptanceError):
            native.NativeFiles(device, SOURCE, 'missing-key').identify()

    def test_manifest_rejects_unknown_missing_duplicate_and_oversize_rows(self):
        value = '\n'.join(name + ':absent' for name, _, _ in native.fixed_slots()) + '\n'
        self.assertEqual(len(native.parse_manifest(value)), 10)
        for bad in (value + 'private-bytes\n', value + 'a-db:absent\n', value.replace('a-db:absent\n', ''),
                    value.replace('a-db:absent', 'a-db:999999999:' + 'a' * 64), 'PRIVATE' * 2000):
            with self.assertRaises(native.EncryptionAcceptanceError):
                native.parse_manifest(bad)


class OpaqueFilesystemChecks(unittest.TestCase):
    def test_wrong_key_swap_and_finally_restore_use_real_opaque_files(self):
        with FilesystemFixture() as f:
            original = f.files.prepare()
            self.assertTrue(original['a-db'])
            f.files.mutate()
            altered = f.snapshot()
            self.assertEqual(altered['a-db'], f.before['b-db'])
            self.assertIsNone(altered['a-wal'])
            self.assertEqual(altered['secure'], f.before['secure'])
            self.assertTrue(f.files.verify_failure_preserved())
            self.assertTrue(f.files.restore())
            self.assertTrue(f.snapshot() == f.before, 'Every original opaque file must be restored')
            self.assertTrue(f.local(f.files.backup + '/a-db').is_file())
            self.assertTrue(f.files.restored)

    def test_missing_key_withholds_both_xml_and_backup_then_restores_exact_values(self):
        with FilesystemFixture('missing-key') as f:
            f.files.prepare(); f.files.mutate()
            self.assertIsNone(f.snapshot()['secure'])
            self.assertIsNone(f.snapshot()['secure-bak'])
            self.assertTrue(f.files.verify_failure_preserved())
            f.files.restore()
            self.assertTrue(f.snapshot() == f.before, 'Every original opaque file must be restored')

    def test_partial_mutation_failure_still_restores_every_original(self):
        with FilesystemFixture() as f:
            f.files.prepare()
            f.fail_after_displace = True
            with self.assertRaises(native.EncryptionAcceptanceError):
                f.files.mutate()
            self.assertTrue(f.files.mutation_attempted)
            self.assertFalse(f.snapshot() == f.before, 'Fixture must interrupt after a real displacement')
            f.files.restore()
            self.assertTrue(f.snapshot() == f.before, 'Every original opaque file must be restored')

    def test_data_change_or_a_replacement_key_is_failure_even_if_restore_succeeds(self):
        for case, slot in (('wrong-workspace-key', 'a-db'), ('missing-key', 'secure')):
            with FilesystemFixture(case) as f:
                f.files.prepare(); f.files.mutate()
                path = next(path for name, path, _ in native.fixed_slots() if name == slot)
                p = f.local(path); p.write_bytes(b'WRONG-REPLACEMENT'); p.chmod(0o600)
                with self.assertRaises(native.EncryptionAcceptanceError) as caught:
                    f.files.verify_failure_preserved()
                self.assertEqual(caught.exception.reason, 'preservation')
                self.assertEqual(caught.exception.changed_slots, [slot])
                self.assertEqual(f.files.preservation_changes, [{
                    'slot': slot, 'beforePresent': case != 'missing-key',
                    'afterPresent': True, 'contentChanged': case != 'missing-key',
                }])
                f.files.restore()
                self.assertTrue(f.snapshot() == f.before, 'Every original opaque file must be restored')

    def test_removed_committed_slot_remains_a_failure_with_presence_only_diagnostic(self):
        with FilesystemFixture() as f:
            f.files.prepare(); f.files.mutate()
            f.local(native.fixed_slots()[0][1]).unlink()
            with self.assertRaises(native.EncryptionAcceptanceError) as caught:
                f.files.verify_failure_preserved()
            self.assertEqual(caught.exception.reason, 'preservation')
            self.assertEqual(f.files.preservation_changes, [{
                'slot': 'a-db', 'beforePresent': True, 'afterPresent': False,
                'contentChanged': False,
            }])
            f.files.restore()
            self.assertTrue(f.snapshot() == f.before, 'Every original opaque file must be restored')

    def test_preservation_diagnostic_is_bounded_to_fixed_slot_names_and_booleans(self):
        files = native.NativeFiles(Device(), SOURCE, 'missing-key')
        files.mutated = {name: {'bytes': 17, 'sha256': 'a' * 64} for name, _, _ in native.fixed_slots()}
        current = {name: {'bytes': 23, 'sha256': 'b' * 64} for name, _, _ in native.fixed_slots()}
        files.mutated['private-unrecognized-path'] = {'secret': 'do-not-export'}
        current['private-unrecognized-path'] = {'secret': 'also-private'}
        files.run = Mock(return_value=current)
        with self.assertRaises(native.EncryptionAcceptanceError) as caught:
            files.verify_failure_preserved()
        self.assertEqual(caught.exception.reason, 'preservation')
        expected = ('a-db', 'a-wal', 'b-db', 'b-wal', 'secure', 'secure-bak')
        self.assertEqual(files.preservation_changes, [{
            'slot': name, 'beforePresent': True, 'afterPresent': True,
            'contentChanged': True,
        } for name in expected])
        encoded = json.dumps(files.preservation_changes)
        for private in ('sha256', 'bytes', 'secret', 'private', 'a' * 64, 'b' * 64):
            self.assertNotIn(private, encoded)

    def test_unchanged_committed_slots_have_no_change_diagnostic(self):
        files = native.NativeFiles(Device(), SOURCE, 'missing-key')
        files.mutated = {name: None for name, _, _ in native.fixed_slots()}
        files.run = Mock(return_value=dict(files.mutated))
        self.assertTrue(files.verify_failure_preserved())
        self.assertEqual(files.preservation_changes, [])

    def test_source_symlink_hardlink_world_write_and_wrong_owner_are_rejected(self):
        for kind in ('symlink', 'hardlink', 'mode', 'owner'):
            with self.subTest(kind=kind), FilesystemFixture() as f:
                path = f.local(native.fixed_slots()[0][1])
                if kind == 'symlink':
                    path.unlink(); path.symlink_to(f.base / 'outside')
                elif kind == 'hardlink':
                    os.link(path, f.base / 'outside')
                elif kind == 'mode':
                    path.chmod(0o666)
                else:
                    f.wrong_uid = True
                with self.assertRaises(native.EncryptionAcceptanceError):
                    f.files.prepare()
                self.assertFalse(f.files.mutation_attempted)

    def test_plaintext_canary_and_sqlite_header_are_rejected_before_mutation(self):
        for value in (native.CANARIES[0].encode(), b'SQLite format 3\x00' + b'\x00' * 100):
            with FilesystemFixture() as f:
                f.local(native.fixed_slots()[0][1]).write_bytes(value)
                with self.assertRaises(native.EncryptionAcceptanceError):
                    f.files.prepare()
                self.assertFalse(f.files.mutation_attempted)

    def test_backup_tampering_is_rejected_before_restoration_changes_any_current_file(self):
        with FilesystemFixture() as f:
            f.files.prepare(); f.files.mutate()
            current = f.snapshot()
            f.local(f.files.backup + '/b-db').write_bytes(b'tampered opaque backup')
            with self.assertRaises(native.EncryptionAcceptanceError):
                f.files.restore()
            self.assertTrue(f.snapshot() == current, 'Prevalidation must not change any live file')
            self.assertFalse(f.files.restored)

    def capture_mutation(self, f):
        captured = []
        def delayed(serial, script):
            captured.append(script)
            raise native.EncryptionAcceptanceError('command-timeout')
        with patch.object(native, 'bounded_private_command', side_effect=delayed):
            with self.assertRaises(native.EncryptionAcceptanceError):
                f.files.mutate()
        self.assertEqual(len(captured), 1)
        return captured[0]

    def test_a_delayed_mutator_cannot_run_after_restoration_retired_its_phase(self):
        with FilesystemFixture() as f:
            f.files.prepare()
            delayed = self.capture_mutation(f)
            f.files.restore()
            self.assertTrue(f.snapshot() == f.before)
            output = f.run('emulator-5554', delayed)
            self.assertTrue(output.strip().endswith(':failed'))
            self.assertTrue(f.snapshot() == f.before, 'A late remote shell must not replace repaired files')
            self.assertEqual(f.local(f.files.control + '/STATE').read_text(), 'restored\n')

    def test_a_still_running_remote_mutator_blocks_restoration_until_it_finishes(self):
        with FilesystemFixture() as f:
            f.files.prepare()
            delayed = self.capture_mutation(f)
            marker, release = f.base / 'entered', f.base / 'release'
            pause = f'printf entered > {shlex.quote(str(marker))}\nwhile [ ! -f {shlex.quote(str(release))} ]; do sleep 0.02; done\n'
            script = f.translated(delayed).replace('set +e\n(\nset -eu\n', 'set +e\n(\nset -eu\n' + pause, 1)
            p = f.base / 'remote.sh'; p.write_text(script)
            process = subprocess.Popen(['/bin/sh', str(p)], stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=f.environment())
            try:
                deadline = time.monotonic() + 3
                while not marker.exists() and time.monotonic() < deadline:
                    time.sleep(0.01)
                self.assertTrue(marker.exists())
                with self.assertRaises(native.EncryptionAcceptanceError):
                    f.files.restore()
                self.assertFalse(f.files.restored)
                self.assertTrue(f.local(f.files.control + '/lock').is_dir())
                self.assertTrue(f.snapshot() == f.before, 'Restore must not race an active remote owner')
                release.touch()
                stdout, _ = process.communicate(timeout=5)
                self.assertEqual(process.returncode, 0)
                self.assertTrue(stdout.strip().endswith(b':ok'))
                self.assertFalse(f.local(f.files.control + '/lock').exists())
                # Explicit fixture cleanup only, after observed remote completion.
                f.files.restore()
                self.assertTrue(f.snapshot() == f.before)
            finally:
                release.touch(exist_ok=True)
                if process.poll() is None: process.kill()
                process.communicate(timeout=5)

    def test_a_stale_unknown_owner_lock_is_never_removed_to_force_restoration(self):
        with FilesystemFixture() as f:
            f.files.prepare()
            self.capture_mutation(f)
            lock = f.local(f.files.control + '/lock')
            lock.mkdir(mode=0o700)
            (lock / 'OWNER').write_text('unknown-still-running-command')
            with self.assertRaises(native.EncryptionAcceptanceError):
                f.files.restore()
            self.assertTrue(lock.is_dir())
            self.assertFalse(f.files.restored)
            self.assertTrue(f.snapshot() == f.before)

    def test_a_signalled_remote_owner_leaves_its_lock_even_if_an_orphan_finishes(self):
        with FilesystemFixture() as f:
            f.files.prepare()
            delayed = self.capture_mutation(f)
            script = f.translated(delayed).replace('set +e\n(\nset -eu\n', 'set +e\n(\nset -eu\nkill -TERM $$\n', 1)
            result = subprocess.run(['/bin/sh', '-s'], input=script, text=True, capture_output=True, env=f.environment(), timeout=5)
            self.assertEqual(result.returncode, -15)
            self.assertTrue(f.local(f.files.control + '/lock').is_dir())
            with self.assertRaises(native.EncryptionAcceptanceError):
                f.files.restore()
            self.assertFalse(f.files.restored)

    def test_missing_terminal_ack_is_unknown_and_explicit_restore_still_retires_a_completed_mutation(self):
        with FilesystemFixture() as f:
            f.files.prepare()
            def lose_ack(serial, script):
                value = f.run(serial, script)
                return '\n'.join(value.splitlines()[:-1]) + '\n'
            with patch.object(native, 'bounded_private_command', side_effect=lose_ack):
                with self.assertRaises(native.EncryptionAcceptanceError) as caught:
                    f.files.mutate()
            self.assertEqual(caught.exception.reason, 'command-output')
            self.assertIsNone(f.files.mutated)
            self.assertEqual(f.local(f.files.control + '/STATE').read_text(), 'mutated\n')
            f.files.restore()
            self.assertTrue(f.snapshot() == f.before)

    def test_backup_symlink_and_existing_backup_are_not_trusted(self):
        with FilesystemFixture() as f:
            backup = f.local(f.files.backup)
            backup.mkdir(mode=0o700)
            with self.assertRaises(native.EncryptionAcceptanceError):
                f.files.prepare()
        with FilesystemFixture() as f:
            f.files.prepare(); f.files.mutate()
            path = f.local(f.files.backup + '/a-db')
            path.unlink(); path.symlink_to(f.base / 'outside')
            current = f.snapshot()
            with self.assertRaises(native.EncryptionAcceptanceError):
                f.files.restore()
            self.assertTrue(f.snapshot() == current, 'Prevalidation must not change any live file')

    def test_failed_selinux_restoration_cannot_claim_a_repaired_workspace(self):
        with FilesystemFixture() as f:
            f.files.prepare(); f.files.mutate()
            f.write_shim('restorecon', '#!/bin/sh\nexit 1\n')
            with self.assertRaises(native.EncryptionAcceptanceError):
                f.files.restore()
            self.assertFalse(f.files.restored)


class BoundedCommandChecks(unittest.TestCase):
    def run_process(self, script, timeout=None):
        original = subprocess.Popen
        processes, commands = [], []
        def fixture(command, **options):
            commands.append(command)
            process = original([sys.executable, '-c', script], **options)
            processes.append(process)
            return process
        try:
            with patch.object(native.subprocess, 'Popen', side_effect=fixture):
                if timeout is None:
                    return native.bounded_private_command('emulator-5554', 'fixed synthetic script')
                with patch.object(native, 'COMMAND_TIMEOUT', timeout):
                    return native.bounded_private_command('emulator-5554', 'fixed synthetic script')
        finally:
            self.assertEqual(commands, [['adb', '-s', 'emulator-5554', 'shell', 'sh', '-s']])
            self.assertTrue(all(process.poll() is not None for process in processes))

    def test_fixed_stdin_command_returns_only_bounded_ascii_metadata(self):
        self.assertEqual(self.run_process('print("a-db:absent")'), 'a-db:absent\n')

    def test_private_stdout_stderr_timeout_and_command_failures_never_echo_bytes(self):
        cases = (
            ('import sys;sys.stdout.write("PRIVATE"*2000)', None),
            ('import sys;sys.stderr.write("PRIVATE"*2000)', None),
            ('import time;time.sleep(5)', 0.05),
            ('import sys;sys.stderr.write("PRIVATE");sys.exit(2)', None),
            ('import sys;sys.stdout.buffer.write(bytes([255]))', None),
        )
        for script, timeout in cases:
            with self.assertRaises(native.EncryptionAcceptanceError) as caught:
                self.run_process(script, timeout)
            self.assertNotIn('PRIVATE', str(caught.exception))

    def test_nonzero_private_command_retains_only_its_numeric_exit_code(self):
        with self.assertRaises(native.EncryptionAcceptanceError) as caught:
            self.run_process('import sys;sys.stdout.write("PRIVATE");sys.stderr.write("PRIVATE");sys.exit(23)')
        self.assertEqual(caught.exception.reason, 'filesystem-guard')
        self.assertEqual(caught.exception.command_exit_code, 23)
        self.assertNotIn('PRIVATE', str(caught.exception))

    def test_physical_targets_and_unbounded_scripts_start_no_process(self):
        with patch.object(native.subprocess, 'Popen') as process:
            for serial, script in (('physical', ''), ('emulator-5554', 'x' * 32769)):
                with self.assertRaises(native.EncryptionAcceptanceError):
                    native.bounded_private_command(serial, script)
            process.assert_not_called()


class CapabilityProbeRecovery(unittest.TestCase):
    def probe(self, stderr, restored):
        spec = importlib.util.spec_from_file_location(
            'smoke_capability_test', Path(__file__).with_name('android-offline-smoke.py'),
        )
        smoke = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(smoke)
        device = object.__new__(smoke.Emulator)
        device.serial = 'emulator-5554'
        device.require_fresh = Mock()
        device.require_emulator = Mock(return_value={'ro.boot.qemu': '1'})
        device.shell_uid = Mock(side_effect=['2000', '0'] + [restored] * 12)
        device.adb = Mock(return_value='')
        device.adb_result = Mock(side_effect=[
            subprocess.CompletedProcess(['root'], 0, '', ''),
            subprocess.CompletedProcess(['unroot'], 1, '', stderr),
        ])
        return device

    def test_unroot_disconnect_requires_verified_shell_restoration(self):
        closed = 'adb: unable to connect for unroot: closed'
        for restored in ('2000', '0'):
            with self.subTest(restored=restored), tempfile.TemporaryDirectory() as temp:
                device = self.probe(closed, restored)
                output = Path(temp)
                if restored == '2000':
                    evidence = device.observe_capabilities(SOURCE, output)
                    self.assertTrue(evidence['originalShellUidRestored'])
                    self.assertEqual(evidence['rootCapability']['unrootCommand']['exitCode'], 1)
                else:
                    with patch.object(native.time, 'sleep'), self.assertRaisesRegex(
                            RuntimeError, 'shell identity was not restored'):
                        device.observe_capabilities(SOURCE, output)
                self.assertEqual(device.synthetic_ui_allowed, restored == '2000')
                self.assertEqual(device.adb_result.call_count, 2)
                self.assertEqual(device.require_fresh.call_count, 2 if restored == '2000' else 1)

    def test_unexpected_unroot_failure_does_not_allow_install(self):
        with tempfile.TemporaryDirectory() as temp:
            device = self.probe('adb: unexpected failure', '2000')
            with self.assertRaisesRegex(RuntimeError, 'unexpected failure'):
                device.observe_capabilities(SOURCE, Path(temp))
            self.assertFalse(device.synthetic_ui_allowed)
            self.assertEqual(device.require_fresh.call_count, 1)


class OrchestrationChecks(unittest.TestCase):
    def setup_case(self, fail_error_ui=False, fail_mutation=False):
        device = Device()
        device.observe_default_network = Mock()
        device.launch_activity = Mock()
        device.launch = Mock()
        device.wait = Mock(side_effect=lambda label: (_ for _ in ()).throw(RuntimeError('synthetic UI missing')) if fail_error_ui and label == native.STORAGE_ERROR else None)
        instances = []
        class Files:
            def __init__(self, *_):
                self.mutation_attempted = False
                self.restored = False
                self.restore_calls = 0
                self.preservation_changes = []
                instances.append(self)
            def prepare(self): return True
            def mutate(self):
                self.mutation_attempted = True
                if fail_mutation: raise native.EncryptionAcceptanceError('mutation')
            def verify_failure_preserved(self): return True
            def restore(self):
                self.restore_calls += 1
                self.restored = True
                return True
        return device, instances, Files

    def test_only_complete_negative_restore_and_reopen_sequences_write_acceptance(self):
        device, instances, Files = self.setup_case()
        with tempfile.TemporaryDirectory() as temp, patch.object(native, 'NativeFiles', Files), patch.object(native, 'create_canary') as create, patch.object(native, 'verify_canary') as verify, patch.object(native, 'app_contains', return_value=False):
            result = native.run_acceptance(device, SOURCE, DIGEST, Path(temp), runtime())
            self.assertTrue(result['passed'])
            self.assertFalse(result['keysReadOrExported'])
            self.assertFalse(result['physicalDeviceVerified'])
            self.assertTrue((Path(temp) / 'native-encryption-acceptance.json').exists())
            self.assertFalse((Path(temp) / 'native-encryption-failure.json').exists())
            self.assertEqual(create.call_count, 2)
            self.assertEqual(verify.call_count, 7)
            self.assertEqual([f.restore_calls for f in instances], [1, 1])
            self.assertEqual(device.uid, '2000')
            labels = [call.args[0] for call in device.wait.call_args_list]
            self.assertIn(native.STORAGE_PREFIX + 'key-validation.', labels)
            self.assertIn(native.STORAGE_PREFIX + 'key-file-inspection.', labels)
            self.assertEqual(device.launch_activity.call_count, 2)
            self.assertEqual(device.launch.call_count, 2)
            self.assertEqual(device.observe_default_network.call_count, 5)

    def test_missing_negative_error_or_partial_mutation_restores_but_never_passes(self):
        for error_ui, mutation in ((True, False), (False, True)):
            device, instances, Files = self.setup_case(error_ui, mutation)
            with tempfile.TemporaryDirectory() as temp, patch.object(native, 'NativeFiles', Files), patch.object(native, 'create_canary'), patch.object(native, 'verify_canary'), patch.object(native, 'app_contains', return_value=False):
                with self.assertRaises(native.EncryptionAcceptanceError):
                    native.run_acceptance(device, SOURCE, DIGEST, Path(temp), runtime())
                self.assertFalse((Path(temp) / 'native-encryption-acceptance.json').exists())
                failure = json.loads((Path(temp) / 'native-encryption-failure.json').read_text())
                self.assertFalse(failure['passed'])
                self.assertEqual(failure['phase'], 'negative-storage-message' if error_ui else 'mutate')
                self.assertIs(failure['previewProcessObserved'], False if error_ui else None)
                self.assertTrue(failure['restorationVerified'])
                self.assertEqual(instances[0].restore_calls, 1)
                self.assertEqual(device.uid, '2000')
                device.launch.assert_not_called()

    def test_preservation_failure_retains_only_fixed_diagnostic_and_still_restores(self):
        device, instances, Files = self.setup_case()
        diagnostic = [{
            'slot': 'secure', 'beforePresent': False, 'afterPresent': True,
            'contentChanged': False,
        }]
        def changed(files):
            files.preservation_changes = diagnostic
            error = native.EncryptionAcceptanceError('preservation')
            error.changed_slots = ['secure']
            raise error
        Files.verify_failure_preserved = changed
        with tempfile.TemporaryDirectory() as temp, patch.object(native, 'NativeFiles', Files), patch.object(native, 'create_canary'), patch.object(native, 'verify_canary'), patch.object(native, 'app_contains', return_value=False):
            with self.assertRaises(native.EncryptionAcceptanceError) as caught:
                native.run_acceptance(device, SOURCE, DIGEST, Path(temp), runtime())
            self.assertEqual(caught.exception.reason, 'preservation')
            failure = json.loads((Path(temp) / 'native-encryption-failure.json').read_text())
            self.assertEqual(failure['preservationChanges'], diagnostic)
            self.assertEqual(failure['changedSlots'], ['secure'])
            self.assertEqual(failure['phase'], 'preservation')
            self.assertFalse(failure['passed'])
            self.assertTrue(failure['restorationVerified'])
            self.assertEqual(instances[0].restore_calls, 1)
            self.assertEqual(device.uid, '2000')
            self.assertFalse((Path(temp) / 'native-encryption-acceptance.json').exists())
            device.launch.assert_not_called()

    def test_root_retry_diagnostic_survives_fatal_preservation_failure_and_restore(self):
        device, instances, Files = self.setup_case()
        original = device.adb_result
        attempts = 0
        def root(*args, check=True):
            nonlocal attempts
            if args != ('root',):
                return original(*args, check=check)
            attempts += 1
            if 2 <= attempts <= 4:
                return subprocess.CompletedProcess([], 1, '', 'adb: device offline')
            return original(*args, check=check)
        Files.verify_failure_preserved = Mock(return_value=True)
        with tempfile.TemporaryDirectory() as temp, patch.object(native, 'NativeFiles', Files), patch.object(native, 'create_canary'), patch.object(native, 'verify_canary'), patch.object(native, 'app_contains', return_value=False), patch.object(device, 'adb_result', side_effect=root), patch.object(native.time, 'sleep'), patch('builtins.print') as output:
            with self.assertRaises(native.EncryptionAcceptanceError) as caught:
                native.run_acceptance(device, SOURCE, DIGEST, Path(temp), runtime())
            self.assertEqual(caught.exception.reason, 'root-unavailable')
            self.assertEqual(attempts, 5)
            Files.verify_failure_preserved.assert_not_called()
            self.assertEqual(instances[0].restore_calls, 1)
            self.assertEqual(device.uid, '2000')
            self.assertFalse((Path(temp) / 'native-encryption-acceptance.json').exists())
            failure = json.loads((Path(temp) / 'native-encryption-failure.json').read_text())
            self.assertFalse(failure['passed'])
            self.assertEqual(failure['phase'], 'preservation')
            self.assertTrue(failure['restorationVerified'])
            self.assertIsNone(failure['restorationFailure'])
            self.assertEqual(failure['primaryFailure']['rootAttempt'], {
                'count': 3, 'transport': 'device-offline',
            })
            output.assert_called_once()
            summary = json.loads(output.call_args.args[0].split(' ', 1)[1])
            self.assertEqual(summary['primaryFailure'], failure['primaryFailure'])
            self.assertFalse(summary['passed'])
            device.launch.assert_not_called()

    def test_root_attempt_summary_strips_private_and_malformed_fields(self):
        allowed = {'count': 2, 'transport': 'connection-closed', 'stdout': 'PRIVATE'}
        self.assertEqual(native.public_root_attempt(allowed), {
            'count': 2, 'transport': 'connection-closed',
        })
        invalid = (
            None, 'PRIVATE', {'count': True, 'transport': 'device-offline'},
            {'count': 0, 'transport': 'device-offline'},
            {'count': 4, 'transport': 'device-offline'},
            {'count': 3, 'transport': 'PRIVATE /data/keys'},
            {'count': 3, 'transport': ['device-offline']},
        )
        for value in invalid:
            self.assertIsNone(native.public_root_attempt(value))
        for value in (allowed, *invalid):
            detail = {
                'phase': 'preservation', 'reason': 'root-unavailable',
                'rootCommandExitCode': 1, 'commandExitCode': None,
                'rootAttempt': value, 'stderr': 'PRIVATE /data/keys',
            }
            with patch('builtins.print') as output:
                native.print_failure_summary({
                    'sourceCommit': SOURCE, 'case': 'wrong-workspace-key',
                    'phase': 'preservation', 'reason': 'root-unavailable',
                    'primaryFailure': detail, 'restorationFailure': detail,
                })
            line = output.call_args.args[0]
            self.assertNotIn('PRIVATE', line)
            self.assertNotIn('/data/', line)
            payload = line.split(' ', 1)[1]
            self.assertLessEqual(len(payload.encode('utf-8')), native.MAX_FAILURE_SUMMARY_BYTES)
            summary = json.loads(payload)
            for name in ('primaryFailure', 'restorationFailure'):
                if value is allowed:
                    self.assertEqual(summary[name]['rootAttempt'], {
                        'count': 2, 'transport': 'connection-closed',
                    })
                else:
                    self.assertNotIn('rootAttempt', summary[name])
            self.assertFalse(summary['passed'])

    def test_primary_and_restoration_failures_survive_as_redacted_fatal_diagnostics(self):
        device, instances, Files = self.setup_case()
        diagnostic = [{
            'slot': 'secure', 'beforePresent': False, 'afterPresent': True,
            'contentChanged': False,
        }]
        def changed(files):
            files.preservation_changes = diagnostic
            error = native.EncryptionAcceptanceError('preservation')
            error.changed_slots = ['secure']
            raise error
        def restore_failed(files):
            files.restore_calls += 1
            error = native.EncryptionAcceptanceError('filesystem-guard')
            error.root_exit_code = 'PRIVATE'
            error.command_exit_code = 23
            raise error
        Files.verify_failure_preserved = changed
        Files.restore = restore_failed
        with tempfile.TemporaryDirectory() as temp, patch.object(native, 'NativeFiles', Files), patch.object(native, 'create_canary'), patch.object(native, 'verify_canary'), patch.object(native, 'app_contains', return_value=False), patch('builtins.print') as output:
            with self.assertRaises(native.EncryptionAcceptanceError) as caught:
                native.run_acceptance(device, SOURCE, DIGEST, Path(temp), runtime())
            self.assertEqual(caught.exception.reason, 'restoration')
            failure = json.loads((Path(temp) / 'native-encryption-failure.json').read_text())
            self.assertEqual(failure['primaryFailure'], {
                'phase': 'preservation', 'reason': 'preservation',
                'rootCommandExitCode': None, 'commandExitCode': None,
            })
            self.assertEqual(failure['restorationFailure'], {
                'phase': 'restore', 'reason': 'filesystem-guard',
                'rootCommandExitCode': None, 'commandExitCode': 23,
            })
            self.assertEqual(failure['changedSlots'], ['secure'])
            self.assertEqual(failure['preservationChanges'], diagnostic)
            self.assertFalse(failure['restorationVerified'])
            self.assertFalse(failure['passed'])
            self.assertFalse((Path(temp) / 'native-encryption-acceptance.json').exists())
            self.assertEqual(instances[0].restore_calls, 1)
            self.assertEqual(device.uid, '2000')
            device.launch.assert_not_called()
            output.assert_called_once()
            line = output.call_args.args[0]
            self.assertTrue(line.startswith('V3_NATIVE_ENCRYPTION_FAILURE '))
            summary = json.loads(line.split(' ', 1)[1])
            self.assertEqual(summary['primaryFailure'], failure['primaryFailure'])
            self.assertEqual(summary['restorationFailure'], failure['restorationFailure'])
            self.assertNotIn('PRIVATE', line)

    def test_restoration_only_failure_is_fatal_even_when_diagnostic_output_fails(self):
        for log_fails in (False, True):
            with self.subTest(log_fails=log_fails):
                device, instances, Files = self.setup_case()
                def restore_failed(files):
                    files.restore_calls += 1
                    raise RuntimeError('PRIVATE restoration output')
                Files.restore = restore_failed
                with tempfile.TemporaryDirectory() as temp, patch.object(native, 'NativeFiles', Files), patch.object(native, 'create_canary'), patch.object(native, 'verify_canary'), patch.object(native, 'app_contains', return_value=False), patch('builtins.print', side_effect=OSError('PRIVATE output unavailable') if log_fails else None) as output:
                    with self.assertRaises(native.EncryptionAcceptanceError) as caught:
                        native.run_acceptance(device, SOURCE, DIGEST, Path(temp), runtime())
                    self.assertEqual(caught.exception.reason, 'restoration')
                    failure = json.loads((Path(temp) / 'native-encryption-failure.json').read_text())
                    self.assertIsNone(failure['primaryFailure'])
                    self.assertEqual(failure['restorationFailure'], {
                        'phase': 'restore', 'reason': 'unknown',
                        'rootCommandExitCode': None, 'commandExitCode': None,
                    })
                    self.assertFalse(failure['restorationVerified'])
                    self.assertFalse((Path(temp) / 'native-encryption-acceptance.json').exists())
                    self.assertEqual(instances[0].restore_calls, 1)
                    self.assertEqual(device.uid, '2000')
                    device.launch.assert_not_called()
                    output.assert_called_once()
                    self.assertNotIn('PRIVATE', output.call_args.args[0])

    def test_failure_summary_rejects_private_values_malformed_fields_and_oversize_input(self):
        private = 'PRIVATE /data/user/0/keys ' * 10000
        report = {
            'sourceCommit': private, 'case': private, 'phase': private,
            'reason': private, 'rootCommandExitCode': private,
            'passed': True, 'privateBytesExported': True,
            'productionReleaseAccepted': True, 'previewProcessObserved': 1,
            'restorationAttempted': True, 'restorationVerified': False,
            'primaryFailure': {
                'phase': private, 'reason': private, 'rootCommandExitCode': True,
                'commandExitCode': 99999, 'message': private,
            },
            'restorationFailure': {
                'phase': 'restore', 'reason': 'root-unavailable',
                'rootCommandExitCode': 1, 'commandExitCode': -9,
                'stderr': private,
            },
            'changedSlots': ['secure', private],
            'preservationChanges': [
                {'slot': 'secure', 'beforePresent': False, 'afterPresent': True,
                 'contentChanged': False, 'raw': private},
                {'slot': private, 'beforePresent': False, 'afterPresent': True,
                 'contentChanged': False},
                {'slot': 'a-db', 'beforePresent': 'PRIVATE', 'afterPresent': True,
                 'contentChanged': False},
            ],
        }
        with patch('builtins.print') as output:
            native.print_failure_summary(report)
        output.assert_called_once()
        line = output.call_args.args[0]
        payload = line.split(' ', 1)[1]
        self.assertLessEqual(len(payload.encode('utf-8')), native.MAX_FAILURE_SUMMARY_BYTES)
        self.assertNotIn('PRIVATE', line)
        self.assertNotIn('/data/', line)
        summary = json.loads(payload)
        self.assertIsNone(summary['sourceCommit'])
        self.assertIsNone(summary['rootCommandExitCode'])
        self.assertIsNone(summary['previewProcessObserved'])
        self.assertEqual(summary['primaryFailure'], {
            'phase': 'unknown', 'reason': 'unknown',
            'rootCommandExitCode': None, 'commandExitCode': None,
        })
        self.assertEqual(summary['restorationFailure'], {
            'phase': 'restore', 'reason': 'root-unavailable',
            'rootCommandExitCode': 1, 'commandExitCode': -9,
        })
        self.assertEqual(summary['changedSlots'], ['secure'])
        self.assertEqual(summary['preservationChanges'], [{
            'slot': 'secure', 'beforePresent': False, 'afterPresent': True,
            'contentChanged': False,
        }])
        for field in ('passed', 'privateBytesExported', 'productionReleaseAccepted'):
            self.assertIs(summary[field], False)

    def test_both_ci_gates_include_the_new_suite_and_positive_launch_remains_strict(self):
        root = Path(__file__).parents[2]
        workflow = (root / '.github/workflows/v3-universal.yml').read_text()
        shared = (root / '.github/actions/v3-source-validation/action.yml').read_text()
        development = (root / '.github/workflows/v3-development.yml').read_text()
        command = "python3 -m unittest discover -s v3/scripts -p 'test_android*.py'"
        self.assertEqual(shared.count(command), 1)
        self.assertEqual(workflow.count(command), 1)
        for lane in (workflow, development):
            self.assertIn('uses: ./.github/actions/v3-source-validation', lane)
        spec = importlib.util.spec_from_file_location('smoke_encryption_test', Path(__file__).with_name('android-offline-smoke.py'))
        smoke = importlib.util.module_from_spec(spec); spec.loader.exec_module(smoke)
        device = object.__new__(smoke.Emulator)
        device.launch_activity = Mock(); device.wait = Mock()
        device.launch()
        device.launch_activity.assert_called_once_with()
        device.wait.assert_called_once_with('Offline · saved on device')
        self.assertIn('/settings', smoke.ROUTES)

    def test_restoration_without_successful_ui_reopen_never_writes_acceptance(self):
        device, instances, Files = self.setup_case()
        with tempfile.TemporaryDirectory() as temp, patch.object(native, 'NativeFiles', Files), patch.object(native, 'create_canary'), patch.object(native, 'verify_canary', side_effect=[None, RuntimeError('synthetic reopen failed')]), patch.object(native, 'app_contains', return_value=False):
            with self.assertRaises(native.EncryptionAcceptanceError):
                native.run_acceptance(device, SOURCE, DIGEST, Path(temp), runtime())
            self.assertFalse((Path(temp) / 'native-encryption-acceptance.json').exists())
            failure = json.loads((Path(temp) / 'native-encryption-failure.json').read_text())
            self.assertEqual(failure['phase'], 'reopen')
            self.assertTrue(failure['restorationVerified'])
            self.assertEqual(instances[0].restore_calls, 1)


if __name__ == '__main__':
    unittest.main()
