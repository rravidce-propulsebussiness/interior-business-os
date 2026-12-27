import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

spec = importlib.util.spec_from_file_location('smoke', Path(__file__).with_name('android-offline-smoke.py'))
smoke = importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)


def network_row(identity=100, transport='ETHERNET', capabilities='INTERNET&VALIDATED&TRUSTED'):
    # Source-shaped Android 15 AOSP fixture, not a captured device dump.
    return (
        f'  NetworkAgentInfo{{network{{{identity}}}  handle{{991234}}  ni{{connected}} '
        'lp{InterfaceName: private-iface LinkAddresses: [192.0.2.123/24]}  '
        f'nc{{[ Transports: {transport} Capabilities: {capabilities} '
        'SSID: PRIVATE-SSID OwnerUid: 12345 RequestorPkg: private.package]}  '
        'factorySerialNumber=1}'
    )


def network_dump(default='none', rows=()):
    return (
        'NetworkProviders for:\n  private-provider\n\n'
        f'Active default network: {default}\n\nCurrent network preferences:\n\n'
        'Current Networks:\n' + '\n'.join(rows) + '\n\n'
        'Status for known UIDs:\n  UID=12345 private policy\n'
    )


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
    def test_lead_draft_waits_for_each_exact_keyboard_prefix_before_saving(self):
        emulator = object.__new__(smoke.Emulator)
        emulator.synthetic_ui_allowed = True
        calls = Mock()
        emulator.adb, emulator.wait, emulator.tap = calls.adb, calls.wait, calls.tap
        name = smoke.encryption_acceptance.CANARIES[0]
        emulator.create_named_lead_draft(name)
        self.assertEqual(calls.mock_calls[0].args, ('New local draft',))
        for count, character in enumerate(name, start=1):
            entry, observe = calls.mock_calls[2 * count + 1:2 * count + 3]
            self.assertEqual(entry.args, ('shell', 'input', 'text', character))
            self.assertEqual(observe.args, (name[:count],))
            self.assertEqual(observe.kwargs, {'editable': True})
        self.assertEqual(calls.mock_calls[-2].args, ('shell', 'input', 'keyevent', '4'))
        self.assertEqual(calls.mock_calls[-1].args, ('Saved locally · not submitted',))

    def test_lead_draft_input_stops_before_saving_after_a_prefix_mismatch(self):
        emulator = object.__new__(smoke.Emulator)
        emulator.synthetic_ui_allowed = True
        emulator.tap = Mock()
        emulator.adb = Mock()
        emulator.wait = Mock(side_effect=[None, RuntimeError('synthetic prefix mismatch')])
        with self.assertRaisesRegex(RuntimeError, 'prefix mismatch'):
            emulator.create_named_lead_draft(smoke.DRAFT)
        emulator.adb.assert_called_once_with('shell', 'input', 'text', smoke.DRAFT[0])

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

    def test_calculator_reconnect_never_recreates_or_navigates_during_transitions(self):
        for path, title, saved, result in (
            ('/quotations', 'Prepare quotation', 'Draft saved on this device', smoke.QUOTE_TOTAL),
            ('/boq', 'Construction BOQ', 'Local draft', smoke.BOQ_FLOORS),
        ):
            with self.subTest(path=path):
                device = Mock()
                device.xml.return_value = (
                    f'<hierarchy><node package="{smoke.PACKAGE}" resource-id="workspace-connectivity"/>'
                    f'<node package="{smoke.PACKAGE}" text="Saved calculation"/></hierarchy>'
                )
                device.adb.side_effect = ['123', '123', '123']
                smoke.verify_calculator_connection_parity(device, path, title, saved, result)
                device.route.assert_called_once_with(path, title)
                device.scroll_to.assert_called_once_with(result)
                device.online.assert_called_once()
                device.offline.assert_called_once()
                device.scroll_tap.assert_not_called()
                device.tap.assert_not_called()
                device.launch.assert_not_called()
                self.assertEqual(sum(call.args == (result,) for call in device.wait.call_args_list), 3)

    def test_calculator_reconnect_rejects_changed_presentation(self):
        device = Mock()
        def xml(value):
            return (f'<hierarchy><node package="{smoke.PACKAGE}" resource-id="workspace-connectivity"/>'
                    f'<node package="{smoke.PACKAGE}" text="{value}"/></hierarchy>')
        device.xml.side_effect = [xml('Original calculation'), xml('Changed calculation')]
        device.adb.side_effect = ['123', '123']
        with self.assertRaisesRegex(RuntimeError, 'altered the native Prepare quotation presentation'):
            smoke.verify_calculator_connection_parity(
                device, '/quotations', 'Prepare quotation', 'Draft saved on this device', smoke.QUOTE_TOTAL,
            )
        device.route.assert_called_once()
        device.scroll_tap.assert_not_called()
        device.offline.assert_not_called()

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

    def test_probe_waits_for_delayed_uid_without_replaying_elevation(self):
        emulator = SyntheticEmulator()
        with tempfile.TemporaryDirectory() as temp, patch.object(emulator, 'shell_uid', side_effect=['2000', '2000', '0', '0', '2000']), patch.object(smoke.encryption_acceptance.time, 'sleep'):
            record = emulator.observe_capabilities('a' * 40, Path(temp))
        self.assertTrue(record['rootCapability']['available'])
        self.assertTrue(record['originalShellUidRestored'])
        self.assertEqual(emulator.calls.count(('root',)), 1)
        self.assertEqual(emulator.calls.count(('unroot',)), 1)

    def test_successful_root_command_without_uid_zero_is_not_root_capability(self):
        emulator = SyntheticEmulator(root_allowed=False)
        with tempfile.TemporaryDirectory() as temp, patch.object(smoke.encryption_acceptance.time, 'sleep'):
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
        with tempfile.TemporaryDirectory() as temp, patch.object(smoke.encryption_acceptance.time, 'sleep'):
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
            '<node package="android" resource-id="android:id/alertTitle" text="Pixel Launcher isn\'t responding" enabled="true" bounds="[133,1068][947,1131]"/>'
            '<node package="android" resource-id="android:id/aerr_close" clickable="true" text="Close app" enabled="true" bounds="[70,1170][1010,1296]"/>'
            '<node package="android" resource-id="android:id/aerr_wait" text="Wait" enabled="true" bounds="[70,1296][1010,1422]"/>'
            '</hierarchy>'
        )
        self.assertEqual(smoke.system_launcher_anr_wait_button(anr_xml), (540, 1233))
        self.assertIsNone(smoke.system_launcher_anr_wait_button(anr_xml.replace('android:id/aerr_close', 'other')))
        self.assertIsNone(smoke.system_launcher_anr_wait_button(anr_xml.replace('</hierarchy>', f'<node package="{smoke.PACKAGE}"/></hierarchy>')))
        app_anr = anr_xml.replace('Pixel Launcher', 'Business OS')
        self.assertIsNone(smoke.system_launcher_anr_wait_button(app_anr))
        wrong_pkg = anr_xml.replace('package="android"', f'package="{smoke.PACKAGE}"')
        self.assertIsNone(smoke.system_launcher_anr_wait_button(wrong_pkg))

    def test_offline_waits_for_wifi_global_setting_to_settle(self):
        emulator = object.__new__(smoke.Emulator)
        emulator.observe_default_network = Mock()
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


