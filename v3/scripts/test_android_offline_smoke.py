import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location('smoke', Path(__file__).with_name('android-offline-smoke.py'))
smoke = importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)


class SyntheticEmulator(smoke.Emulator):
    """Explicit public adb command fixture; unexpected/private commands fail."""
    def __init__(self, *, uid='2000', root_allowed=True, restore=True, qemu=True,
                 packages=(), packages_after=(), qemu_after=True, wait_timeout=False):
        self.synthetic_ui_allowed = False
        self.serial = 'emulator-5554'
        self.uid = uid
        self.root_allowed = root_allowed
        self.restore = restore
        self.qemu = qemu
        self.qemu_after = qemu_after
        self.packages = packages
        self.packages_after = packages_after
        self.wait_timeout = wait_timeout
        self.probed = False
        self.wait_count = 0
        self.calls = []

    def adb_result(self, *args, check=True):
        self.calls.append(args)
        if args[:2] == ('shell', 'getprop') and len(args) == 3:
            if args[2] not in smoke.PUBLIC_DEVICE_PROPERTIES:
                raise AssertionError('Unreviewed property requested')
            values = {
                'ro.kernel.qemu': '1' if self.qemu and (not self.probed or self.qemu_after) else '0',
                'ro.boot.qemu': '1' if self.qemu and (not self.probed or self.qemu_after) else '0',
                'ro.build.version.sdk': '35', 'ro.build.version.release': '15',
                'ro.build.type': 'userdebug', 'ro.debuggable': '1',
                'ro.product.cpu.abi': 'x86_64', 'ro.product.model': 'sdk_gphone64_x86_64',
                'ro.product.manufacturer': 'Google',
            }
            stdout = values[args[2]] + '\n'
        elif args == ('shell', 'pm', 'list', 'packages'):
            packages = self.packages_after if self.probed else self.packages
            stdout = ''.join('package:' + name + '\n' for name in packages)
        elif args == ('shell', 'id', '-u'):
            stdout = self.uid + '\n'
        elif args == ('root',):
            self.probed = True
            if self.root_allowed:
                self.uid = '0'
            stdout = 'restarting adbd as root\n' if self.root_allowed else 'adbd cannot run as root in production builds\n'
        elif args == ('unroot',):
            if self.restore:
                self.uid = '2000'
            stdout = 'restarting adbd as non root\n'
        elif args == ('wait-for-device',):
            self.wait_count += 1
            if self.wait_timeout and self.wait_count == 1:
                raise subprocess.TimeoutExpired(['adb', '-s', self.serial, *args], 60)
            stdout = ''
        else:
            raise AssertionError('Unreviewed adb command: ' + repr(args))
        return subprocess.CompletedProcess(['adb', '-s', self.serial, *args], 0, stdout, '')


