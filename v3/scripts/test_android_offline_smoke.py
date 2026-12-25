import hashlib
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location('smoke', Path(__file__).with_name('android-offline-smoke.py'))
smoke = importlib.util.module_from_spec(spec)
spec.loader.exec_module(smoke)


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


if __name__ == '__main__':
    unittest.main()