class DefaultNetworkGuards(unittest.TestCase):
    def test_absent_default_and_empty_networks_is_disconnected(self):
        state = smoke.network_observation.parse_network_dump(network_dump())
        self.assertTrue(state['disconnected'])
        self.assertFalse(state['defaultNetworkPresent'])
        self.assertEqual(state['currentNetworkCount'], 0)

    def test_ethernet_is_detected_without_exporting_private_dump_fields(self):
        state = smoke.network_observation.parse_network_dump(network_dump('100', [network_row()]))
        self.assertFalse(state['disconnected'])
        self.assertEqual(state['defaultTransports'], ['ETHERNET'])
        self.assertTrue(state['defaultInternetCapable'])
        self.assertTrue(state['defaultValidated'])
        serialized = json.dumps(state)
        for value in ('PRIVATE-SSID', 'private-iface', '192.0.2.123', '12345', '991234', 'private.package', 'private-provider'):
            self.assertNotIn(value, serialized)

    def test_multiple_transports_are_sanitized_and_default_is_exactly_correlated(self):
        state = smoke.network_observation.parse_network_dump(network_dump('102', [
            network_row(100, 'WIFI'), network_row(102, 'WIFI|VPN'),
        ]))
        self.assertEqual(state['defaultTransports'], ['VPN', 'WIFI'])
        self.assertEqual(state['observedTransports'], ['VPN', 'WIFI'])
        self.assertEqual(state['validatedInternetNetworkCount'], 2)

    def test_nondefault_internet_network_cannot_be_accepted_as_offline(self):
        state = smoke.network_observation.parse_network_dump(network_dump(rows=[network_row()]))
        self.assertFalse(state['defaultNetworkPresent'])
        self.assertFalse(state['disconnected'])
        self.assertEqual(state['internetCapableNetworkCount'], 1)

    def test_local_only_network_does_not_claim_internet(self):
        state = smoke.network_observation.parse_network_dump(network_dump(rows=[network_row(100, 'BLUETOOTH', 'LOCAL_NETWORK&TRUSTED')]))
        self.assertTrue(state['disconnected'])
        self.assertEqual(state['observedTransports'], ['BLUETOOTH'])
        self.assertEqual(state['internetCapableNetworkCount'], 0)

    def test_missing_duplicate_and_unknown_default_headers_fail_closed(self):
        for value in (
            network_dump().replace('Active default network: none', ''),
            network_dump() + 'Active default network: none\n',
            network_dump('unknown'), network_dump('0'), network_dump('2147483648'),
            network_dump().replace('Status for known UIDs:', 'unrecognized footer'),
            network_dump().replace('Current Networks:', 'unrecognized network section'),
        ):
            with self.subTest(value=value[:100]), self.assertRaises(smoke.network_observation.NetworkObservationError):
                smoke.network_observation.parse_network_dump(value)

    def test_unknown_rows_duplicate_ids_and_unmatched_default_fail_closed(self):
        for value in (
            network_dump('101', [network_row(100)]),
            network_dump('100', [network_row(), network_row()]),
            network_dump(rows=['  unknown-network-format private data']),
            network_dump(rows=[network_row(100, 'BLUETOOTH', 'LOCAL_NETWORK'), '  future-network{}']),
            network_dump(rows=[network_row(100, 'BLUETOOTH', 'LOCAL_NETWORK'), '    future-network{}']),
            network_dump('100', [network_row().replace('NetworkAgentInfo{', 'NetworkAgentInfoV2{')]),
            network_dump('100', ['  ' + network_row()]),
        ):
            with self.subTest(value=value[:100]), self.assertRaises(smoke.network_observation.NetworkObservationError):
                smoke.network_observation.parse_network_dump(value)

    def test_known_nested_aosp_details_do_not_create_or_leak_networks(self):
        state = smoke.network_observation.parse_network_dump(network_dump('100', [
            network_row(), '    Nat464Xlat:', '      PRIVATE-CLAT',
            '    Requests: REQUEST:1 LISTEN:2 BACKGROUND_REQUEST:0 total:3',
            '      NetworkRequest [PRIVATE-UID-REQUEST]',
            '    Inactivity Timers:', '      PRIVATE-TIMER',
        ]))
        self.assertEqual(state['currentNetworkCount'], 1)
        self.assertNotIn('PRIVATE', json.dumps(state))

    def test_unknown_duplicate_and_contradictory_capabilities_fail_closed(self):
        for transport, caps in (
            ('UNKNOWN', 'INTERNET'), ('ETHERNET|ETHERNET', 'INTERNET'),
            ('ETHERNET', 'FUTURE_CAPABILITY'), ('ETHERNET', '38'),
            ('ETHERNET', 'INTERNET&INTERNET'), ('ETHERNET', 'VALIDATED'),
        ):
            with self.subTest(transport=transport, caps=caps), self.assertRaises(smoke.network_observation.NetworkObservationError):
                smoke.network_observation.parse_network_dump(network_dump('100', [network_row(100, transport, caps)]))

    def test_parser_limits_rows_bytes_and_invalid_encoding(self):
        for value in (
            network_dump(rows=[network_row(100 + index) for index in range(33)]),
            network_dump() + 'x' * smoke.network_observation.MAX_DUMP_BYTES,
            network_dump() + '\x00', network_dump() + '\ud800', None,
        ):
            with self.assertRaises(smoke.network_observation.NetworkObservationError):
                smoke.network_observation.parse_network_dump(value)

    def run_command_fixture(self, script, timeout=2):
        original = subprocess.Popen
        processes = []
        commands = []
        def fixture(command, **options):
            commands.append(command)
            process = original([sys.executable, '-c', script], **options)
            processes.append(process)
            return process
        try:
            with patch.object(smoke.network_observation.subprocess, 'Popen', side_effect=fixture):
                return smoke.network_observation.read_default_network('emulator-5554', timeout=timeout)
        finally:
            self.assertEqual(commands, [['adb', '-s', 'emulator-5554', 'shell', 'dumpsys', 'connectivity', '--short']])
            self.assertTrue(all(process.poll() is not None for process in processes))

    def test_fixed_read_command_parses_real_bounded_subprocess_pipes(self):
        state = self.run_command_fixture('import sys; sys.stdout.write(' + repr(network_dump()) + ')')
        self.assertTrue(state['disconnected'])

    def test_bounded_reader_kills_oversize_stdout_and_stderr_without_exposing_them(self):
        for stream, reason in (('stdout', 'output-limit'), ('stderr', 'stderr-limit')):
            with patch.object(smoke.network_observation, 'MAX_DUMP_BYTES', 128), patch.object(smoke.network_observation, 'MAX_STDERR_BYTES', 128):
                with self.assertRaises(smoke.network_observation.NetworkObservationError) as caught:
                    self.run_command_fixture(f'import sys,time; sys.{stream}.write("PRIVATE-CANARY" * 1000); sys.{stream}.flush(); time.sleep(5)')
            self.assertEqual(caught.exception.reason, reason)
            self.assertNotIn('PRIVATE-CANARY', str(caught.exception))

    def test_bounded_reader_timeout_exit_failure_and_invalid_utf8_are_not_disconnected(self):
        for script, timeout, reason in (
            ('import time; time.sleep(5)', 0.05, 'timeout'),
            ('import sys; sys.stderr.write("PRIVATE-CANARY"); sys.exit(4)', 2, 'command-failed'),
            ('import sys; sys.stdout.buffer.write(bytes([255]))', 2, 'invalid-encoding'),
        ):
            with self.subTest(reason=reason), self.assertRaises(smoke.network_observation.NetworkObservationError) as caught:
                self.run_command_fixture(script, timeout)
            self.assertEqual(caught.exception.reason, reason)
            self.assertNotIn('PRIVATE-CANARY', str(caught.exception))

    def test_physical_target_and_invalid_deadline_never_start_a_command(self):
        with patch.object(smoke.network_observation.subprocess, 'Popen') as command:
            for serial, timeout in (
                ('real-device', 2), (None, 2), ('emulator-5554', 0), ('emulator-5554', 16),
                ('emulator-5554', True), ('emulator-5554', float('nan')), ('emulator-5554', None),
            ):
                with self.assertRaises(smoke.network_observation.NetworkObservationError):
                    smoke.network_observation.read_default_network(serial, timeout)
            command.assert_not_called()

    def test_evidence_boundary_rejects_extra_fields_and_untrusted_public_values(self):
        emulator = SyntheticEmulator()
        offline = smoke.network_observation.parse_network_dump(network_dump())
        variants = (
            {**offline, 'rawDump': 'PRIVATE-CANARY'},
            {**offline, 'observedTransports': ['PRIVATE-CANARY']},
            {**offline, 'currentNetworkCount': True},
            {**offline, 'defaultNetworkPresent': 'false'},
            {**offline, 'disconnected': False},
        )
        with tempfile.TemporaryDirectory() as temp:
            emulator.observe_capabilities('a' * 40, Path(temp))
            for state in variants:
                with self.assertRaises(smoke.network_observation.NetworkObservationError):
                    emulator.record_network_observation('failure', 1, state=state)
            self.assertFalse((Path(temp) / 'network-observations.json').exists())

    def test_initial_deadline_exhaustion_records_one_failure_without_a_command(self):
        emulator = SyntheticEmulator()
        with tempfile.TemporaryDirectory() as temp:
            emulator.observe_capabilities('a' * 40, Path(temp))
            with patch.object(smoke.network_observation, 'read_default_network') as reader, patch.object(smoke.time, 'monotonic', side_effect=[0, 31]):
                with self.assertRaises(smoke.network_observation.NetworkObservationError):
                    emulator.observe_default_network('after-offline', connected=False)
                reader.assert_not_called()
            records = json.loads((Path(temp) / 'network-observations.json').read_text())['observations']
            self.assertEqual(records, [{'phase': 'after-offline', 'attempts': 0, 'observed': False, 'reason': 'timeout'}])

    def test_freshness_provenance_is_required_even_for_read_only_diagnostics(self):
        emulator = SyntheticEmulator(packages=(smoke.PACKAGE,))
        with tempfile.TemporaryDirectory() as temp, patch.object(smoke.network_observation, 'read_default_network') as reader:
            with self.assertRaises(RuntimeError):
                emulator.observe_capabilities('a' * 40, Path(temp))
            with self.assertRaises(smoke.network_observation.NetworkObservationError):
                emulator.observe_default_network('before-offline')
            self.assertFalse(smoke.preserve_failure_network(emulator))
            reader.assert_not_called()

    def test_settlement_records_first_and_final_sanitized_states(self):
        emulator = SyntheticEmulator()
        online = smoke.network_observation.parse_network_dump(network_dump('100', [network_row()]))
        offline = smoke.network_observation.parse_network_dump(network_dump())
        with tempfile.TemporaryDirectory() as temp:
            emulator.observe_capabilities('a' * 40, Path(temp))
            with patch.object(smoke.network_observation, 'read_default_network', side_effect=[online, online, offline]), patch.object(smoke.time, 'sleep'):
                emulator.observe_default_network('before-offline')
                state = emulator.observe_default_network('after-offline', connected=False)
            self.assertTrue(state['disconnected'])
            evidence = json.loads((Path(temp) / 'network-observations.json').read_text())
            self.assertEqual([r['attempts'] for r in evidence['observations']], [1, 2])
            self.assertFalse(evidence['rawNetworkDumpRetained'])
            self.assertTrue(evidence['observations'][0]['defaultNetworkPresent'])
            self.assertFalse(evidence['observations'][1]['defaultNetworkPresent'])
            self.assertNotIn('PRIVATE-SSID', json.dumps(evidence))

    def test_present_network_timeout_retains_only_sanitized_failure_state(self):
        emulator = SyntheticEmulator()
        online = smoke.network_observation.parse_network_dump(network_dump('100', [network_row()]))
        with tempfile.TemporaryDirectory() as temp:
            emulator.observe_capabilities('a' * 40, Path(temp))
            with patch.object(smoke.network_observation, 'read_default_network', return_value=online), patch.object(smoke.time, 'monotonic', side_effect=[0, 0, 31]):
                with self.assertRaises(smoke.network_observation.NetworkObservationError) as caught:
                    emulator.observe_default_network('after-offline', connected=False)
            self.assertEqual(caught.exception.reason, 'offline-unsettled')
            record = json.loads((Path(temp) / 'network-observations.json').read_text())['observations'][-1]
            self.assertTrue(record['defaultNetworkPresent'])
            self.assertEqual(record['defaultTransports'], ['ETHERNET'])
            self.assertEqual(record['reason'], 'offline-unsettled')

    def test_late_success_does_not_override_the_observation_deadline(self):
        emulator = SyntheticEmulator()
        offline = smoke.network_observation.parse_network_dump(network_dump())
        with tempfile.TemporaryDirectory() as temp:
            emulator.observe_capabilities('a' * 40, Path(temp))
            with patch.object(smoke.network_observation, 'read_default_network', return_value=offline), patch.object(smoke.time, 'monotonic', side_effect=[0, 0, 31]):
                with self.assertRaises(smoke.network_observation.NetworkObservationError):
                    emulator.observe_default_network('after-offline', connected=False)

    def test_unknown_dump_is_recorded_as_failure_and_never_retried_or_echoed(self):
        emulator = SyntheticEmulator()
        with tempfile.TemporaryDirectory() as temp:
            emulator.observe_capabilities('a' * 40, Path(temp))
            with patch.object(smoke.network_observation, 'read_default_network', side_effect=smoke.network_observation.NetworkObservationError('unknown-format')) as reader:
                with self.assertRaises(smoke.network_observation.NetworkObservationError):
                    emulator.observe_default_network('after-offline', connected=False)
                reader.assert_called_once()
            record = json.loads((Path(temp) / 'network-observations.json').read_text())['observations'][-1]
            self.assertEqual(record, {'phase': 'after-offline', 'attempts': 1, 'observed': False, 'reason': 'unknown-format'})

    def test_failed_actual_network_prerequisite_blocks_install_and_launch(self):
        emulator = Mock()
        emulator.offline.side_effect = smoke.network_observation.NetworkObservationError('offline-unsettled')
        with tempfile.TemporaryDirectory() as temp, patch.object(smoke, 'Emulator', return_value=emulator), patch.object(smoke, 'verify_artifact', return_value=(Path(temp) / 'fixture.apk', 'a' * 64)):
            with self.assertRaises(smoke.network_observation.NetworkObservationError):
                smoke.run(Path(temp), 'a' * 40, Path(temp))
        emulator.adb.assert_not_called()
        emulator.launch.assert_not_called()

    def test_network_evidence_has_a_fixed_count_limit(self):
        emulator = SyntheticEmulator()
        offline = smoke.network_observation.parse_network_dump(network_dump())
        with tempfile.TemporaryDirectory() as temp:
            emulator.observe_capabilities('a' * 40, Path(temp))
            for _ in range(smoke.MAX_NETWORK_OBSERVATIONS):
                emulator.record_network_observation('failure', 1, state=offline)
            with self.assertRaises(smoke.network_observation.NetworkObservationError):
                emulator.record_network_observation('failure', 1, state=offline)
            self.assertEqual(len(json.loads((Path(temp) / 'network-observations.json').read_text())['observations']), smoke.MAX_NETWORK_OBSERVATIONS)