class Guards(unittest.TestCase):
    def test_verified_artifact_and_tampering(self):
        with tempfile.TemporaryDirectory() as temp:
            directory = Path(temp)
            apk = directory / 'Business-OS-V3-Development-Preview.apk'
            apk.write_bytes(b'fixture')
            source = 'a' * 40
            evidence = {'package': smoke.PACKAGE, 'kind': 'standalone-test-signed-development-preview', 'productionRelease': False, 'sourceCommit': source, 'signerSha256': 'b' * 64, 'sha256': hashlib.sha256(b'fixture').hexdigest(), 'sizeBytes': 7}
            path = directory / 'android-integrity.json'
            path.write_text(json.dumps(evidence))
            self.assertEqual(smoke.verify_artifact(directory, source)[0], apk)
            for patch in [{'package': smoke.ORIGINAL}, {'sourceCommit': 'wrong'}, {'productionRelease': True}, {'signerSha256': smoke.PRODUCTION_SIGNER}]:
                path.write_text(json.dumps({**evidence, **patch}))
                with self.assertRaises(ValueError):
                    smoke.verify_artifact(directory, source)
            path.write_text(json.dumps(evidence))
            apk.write_bytes(b'tampered')
            with self.assertRaises(ValueError):
                smoke.verify_artifact(directory, source)

    def test_only_visible_enabled_preview_nodes_are_selected(self):
        xml = '<hierarchy>' + ''.join([
            f'<node text="Name" package="{smoke.PACKAGE}" enabled="true" class="android.widget.EditText" bounds="[0,10][100,30]"/>',
            f'<node text="Name" package="{smoke.ORIGINAL}" enabled="true" class="android.widget.EditText" bounds="[100,10][200,30]"/>',
            f'<node text="Name" package="{smoke.PACKAGE}" enabled="false" class="android.widget.EditText" bounds="[200,10][300,30]"/>',
            f'<node text="Name" package="{smoke.PACKAGE}" enabled="true" class="android.widget.TextView" bounds="[0,30][100,60]"/>',
            f'<node text="Name" package="{smoke.PACKAGE}" enabled="true" class="android.widget.EditText" bounds="[0,0][0,0]"/>',
        ]) + '</hierarchy>'
        self.assertEqual(smoke.matches(xml, ['Name'], editable=True), [(50, 20)])
        self.assertEqual(smoke.matches(xml, ['Other']), [])

    def test_exact_calculation_markers(self):
        xml = f'<hierarchy><node text="₹43,20,000.00" package="{smoke.PACKAGE}" enabled="true" bounds="[0,10][100,30]"/><node text="42 calculated work items" package="{smoke.PACKAGE}" enabled="true" bounds="[0,40][100,60]"/></hierarchy>'
        self.assertEqual(smoke.matches(xml, [smoke.QUOTE_TOTAL]), [(50, 20)])
        self.assertEqual(smoke.matches(xml, [smoke.BOQ_COUNT]), [(50, 50)])
        self.assertEqual(smoke.matches(xml.replace('43,20,000', '21,60,000'), [smoke.QUOTE_TOTAL]), [])

    def test_restore_never_regenerates_calculations(self):
        from unittest.mock import Mock
        device = Mock()
        smoke.verify_quotation(device, create=True)
        device.scroll_tap.assert_called_once_with('Add floor')
        device.reset_mock()
        smoke.verify_boq(device, create=True)
        self.assertEqual([call.args[0] for call in device.scroll_tap.call_args_list], ['Add floor', 'Generate quantities'])
        device.reset_mock()
        smoke.verify_quotation(device, create=False)
        smoke.verify_boq(device, create=False)
        device.scroll_tap.assert_not_called()
        self.assertEqual(device.route.call_count, 2)

    def test_launch_resolves_explicit_launcher_component(self):
        from unittest.mock import Mock
        emulator = object.__new__(smoke.Emulator)
        emulator.adb = Mock(side_effect=[
            'priority=0 preferredOrder=0\nin.sghomes.businessos.v3development/.MainActivity\n',
            'Status: ok\n',
        ])
        emulator.wait = Mock()
        emulator.launch()
        self.assertEqual(
            emulator.adb.call_args_list[0].args,
            (
                'shell', 'cmd', 'package', 'resolve-activity', '--brief',
                '-a', 'android.intent.action.MAIN',
                '-c', 'android.intent.category.LAUNCHER',
                smoke.PACKAGE,
            ),
        )
        self.assertEqual(
            emulator.adb.call_args_list[1].args,
            ('shell', 'am', 'start', '-W', '-n', 'in.sghomes.businessos.v3development/.MainActivity'),
        )
        emulator.wait.assert_called_once_with('Offline · saved on device')
        emulator.adb = Mock(return_value='No activity found\n')
        with self.assertRaises(RuntimeError):
            emulator.launch()

    def test_launch_timeout_is_not_a_success(self):
        from unittest.mock import Mock
        emulator = object.__new__(smoke.Emulator)
        emulator.adb = Mock(side_effect=[smoke.PACKAGE + '/.MainActivity\n', 'Status: timeout\n'])
        emulator.wait = Mock()
        with self.assertRaisesRegex(RuntimeError, 'did not launch'):
            emulator.launch()
        emulator.wait.assert_not_called()

    def test_adb_failure_keeps_android_error(self):
        from unittest.mock import Mock, patch
        emulator = object.__new__(smoke.Emulator)
        emulator.serial = 'emulator-5554'
        result = Mock(returncode=1, stdout='Error: Activity not started', stderr='unresolved')
        with patch.object(smoke.subprocess, 'run', return_value=result):
            with self.assertRaisesRegex(RuntimeError, 'Activity not started'):
                emulator.adb('shell', 'am', 'start')
            self.assertEqual(emulator.adb('shell', 'pidof', check=False), result.stdout)

    def test_connection_presentation_excludes_only_network_indicator_and_system_chrome(self):
        def xml(label, value='Sample'):
            return '<hierarchy>' + ''.join([
                f'<node package="{smoke.PACKAGE}" resource-id="workspace-connectivity" text="{label}" bounds="[0,0][50,20]"/>',
                f'<node package="{smoke.PACKAGE}" class="android.widget.EditText" text="{value}" enabled="true" bounds="[0,30][100,60]"/>',
                '<node package="com.android.systemui" text="Clock"/>',
            ]) + '</hierarchy>'
        before = smoke.visible_presentation(xml('Offline'))
        self.assertEqual(before, smoke.visible_presentation(xml('Online')))
        self.assertNotEqual(before, smoke.visible_presentation(xml('Online', 'Changed')))
        with self.assertRaises(RuntimeError):
            smoke.visible_presentation('<hierarchy/>')

    def test_connection_parity_rejects_a_process_restart(self):
        from unittest.mock import Mock
        device = Mock()
        device.xml.return_value = f'<hierarchy><node package="{smoke.PACKAGE}" resource-id="workspace-connectivity"/><node package="{smoke.PACKAGE}" text="Draft"/></hierarchy>'
        device.adb.side_effect = ['123', '123', '123']
        smoke.verify_connection_parity(device)
        device.online.assert_called_once()
        device.offline.assert_called_once()
        device.reset_mock()
        device.adb.side_effect = ['123', '456']
        with self.assertRaisesRegex(RuntimeError, 'restarted'):
            smoke.verify_connection_parity(device)

    def test_adb_failure_never_exports_private_or_unapproved_command_output(self):
        emulator = object.__new__(smoke.Emulator)
        emulator.serial = 'emulator-5554'
        result = subprocess.CompletedProcess([], 1, 'PRIVATE-CONTENT', 'PRIVATE-ERROR')
        with patch.object(smoke.subprocess, 'run', return_value=result):
            with self.assertRaises(smoke.AdbCommandError) as caught:
                emulator.adb('shell', 'cat', '/unapproved/private-path')
        self.assertNotIn('PRIVATE', str(caught.exception))
        self.assertEqual(caught.exception.observation['stdout'], '')
        self.assertEqual(caught.exception.observation['stderr'], '')

    def test_real_adb_failure_adapter_retains_fixed_launch_output_bounds(self):
        emulator = object.__new__(smoke.Emulator)
        emulator.serial = 'emulator-5554'
        emulator.wait = Mock()
        results = [
            subprocess.CompletedProcess([], 0, smoke.PACKAGE + '/.MainActivity\n', ''),
            subprocess.CompletedProcess([], 1, 'Error: Activity not started\n', 'अ' * 5000),
        ]
        with patch.object(smoke.subprocess, 'run', side_effect=results) as run:
            with self.assertRaises(smoke.PreviewLaunchError) as caught:
                emulator.launch()
            self.assertEqual(run.call_count, 2)
        diagnostic = smoke.failure_evidence('a' * 40, caught.exception)['launchCommand']
        self.assertEqual(diagnostic['stdout'], 'Error: Activity not started\n')
        self.assertTrue(diagnostic['stderrTruncated'])
        self.assertLessEqual(len(diagnostic['stderr'].encode()), smoke.COMMAND_OUTPUT_LIMIT)
        emulator.wait.assert_not_called()

    def test_contradictory_duplicate_or_oversized_launch_statuses_fail_closed(self):
        for output in ['Status: ok\nStatus: timeout\n', 'Status: ok\nStatus: ok\n', 'Status: ok\n' + 'x' * smoke.COMMAND_OUTPUT_LIMIT]:
            emulator = object.__new__(smoke.Emulator)
            emulator.adb = Mock(side_effect=[smoke.PACKAGE + '/.MainActivity\n', output])
            emulator.wait = Mock()
            with self.assertRaisesRegex(smoke.PreviewLaunchError, 'did not launch'):
                emulator.launch()
            self.assertEqual(emulator.adb.call_count, 2)
            emulator.wait.assert_not_called()

    def test_install_success_and_exact_package_path_are_required_before_launch(self):
        for replies in [['Failure [synthetic test failure]\n'], ['Success\n', ''], ['Not Success\n']]:
            emulator = Mock()
            emulator.adb.side_effect = replies
            with tempfile.TemporaryDirectory() as temp, patch.object(smoke, 'Emulator', return_value=emulator), patch.object(smoke, 'verify_artifact', return_value=(Path(temp) / 'Business-OS-V3-Development-Preview.apk', 'a' * 64)):
                with self.assertRaises(RuntimeError):
                    smoke.run(Path(temp), 'a' * 40, Path(temp))
            emulator.launch.assert_not_called()

    def test_install_confirmation_guards_preserve_offline_first_launch_order(self):
        emulator = Mock()
        emulator.adb.side_effect = ['Success\n', 'package:/data/app/public-apk/base.apk\n']
        emulator.launch.side_effect = RuntimeError('synthetic launch stop')
        with tempfile.TemporaryDirectory() as temp, patch.object(smoke, 'Emulator', return_value=emulator), patch.object(smoke, 'verify_artifact', return_value=(Path(temp) / 'Business-OS-V3-Development-Preview.apk', 'a' * 64)):
            with self.assertRaisesRegex(RuntimeError, 'synthetic launch stop'):
                smoke.run(Path(temp), 'a' * 40, Path(temp))
        self.assertEqual([call[0] for call in emulator.method_calls], ['observe_capabilities', 'offline', 'adb', 'adb', 'launch'])
    def test_fully_qualified_fixed_launcher_is_supported(self):
        emulator = object.__new__(smoke.Emulator)
        component = smoke.PACKAGE + '/' + smoke.PACKAGE + '.MainActivity'
        emulator.adb = Mock(side_effect=[component + '\n', 'Status: ok\n'])
        emulator.wait = Mock()
        emulator.launch()
        self.assertEqual(emulator.adb.call_args_list[1].args, ('shell', 'am', 'start', '-W', '-n', component))

    def test_launcher_resolution_never_accepts_other_targets_or_oversize_output(self):
        for output in [
            smoke.ORIGINAL + '/.MainActivity', smoke.PACKAGE + '/.OtherActivity',
            smoke.PACKAGE + '/.MainActivity --user 0',
            'x' * (smoke.COMMAND_OUTPUT_LIMIT + 1) + '\n' + smoke.PACKAGE + '/.MainActivity',
        ]:
            with self.subTest(output=output[:80]):
                emulator = object.__new__(smoke.Emulator)
                emulator.adb = Mock(return_value=output)
                emulator.wait = Mock()
                with self.assertRaises(RuntimeError):
                    emulator.launch()
                self.assertEqual(emulator.adb.call_count, 1)
                emulator.wait.assert_not_called()

    def test_failed_launch_preserves_bounded_output_and_never_retries(self):
        emulator = object.__new__(smoke.Emulator)
        error = subprocess.CalledProcessError(1, ['fixed-command'], output='Starting: fixed activity\n', stderr='अ' * 5000)
        emulator.adb = Mock(side_effect=[smoke.PACKAGE + '/.MainActivity\n', error])
        emulator.wait = Mock()
        with self.assertRaises(smoke.PreviewLaunchError) as caught:
            emulator.launch()
        record = smoke.failure_evidence('a' * 40, caught.exception)
        self.assertFalse(record['passed'])
        self.assertFalse(record['productionReleaseAccepted'])
        diagnostic = record['launchCommand']
        self.assertEqual(diagnostic['operation'], 'am-start-resolved-launcher')
        self.assertEqual(diagnostic['exitCode'], 1)
        self.assertEqual(diagnostic['stdout'], 'Starting: fixed activity\n')
        self.assertTrue(diagnostic['stderrTruncated'])
        self.assertLessEqual(len(diagnostic['stderr'].encode()), smoke.COMMAND_OUTPUT_LIMIT)
        self.assertEqual(emulator.adb.call_count, 2)
        emulator.wait.assert_not_called()

    def test_resolver_timeout_is_bounded_and_cannot_dispatch_launch(self):
        emulator = object.__new__(smoke.Emulator)
        emulator.adb = Mock(side_effect=subprocess.TimeoutExpired(['fixed-resolver'], 60, output=b'x' * 9000, stderr=b'not ready'))
        emulator.wait = Mock()
        with self.assertRaises(smoke.PreviewLaunchError) as caught:
            emulator.launch()
        diagnostic = smoke.failure_evidence('a' * 40, caught.exception)['launchCommand']
        self.assertEqual(diagnostic['operation'], 'resolve-main-launcher')
        self.assertTrue(diagnostic['timedOut'])
        self.assertIsNone(diagnostic['exitCode'])
        self.assertEqual(len(diagnostic['stdout']), smoke.COMMAND_OUTPUT_LIMIT)
        self.assertTrue(diagnostic['stdoutTruncated'])
        self.assertEqual(emulator.adb.call_count, 1)
        emulator.wait.assert_not_called()

    def test_other_failures_do_not_capture_arbitrary_command_output(self):
        record = smoke.failure_evidence('a' * 40, RuntimeError('Expected preview UI was not found'))
        self.assertNotIn('launchCommand', record)
        self.assertFalse(record['passed'])

    def test_root_probe_observes_real_uid_and_restores_original_launch_privilege(self):
        emulator = SyntheticEmulator()
        with tempfile.TemporaryDirectory() as temp:
            record = emulator.observe_capabilities('a' * 40, Path(temp))
            self.assertEqual(record, json.loads((Path(temp) / 'emulator-runtime.json').read_text()))
        self.assertTrue(record['rootCapability']['available'])
        self.assertEqual(record['rootCapability']['observedUid'], '0')
        self.assertEqual(record['rootCapability']['restoredUid'], '2000')
        self.assertTrue(record['originalShellUidRestored'])
        self.assertTrue(record['freshBeforeInstall'])
        self.assertFalse(record['nativeEncryptionVerified'])
        self.assertFalse(record['privateDataRead'])
        self.assertEqual(set(record['publicProperties']), set(smoke.PUBLIC_DEVICE_PROPERTIES))
        self.assertEqual(emulator.calls.count(('root',)), 1)
        self.assertEqual(emulator.calls.count(('unroot',)), 1)
        self.assertEqual(emulator.calls.count(('wait-for-device',)), 2)
        self.assertEqual(emulator.uid, '2000')

    def test_successful_root_command_without_uid_zero_is_not_root_capability(self):
        emulator = SyntheticEmulator(root_allowed=False)
        with tempfile.TemporaryDirectory() as temp:
            record = emulator.observe_capabilities('a' * 40, Path(temp))
        self.assertEqual(record['rootCapability']['rootCommand']['exitCode'], 0)
        self.assertFalse(record['rootCapability']['available'])
        self.assertEqual(record['rootCapability']['observedUid'], '2000')
        self.assertTrue(record['originalShellUidRestored'])
        self.assertFalse(record['nativeEncryptionVerified'])

    def test_original_root_shell_is_not_changed_to_another_identity(self):
        emulator = SyntheticEmulator(uid='0')
        with tempfile.TemporaryDirectory() as temp:
            record = emulator.observe_capabilities('a' * 40, Path(temp))
        self.assertTrue(record['rootCapability']['available'])
        self.assertEqual(record['rootCapability']['restoredUid'], '0')
        self.assertNotIn(('unroot',), emulator.calls)

    def test_probe_rejects_physical_or_non_qemu_targets_before_root(self):
        for serial, qemu in [('physical-device', True), ('emulator-5554', False)]:
            emulator = SyntheticEmulator(qemu=qemu)
            emulator.serial = serial
            with tempfile.TemporaryDirectory() as temp, self.assertRaises(ValueError):
                emulator.observe_capabilities('a' * 40, Path(temp))
            self.assertNotIn(('root',), emulator.calls)

    def test_probe_rejects_preexisting_development_and_production_packages(self):
        for package in (smoke.PACKAGE, smoke.ORIGINAL):
            emulator = SyntheticEmulator(packages=(package,))
            with tempfile.TemporaryDirectory() as temp, self.assertRaises(RuntimeError):
                emulator.observe_capabilities('a' * 40, Path(temp))
            self.assertNotIn(('root',), emulator.calls)

    def test_probe_rejects_unknown_initial_uid_before_root(self):
        emulator = SyntheticEmulator(uid='10001')
        with tempfile.TemporaryDirectory() as temp, self.assertRaises(RuntimeError):
            emulator.observe_capabilities('a' * 40, Path(temp))
        self.assertNotIn(('root',), emulator.calls)

    def test_restore_failure_is_retained_and_aborts_before_installation(self):
        emulator = SyntheticEmulator(restore=False)
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaisesRegex(RuntimeError, 'not restored'):
                emulator.observe_capabilities('a' * 40, Path(temp))
            record = json.loads((Path(temp) / 'emulator-runtime.json').read_text())
        self.assertTrue(record['rootCapability']['available'])
        self.assertFalse(record['originalShellUidRestored'])
        self.assertFalse(record['freshBeforeInstall'])

    def test_target_must_still_be_qemu_after_reconnection(self):
        emulator = SyntheticEmulator(qemu_after=False)
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaises(ValueError):
                emulator.observe_capabilities('a' * 40, Path(temp))
            record = json.loads((Path(temp) / 'emulator-runtime.json').read_text())
        self.assertFalse(record['rootCapability']['available'])
        self.assertFalse(record['freshBeforeInstall'])

    def test_fresh_package_guard_repeats_after_uid_restoration(self):
        emulator = SyntheticEmulator(packages_after=(smoke.PACKAGE,))
        with tempfile.TemporaryDirectory() as temp:
            with self.assertRaises(RuntimeError):
                emulator.observe_capabilities('a' * 40, Path(temp))
            record = json.loads((Path(temp) / 'emulator-runtime.json').read_text())
        self.assertTrue(record['originalShellUidRestored'])
        self.assertFalse(record['freshBeforeInstall'])

    def test_bounded_reconnection_failure_remains_unknown_and_restores_shell(self):
        emulator = SyntheticEmulator(wait_timeout=True)
        with tempfile.TemporaryDirectory() as temp:
            record = emulator.observe_capabilities('a' * 40, Path(temp))
        self.assertFalse(record['rootCapability']['available'])
        self.assertEqual(record['rootCapability']['observationError'], 'TimeoutExpired')
        self.assertTrue(record['originalShellUidRestored'])
        self.assertEqual(emulator.calls.count(('root',)), 1)

    def test_failed_probe_guard_prevents_installation_and_launch(self):
        emulator = Mock()
        emulator.observe_capabilities.side_effect = RuntimeError('not restored')
        with tempfile.TemporaryDirectory() as temp, patch.object(smoke, 'Emulator', return_value=emulator), patch.object(smoke, 'verify_artifact', return_value=(Path(temp) / 'fixture.apk', 'a' * 64)):
            with self.assertRaises(RuntimeError):
                smoke.run(Path(temp), 'a' * 40, Path(temp))
        emulator.adb.assert_not_called()
        emulator.offline.assert_not_called()
        emulator.launch.assert_not_called()

    def test_failed_freshness_never_collects_preexisting_emulator_ui(self):
        for package in (smoke.PACKAGE, smoke.ORIGINAL):
            emulator = SyntheticEmulator(packages=(package,))
            emulator.xml = Mock(return_value='private preexisting UI')
            context = {}
            with tempfile.TemporaryDirectory() as temp, patch.object(smoke, 'Emulator', return_value=emulator), patch.object(smoke, 'verify_artifact', return_value=(Path(temp) / 'fixture.apk', 'a' * 64)):
                with self.assertRaises(RuntimeError):
                    smoke.run(Path(temp), 'a' * 40, Path(temp), context)
                self.assertFalse(smoke.preserve_failure_ui(context.get('device'), Path(temp)))
                self.assertFalse((Path(temp) / 'failure-ui.xml').exists())
            emulator.xml.assert_not_called()

    def test_only_same_run_fresh_provenance_allows_synthetic_failure_ui(self):
        emulator = SyntheticEmulator()
        emulator.xml = Mock(return_value='<hierarchy/>')
        with tempfile.TemporaryDirectory() as temp:
            output = Path(temp)
            self.assertFalse(smoke.preserve_failure_ui(emulator, output))
            emulator.observe_capabilities('a' * 40, output)
            self.assertTrue(smoke.preserve_failure_ui(emulator, output))
            self.assertEqual((output / 'failure-ui.xml').read_text(), '<hierarchy/>')
            emulator.packages = (smoke.PACKAGE,)
            emulator.packages_after = (smoke.PACKAGE,)
            with self.assertRaises(RuntimeError):
                emulator.observe_capabilities('a' * 40, output)
            self.assertFalse(smoke.preserve_failure_ui(emulator, output))
        emulator.xml.assert_called_once()

    def test_system_launcher_anr_wait_never_dismisses_app_dialogs(self):
        anr_xml = (
            '<hierarchy>'
            '<node package="android" text="Pixel Launcher isn\'t responding" enabled="true" bounds="[133,1068][947,1131]"/>'
            '<node package="android" text="Close app" enabled="true" bounds="[70,1170][1010,1296]"/>'
            '<node package="android" text="Wait" enabled="true" bounds="[70,1296][1010,1422]"/>'
            '</hierarchy>'
        )
        self.assertEqual(smoke.system_launcher_anr_wait_button(anr_xml), (540, 1359))
        app_anr = anr_xml.replace('Pixel Launcher', 'Business OS')
        self.assertIsNone(smoke.system_launcher_anr_wait_button(app_anr))
        wrong_pkg = anr_xml.replace('package="android"', f'package="{smoke.PACKAGE}"')
        self.assertIsNone(smoke.system_launcher_anr_wait_button(wrong_pkg))

    def test_offline_waits_for_wifi_global_setting_to_settle(self):
        emulator = object.__new__(smoke.Emulator)
        wifi_reads = iter(['1', '1', '0'])
        def fake_adb(*args, check=True):
            if args == ('shell', 'settings', 'get', 'global', 'airplane_mode_on'):
                return '1\n'
            if args == ('shell', 'settings', 'get', 'global', 'wifi_on'):
                return next(wifi_reads) + '\n'
            return ''
        emulator.adb = Mock(side_effect=fake_adb)
        with patch.object(smoke.time, 'sleep'):
            emulator.offline()
        wifi_calls = [
            call for call in emulator.adb.call_args_list
            if call.args == ('shell', 'settings', 'get', 'global', 'wifi_on')
        ]
        self.assertEqual(len(wifi_calls), 3)


if __name__ == '__main__':
    unittest.main()