class PerformanceObservationGuards(unittest.TestCase):
    def sample(self, state='COLD'):
        return (
            'Starting: Intent { dat=private://fixture }\n'
            'Status: ok\nLaunchState: ' + state + '\n'
            'Activity: private.package/.PrivateActivity\n'
            'TotalTime: 234\nWaitTime: 271\nComplete\n'
        )

    def test_only_bounded_android_reported_timing_fields_are_retained(self):
        for state in ('COLD', 'WARM', 'HOT', 'RELAUNCH'):
            with self.subTest(state=state):
                result = smoke.public_launch_metrics(self.sample(state))
                self.assertEqual(result, {
                    'status': 'observed', 'launchState': state,
                    'totalTimeMs': 234, 'waitTimeMs': 271,
                })
                self.assertNotIn('private', json.dumps(result))
        self.assertEqual(smoke.public_launch_metrics(self.sample().replace('TotalTime: 234', 'TotalTime: 0'))['totalTimeMs'], 0)

    def test_missing_ambiguous_or_invalid_metrics_are_unavailable_not_zero(self):
        sample = self.sample()
        for invalid in (
            None, '', 'Status: ok\n',
            sample.replace('Status: ok', 'Status: timeout'),
            sample + 'Status: ok\n',
            sample + 'TotalTime: 234\n',
            sample.replace('LaunchState: COLD', 'LaunchState: UNKNOWN (0)'),
            sample.replace('LaunchState: COLD', 'LaunchState: private-value'),
            sample.replace('TotalTime: 234', 'TotalTime: -1'),
            sample.replace('TotalTime: 234', 'TotalTime: 1.5'),
            sample.replace('TotalTime: 234', 'TotalTime: NaN'),
            sample.replace('TotalTime: 234', 'TotalTime: 000234'),
            sample.replace('TotalTime: 234', 'TotalTime: 2340000'),
            sample.replace('TotalTime: 234', 'TotalTime: 600001'),
            sample.replace('WaitTime: 271', 'WaitTime: ٢٧١'),
            sample.replace('WaitTime: 271\n', ''),
            sample + 'x' * smoke.COMMAND_OUTPUT_LIMIT,
        ):
            with self.subTest(invalid=invalid):
                self.assertEqual(smoke.public_launch_metrics(invalid), {'status': 'unavailable'})

    def test_host_observations_use_elapsed_time_and_retain_unmeasurable_as_null(self):
        with patch.object(smoke.time, 'monotonic', return_value=10.125):
            self.assertEqual(smoke.observed_duration_ms(10), 125)
        with patch.object(smoke.time, 'monotonic', return_value=10):
            self.assertEqual(smoke.observed_duration_ms(10), 0)
        for now in (9, float('nan'), float('inf'), 3610.001):
            with self.subTest(now=now), patch.object(smoke.time, 'monotonic', return_value=now):
                self.assertIsNone(smoke.observed_duration_ms(10))


if __name__ == '__main__':
    unittest.main()
