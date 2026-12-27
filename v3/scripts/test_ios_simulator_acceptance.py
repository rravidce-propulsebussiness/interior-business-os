"""Portable guard tests. These do not compile Swift or execute a simulator."""
import ast
import copy
import importlib.util
import json
import os
from pathlib import Path
import plistlib
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET
import zipfile


SPEC = importlib.util.spec_from_file_location('ios_acceptance', Path(__file__).with_name('ios_simulator_acceptance.py'))
ios = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = ios
SPEC.loader.exec_module(ios)
SOURCE = 'ab' * 20
UDID = '11111111-2222-4333-8444-555555555555'
RUNTIME = 'com.apple.CoreSimulator.SimRuntime.iOS-26-5'
DEVICE = 'com.apple.CoreSimulator.SimDeviceType.iPhone-17'


def inventory():
    return {
        'runtimes': [{'identifier': RUNTIME, 'version': '26.5', 'isAvailable': True}],
        'devicetypes': [{
            'identifier': DEVICE, 'productFamily': 'iPhone',
            'minRuntimeVersion': (26 << 16), 'maxRuntimeVersion': 0xFFFFFFFF,
        }],
    }


def result_value():
    return {
        'version': 1, 'bundleIdentifier': ios.BUNDLE_ID, 'simulatorUDID': UDID,
        'observedConnectivity': 'network-available', 'standaloneLaunch': True,
        'localDraftRecovered': True, 'workspaceIsolation': True,
        'quotationRecovered': True, 'boqRecovered': True, 'bothWorkspacesRecovered': True,
    }


def signing_value():
    # Existing simulator fixtures model external signing. The independent
    # signing-module guards and actual macOS job exercise that boundary.
    return {
        'version': 1, 'kind': 'ad-hoc-simulator-only',
        'architectures': {
            architecture: {
                'adHocSignatureVerified': True,
                'codeSigningIdentifierVerified': True,
                'embeddedXmlIdentityVerified': True,
                'keychainGroupVerified': True,
                'embeddedDerEntitlementsPresent': False,
            } for architecture in ('arm64', 'x86_64')
        },
        'physicalDeviceVerified': False, 'productionSigningVerified': False,
    }


class SyntheticCommands:
    def __init__(self):
        self.calls = []
        self.name = None
        self.state = None
        self.created = False
        self.deleted = False
        self.apps = {}
        self.result = result_value()
        self.code = 0
        self.metro = False
        self.wrong_owner = False
        self.delete_sticks = False
        self.on_test = None

    def run(self, args, **kwargs):
        self.calls.append((list(args), kwargs))
        if args[:3] == ['xcrun', 'lipo', '-archs']:
            return ios.CommandResult(0, 'arm64 x86_64\n', '')
        if args[:3] == ['xcrun', 'vtool', '-show-build']:
            return ios.CommandResult(0, 'platform IOSSIMULATOR\nplatform IOSSIMULATOR\n', '')
        if args == ['uname', '-m']:
            return ios.CommandResult(0, 'arm64\n', '')
        if args[0] == 'lsof':
            return ios.CommandResult(0 if self.metro else 1, 'listener' if self.metro else '', '')
        if args == ['xcrun', 'simctl', 'list', '--json']:
            return ios.CommandResult(0, json.dumps(inventory()), '')
        if args[:3] == ['xcrun', 'simctl', 'create']:
            self.name, self.created, self.state = args[3], True, 'Shutdown'
            return ios.CommandResult(0, UDID + '\n', '')
        if args == ['xcrun', 'simctl', 'list', 'devices', '--json']:
            devices = [] if not self.created or self.deleted else [{
                'udid': UDID, 'name': 'not-owned' if self.wrong_owner else self.name,
                'state': self.state, 'isAvailable': True,
            }]
            return ios.CommandResult(0, json.dumps({'devices': {RUNTIME: devices}}), '')
        if args[:3] == ['xcrun', 'simctl', 'boot']:
            assert args[3] == UDID
            self.state = 'Booted'
        elif args[:3] == ['xcrun', 'simctl', 'bootstatus']:
            assert args[3] == UDID
        elif args[:3] == ['xcrun', 'simctl', 'listapps']:
            assert args[3] == UDID
            return ios.CommandResult(0, '{ /* synthetic OpenStep inventory */ }', '')
        elif args[0] == 'plutil':
            assert kwargs['input_bytes'] == b'{ /* synthetic OpenStep inventory */ }'
            return ios.CommandResult(0, json.dumps(self.apps), '')
        elif args[:3] == ['xcrun', 'simctl', 'install']:
            assert args[3] == UDID
        elif args[0] == 'xcodebuild':
            if self.on_test:
                self.on_test()
            output = ios.STAGE_MARKER + 'launch\n' + ios.TEST_MARKER + json.dumps(self.result) + '\n'
            return ios.CommandResult(self.code, output, 'not retained')
        elif args[:3] == ['xcrun', 'simctl', 'shutdown']:
            assert args[3] == UDID
            self.state = 'Shutdown'
        elif args[:3] == ['xcrun', 'simctl', 'delete']:
            assert args[3] == UDID
            self.deleted = not self.delete_sticks
        else:
            raise AssertionError('Unexpected synthetic command: ' + repr(args))
        return ios.CommandResult(0, '', '')


class Fixture(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.products = self.root / 'Release-iphonesimulator'
        self.app = self.products / 'Development.app'
        self.app.mkdir(parents=True)
        self.info = {
            'CFBundleIdentifier': ios.BUNDLE_ID, 'CFBundleExecutable': 'Development',
            'CFBundleSupportedPlatforms': ['iPhoneSimulator'], 'DTPlatformName': 'iphonesimulator',
            'MinimumOSVersion': '16.4',
        }
        self.save_info()
        (self.app / 'Development').write_bytes(b'synthetic executable, not a Mach-O runtime')
        (self.app / 'Development').chmod(0o755)
        (self.app / 'main.jsbundle').write_bytes(b'synthetic bundled code\n' * 100)
        self.commands = SyntheticCommands()
        self.output = self.root / 'artifact'
        self.project = self.root / 'BusinessOSPreviewRuntime.xcodeproj'
        self.project.mkdir()
        signing_check = patch.object(ios, 'verify_simulator_signing', return_value=signing_value())
        self.signature_check = signing_check.start()
        self.addCleanup(signing_check.stop)

    def save_info(self):
        (self.app / 'Info.plist').write_bytes(plistlib.dumps(self.info))

    def verify(self):
        return ios.verify_preview(self.products, SOURCE, self.output, self.commands)

    def runtime(self):
        return ios.run_runtime(self.output, SOURCE, self.project, self.root / 'evidence', self.commands)


class PreviewArtifacts(Fixture):
    def test_missing_built_signing_is_fatal_before_packaging(self):
        self.signature_check.side_effect = ios.PreviewError('simulator-entitlements-required')
        with self.assertRaisesRegex(ios.PreviewError, 'simulator-entitlements-required'):
            self.verify()
        self.signature_check.assert_called_once_with(
            self.app, ['arm64', 'x86_64'], self.commands,
        )
        self.assertFalse(self.output.exists())
        self.assertFalse(any(args[:2] == ['xcrun', 'simctl'] for args, _ in self.commands.calls))

    def test_reverification_rejects_unsigned_preview_before_any_simulator_action(self):
        self.verify()
        self.signature_check.reset_mock()
        self.signature_check.side_effect = ios.PreviewError('simulator-signature-required')
        self.commands.calls.clear()
        with self.assertRaisesRegex(ios.PreviewError, 'simulator-signature-required'):
            self.runtime()
        self.signature_check.assert_called_once()
        self.assertEqual(self.commands.calls, [])
        self.assertFalse((self.root / 'evidence').exists())

    def test_signing_claims_must_be_complete_and_match_the_actual_recheck(self):
        value = self.verify()
        info = self.output / 'ios-integrity.json'
        for key in ('adHocSignatureVerified', 'codeSigningIdentifierVerified',
                    'embeddedXmlIdentityVerified', 'keychainGroupVerified'):
            variant = copy.deepcopy(value)
            variant['simulatorSigning']['architectures']['arm64'][key] = False
            info.write_text(json.dumps(variant))
            with self.subTest(key=key), self.assertRaisesRegex(ios.PreviewError, 'preview-signing-mismatch'):
                ios.verify_existing_preview(self.output, SOURCE)
        info.write_text(json.dumps(value))
        changed = signing_value()
        changed['architectures']['arm64']['embeddedDerEntitlementsPresent'] = True
        self.signature_check.return_value = changed
        self.commands.calls.clear()
        with self.assertRaisesRegex(ios.PreviewError, 'preview-signing-mismatch'):
            self.runtime()
        self.assertEqual(self.commands.calls, [])
        self.assertFalse((self.root / 'evidence').exists())

    def test_cli_preview_failure_retains_only_fixed_diagnostics_and_never_acceptance(self):
        for index, error in enumerate((
            ios.PreviewError('simulator-entitlements-required'),
            ValueError('PRIVATE KEYCHAIN /private/path'),
        )):
            output = self.root / ('diagnostic-' + str(index))
            arguments = [
                'ios_simulator_acceptance.py', 'verify',
                '--products', str(self.products), '--source', SOURCE,
                '--output', str(self.output), '--diagnostic-output', str(output),
            ]
            with patch.object(sys, 'argv', arguments), \
                    patch.object(ios, 'Commands', return_value=self.commands), \
                    patch.object(ios, 'verify_preview', side_effect=error):
                with self.assertRaises(ios.PreviewError):
                    ios.main()
            saved = json.loads((output / 'ios-runtime-failure.json').read_text())
            self.assertEqual(saved['phase'], 'preview-verification')
            self.assertEqual(saved['sourceCommit'], SOURCE)
            self.assertEqual(saved['failure'], (
                'simulator-entitlements-required' if index == 0 else 'preview-verification-failed'
            ))
            for flag in ('passed', 'offlineVerified', 'physicalDeviceVerified',
                         'productionReleaseAccepted', 'privateApplicationDataExported'):
                self.assertFalse(saved[flag])
            self.assertEqual(saved['cleanup'], {
                'createdIdentifierKnown': False, 'deletedOwnedSimulator': False,
            })
            serialized = json.dumps(saved)
            self.assertLess(len(serialized.encode()), 4096)
            for forbidden in ('PRIVATE KEYCHAIN', '/private/path'):
                self.assertNotIn(forbidden, serialized)
            self.assertFalse((output / 'ios-runtime.json').exists())
            self.assertFalse(self.output.exists())
            before = (output / 'ios-runtime-failure.json').read_bytes()
            ios.write_preview_verification_failure(output, SOURCE, RuntimeError('PRIVATE'), self.commands)
            self.assertEqual((output / 'ios-runtime-failure.json').read_bytes(), before)

    def test_byte_and_entry_bounds_are_checked_before_hashing_excess_files(self):
        bounded = self.root / 'Bounded.app'
        bounded.mkdir()
        first = bounded / 'a'
        second = bounded / 'b'
        with first.open('wb') as stream:
            stream.truncate(1024 ** 4)
        with patch.object(ios, 'MAX_APP_BYTES', 16), patch.object(ios, 'digest') as hashed:
            with self.assertRaisesRegex(ios.PreviewError, 'app-size-limit'):
                ios.app_manifest(bounded)
        hashed.assert_not_called()
        first.write_bytes(b'a')
        second.write_bytes(b'b')
        with patch.object(ios, 'MAX_APP_FILES', 1), patch.object(ios, 'digest', return_value='a' * 64) as hashed:
            with self.assertRaisesRegex(ios.PreviewError, 'app-size-limit'):
                ios.app_manifest(bounded)
        hashed.assert_called_once_with(first)

    def test_verified_copy_and_archive_retain_modes_bundle_hash_and_source(self):
        value = self.verify()
        self.assertEqual(value['sourceCommit'], SOURCE)
        self.assertEqual(value['configuration'], 'Release')
        self.assertFalse(value['productionRelease'])
        self.assertFalse(value['deviceRuntimeVerified'])
        self.assertFalse(value['offlineVerified'])
        self.assertEqual(value['architectures'], ['arm64', 'x86_64'])
        checked, app = ios.verify_existing_preview(self.output, SOURCE)
        self.assertEqual(checked, value)
        self.assertEqual((app / 'main.jsbundle').read_bytes(), (self.app / 'main.jsbundle').read_bytes())
        with zipfile.ZipFile(self.output / ios.ARCHIVE_NAME) as archive:
            self.assertIsNone(archive.testzip())
            binary = archive.getinfo(ios.APP_NAME + '/Development')
            self.assertEqual(stat.S_IMODE(binary.external_attr >> 16), 0o755)
        self.assertFalse((self.output / '.unverified-preview.zip').exists())

    def test_production_bundle_is_never_copied(self):
        self.info['CFBundleIdentifier'] = ios.PRODUCTION_ID
        self.save_info()
        with self.assertRaisesRegex(ios.PreviewError, 'exactly-one-preview-required'):
            self.verify()
        self.assertFalse(self.output.exists())

    def test_physical_platform_and_debug_products_are_denied(self):
        self.info['CFBundleSupportedPlatforms'] = ['iPhoneOS']
        self.save_info()
        with self.assertRaises(ios.PreviewError):
            self.verify()
        with self.assertRaisesRegex(ios.PreviewError, 'release-products-required'):
            ios.verify_preview(self.root / 'Debug-iphonesimulator', SOURCE, self.output, self.commands)

    def test_missing_or_tiny_bundle_cannot_create_preview_archive(self):
        (self.app / 'main.jsbundle').write_bytes(b'not embedded')
        with self.assertRaisesRegex(ios.PreviewError, 'embedded-bundle-missing'):
            self.verify()
        self.assertFalse(self.output.exists())

    def test_wrong_macho_platform_is_denied(self):
        original = self.commands.run
        def wrong(args, **kwargs):
            if args[:3] == ['xcrun', 'vtool', '-show-build']:
                return ios.CommandResult(0, 'platform IOS\nplatform IOSSIMULATOR\n', '')
            return original(args, **kwargs)
        self.commands.run = wrong
        with self.assertRaisesRegex(ios.PreviewError, 'non-simulator-executable'):
            self.verify()
        self.assertFalse(self.output.exists())

    def test_ambiguous_architectures_and_duplicate_apps_fail(self):
        import shutil
        shutil.copytree(self.app, self.products / 'Second.app')
        with self.assertRaisesRegex(ios.PreviewError, 'exactly-one-preview-required'):
            self.verify()
        commands = unittest.mock.Mock()
        commands.run.return_value = ios.CommandResult(0, 'arm64 arm64\n', '')
        with self.assertRaisesRegex(ios.PreviewError, 'unsupported-executable-architecture'):
            ios.executable_metadata(commands, self.app / 'Development')

    def test_external_links_and_special_files_are_denied(self):
        outside = self.root / 'outside'
        outside.write_text('not app content')
        (self.app / 'leak').symlink_to(outside)
        with self.assertRaisesRegex(ios.PreviewError, 'unsafe-app-link'):
            ios.app_manifest(self.app)
        (self.app / 'leak').unlink()
        os.mkfifo(self.app / 'pipe')
        with self.assertRaisesRegex(ios.PreviewError, 'unsupported-app-file'):
            ios.app_manifest(self.app)

    def test_internal_relative_framework_links_are_preserved(self):
        framework = self.app / 'Frameworks' / 'Example.framework'
        (framework / 'Versions' / 'A').mkdir(parents=True)
        (framework / 'Versions' / 'A' / 'Example').write_bytes(b'synthetic framework')
        (framework / 'Versions' / 'Current').symlink_to('A')
        self.verify()
        link = self.output / ios.APP_NAME / 'Frameworks/Example.framework/Versions/Current'
        self.assertTrue(link.is_symlink())
        with zipfile.ZipFile(self.output / ios.ARCHIVE_NAME) as archive:
            item = archive.getinfo(ios.APP_NAME + '/Frameworks/Example.framework/Versions/Current')
            self.assertTrue(stat.S_ISLNK(item.external_attr >> 16))
            self.assertEqual(archive.read(item), b'A')

    def test_artifact_tampering_is_rejected_before_simulator_commands(self):
        self.verify()
        (self.output / ios.APP_NAME / 'main.jsbundle').write_bytes(b'changed')
        self.commands.calls.clear()
        with self.assertRaisesRegex(ios.PreviewError, 'preview-files-changed'):
            self.runtime()
        self.assertEqual(self.commands.calls, [])

    def test_added_file_and_archive_tampering_are_rejected(self):
        self.verify()
        extra = self.output / ios.APP_NAME / 'extra'
        extra.write_text('unexpected')
        with self.assertRaisesRegex(ios.PreviewError, 'preview-files-changed'):
            ios.verify_existing_preview(self.output, SOURCE)
        extra.unlink()
        with (self.output / ios.ARCHIVE_NAME).open('ab') as stream:
            stream.write(b'changed')
        with self.assertRaisesRegex(ios.PreviewError, 'preview-archive-changed'):
            ios.verify_existing_preview(self.output, SOURCE)

    def test_wrong_source_and_metadata_links_are_rejected(self):
        self.verify()
        with self.assertRaisesRegex(ios.PreviewError, 'preview-identity-mismatch'):
            ios.verify_existing_preview(self.output, 'cd' * 20)
        info = self.output / 'ios-integrity.json'
        copied = self.root / 'copied-info.json'
        copied.write_bytes(info.read_bytes())
        info.unlink()
        info.symlink_to(copied)
        with self.assertRaisesRegex(ios.PreviewError, 'invalid-evidence-file'):
            ios.verify_existing_preview(self.output, SOURCE)

    def test_boolean_version_unknown_fields_and_wrong_minimum_are_rejected(self):
        value = self.verify()
        info = self.output / 'ios-integrity.json'
        for variant in ({**value, 'version': True}, {**value, 'unexpected': 'field'}, {**value, 'minimumOSVersion': '18.0'}):
            info.write_text(json.dumps(variant))
            with self.subTest(variant=variant), self.assertRaises(ios.PreviewError):
                ios.verify_existing_preview(self.output, SOURCE)

    def test_source_and_app_size_bounds_fail_closed(self):
        with self.assertRaisesRegex(ios.PreviewError, 'invalid-source-identity'):
            ios.source_identity('main')
        with patch.object(ios, 'MAX_APP_BYTES', 16):
            with self.assertRaisesRegex(ios.PreviewError, 'app-size-limit'):
                ios.app_manifest(self.app)


class SimulatorOwnership(Fixture):
    def test_complete_synthetic_flow_preserves_offline_qualification_and_cleans_only_owned_id(self):
        self.verify()
        value = self.runtime()
        self.assertTrue(value['passed'])
        self.assertTrue(value['freshBeforeInstall'])
        self.assertTrue(value['metroListenerAbsent'])
        self.assertTrue(value['hostPreviewUnchanged'])
        self.assertFalse(value['offlineVerified'])
        self.assertFalse(value['physicalDeviceVerified'])
        self.assertFalse(value['productionReleaseAccepted'])
        self.assertTrue(value['cleanup']['deletedOwnedSimulator'])
        calls = [args for args, _ in self.commands.calls]
        build = next(args for args in calls if args[0] == 'xcodebuild')
        self.assertIn('platform=iOS Simulator,id=' + UDID, build)
        self.assertIn('-parallel-testing-enabled', build)
        self.assertIn('-only-testing:' + ios.TEST_METHOD, build)
        self.assertIn('BUSINESS_OS_EXPECTED_SIMULATOR_UDID=' + UDID, build)
        self.assertEqual(build[build.index('-derivedDataPath') + 1], str(self.root / 'evidence/derived-data'))
        destructive = [args for args in calls if args[:3] in (['xcrun', 'simctl', 'shutdown'], ['xcrun', 'simctl', 'delete'])]
        self.assertEqual(destructive, [['xcrun', 'simctl', 'shutdown', UDID], ['xcrun', 'simctl', 'delete', UDID]])

    def test_preexisting_development_or_production_package_blocks_install_and_test(self):
        for bundle in (ios.BUNDLE_ID, ios.PRODUCTION_ID):
            with self.subTest(bundle=bundle):
                commands = SyntheticCommands()
                commands.apps[bundle] = {'placeholder': True}
                selection = ios.select_simulator(inventory())
                device = ios.OwnedSimulator(commands, selection, SOURCE)
                with self.assertRaisesRegex(ios.PreviewError, 'simulator-not-fresh'):
                    device.create()
                self.assertFalse(device.verified_fresh)
                self.assertFalse(any(args[:3] == ['xcrun', 'simctl', 'install'] for args, _ in commands.calls))
                self.assertTrue(device.cleanup()['deletedOwnedSimulator'])

    def test_ownership_change_prevents_install_and_cleanup(self):
        device = ios.OwnedSimulator(self.commands, ios.select_simulator(inventory()), SOURCE)
        device.create()
        self.commands.wrong_owner = True
        with self.assertRaisesRegex(ios.PreviewError, 'simulator-ownership-mismatch'):
            device.install(self.app)
        with self.assertRaisesRegex(ios.PreviewError, 'simulator-ownership-mismatch'):
            device.cleanup()
        self.assertFalse(any(args[:3] in (['xcrun', 'simctl', 'install'], ['xcrun', 'simctl', 'delete']) for args, _ in self.commands.calls))

    def test_arbitrary_booted_alias_never_becomes_owned(self):
        device = ios.OwnedSimulator(self.commands, ios.select_simulator(inventory()), SOURCE)
        device.identifier = 'booted'
        with self.assertRaisesRegex(ios.PreviewError, 'simulator-ownership-unavailable'):
            device.cleanup()
        self.assertEqual(self.commands.calls, [])

    def test_unknown_create_ack_cannot_boot_or_delete_any_device(self):
        commands = unittest.mock.Mock()
        commands.run.return_value = ios.CommandResult(0, 'unknown output\n', '')
        device = ios.OwnedSimulator(commands, ios.select_simulator(inventory()), SOURCE)
        with self.assertRaisesRegex(ios.PreviewError, 'invalid-created-simulator'):
            device.create()
        self.assertFalse(device.cleanup()['deletedOwnedSimulator'])
        self.assertEqual(commands.run.call_count, 1)

    def test_no_fresh_provenance_means_no_install(self):
        device = ios.OwnedSimulator(self.commands, ios.select_simulator(inventory()), SOURCE)
        with self.assertRaisesRegex(ios.PreviewError, 'fresh-provenance-required'):
            device.install(self.app)
        self.assertEqual(self.commands.calls, [])

    def test_cold_boot_timeout_records_step_and_cleans_up(self):
        self.verify()
        run = self.commands.run

        def timeout_on_bootstatus(args, **kwargs):
            if args[:3] == ['xcrun', 'simctl', 'bootstatus']:
                self.assertEqual(kwargs['timeout'], 360)
                raise ios.PreviewError('command-timeout')
            return run(args, **kwargs)

        self.commands.run = timeout_on_bootstatus
        with self.assertRaisesRegex(ios.PreviewError, 'command-timeout'):
            self.runtime()
        saved = json.loads((self.root / 'evidence/ios-runtime-failure.json').read_text())
        self.assertEqual(saved['simulatorStep'], 'bootstatus')
        self.assertTrue(saved['cleanup']['deletedOwnedSimulator'])
        self.assertFalse(saved['passed'])

    def test_booted_inventory_timeout_retries_the_owned_read_once(self):
        for timeouts in (1, 2):
            with self.subTest(timeouts=timeouts):
                self.commands = SyntheticCommands()
                device = ios.OwnedSimulator(self.commands, ios.select_simulator(inventory()), SOURCE)
                run = self.commands.run
                remaining = timeouts

                def timeout_verification(args, **kwargs):
                    nonlocal remaining
                    if (args == ['xcrun', 'simctl', 'list', 'devices', '--json'] and
                            device.startup_step == 'verify-booted' and remaining):
                        remaining -= 1
                        raise ios.PreviewError('command-timeout')
                    return run(args, **kwargs)

                self.commands.run = timeout_verification
                if timeouts == 1:
                    device.create()
                    self.assertTrue(device.verified_fresh)
                else:
                    with self.assertRaisesRegex(ios.PreviewError, 'command-timeout'):
                        device.create()
                    self.assertFalse(device.verified_fresh)
                self.assertEqual(remaining, 0)
                self.assertTrue(device.cleanup()['deletedOwnedSimulator'])
                self.assertEqual(sum(args[:3] == ['xcrun', 'simctl', 'boot']
                                     for args, _ in self.commands.calls), 1)

    def test_metro_listener_blocks_runtime_without_disabling_any_network(self):
        self.verify()
        self.commands.metro = True
        with self.assertRaisesRegex(ios.PreviewError, 'metro-listener-not-proven-absent'):
            self.runtime()
        self.assertFalse(any(args[:3] == ['xcrun', 'simctl', 'create'] for args, _ in self.commands.calls))
        saved = json.loads((self.root / 'evidence/ios-runtime-failure.json').read_text())
        self.assertFalse(saved['passed'])

    def test_destination_observations_cannot_override_a_failed_runtime_verdict(self):
        self.verify()
        original = self.commands.run
        observed = [
            'launch', 'diag-destination-failure', 'diag-content-count-1',
            'diag-content-hittable-yes', 'diag-link-selected-yes',
            'diag-heading-scoped-yes', 'diag-heading-global-yes',
            'diag-heading-global-hit-yes', 'diag-settings-marker-yes',
            'diag-nav-failure', 'diag-nav-hittable-yes',
            'diag-link-scoped-yes', 'diag-link-scoped-hit-yes',
            'diag-link-global-yes', 'diag-link-global-hit-yes',
            'diag-ready-content-yes', 'diag-storage-error-no',
            'diag-storage-loading-no', 'diag-storage-stage-unknown',
        ]

        def destination_failure(args, **kwargs):
            if args[0] == 'xcodebuild':
                # Later observations and a success marker cannot replace the
                # original failed test outcome.
                log = '\n'.join(ios.STAGE_MARKER + item for item in observed)
                log += '\n' + ios.STAGE_MARKER + 'diag-content-count-123456'
                log += '\n' + ios.STAGE_MARKER + 'diag-heading-global-/private/path'
                log += '\n' + ios.TEST_MARKER + json.dumps(result_value())
                return ios.CommandResult(65, log, 'PRIVATE native destination message')
            return original(args, **kwargs)

        self.commands.run = destination_failure
        with self.assertRaisesRegex(ios.PreviewError, 'runtime-xcodebuild-failed'):
            self.runtime()
        saved = json.loads((self.root / 'evidence/ios-runtime-failure.json').read_text())
        self.assertEqual(saved['stages'], observed)
        self.assertEqual(saved['xcodebuildExitCode'], 65)
        self.assertEqual(saved['failure'], 'runtime-xcodebuild-failed')
        self.assertTrue(saved['cleanup']['deletedOwnedSimulator'])
        for flag in ('passed', 'offlineVerified', 'physicalDeviceVerified',
                     'productionReleaseAccepted', 'privateApplicationDataExported'):
            self.assertFalse(saved[flag])
        serialized = json.dumps(saved)
        for forbidden in ('diag-content-count-123456', '/private/path', 'PRIVATE native destination message'):
            self.assertNotIn(forbidden, serialized)
        self.assertFalse((self.root / 'evidence/ios-runtime.json').exists())

    def test_navigation_diagnostics_do_not_override_runtime_failure(self):
        self.verify()
        original = self.commands.run
        observed = [
            'launch', 'diag-nav-failure', 'diag-nav-hittable-yes',
            'diag-link-scoped-no', 'diag-link-global-no',
            'diag-ready-content-no', 'diag-storage-error-yes',
            'diag-storage-loading-no', 'diag-storage-cipher-check',
        ]

        def navigation_failure(args, **kwargs):
            if args[0] == 'xcodebuild':
                log = '\n'.join(ios.STAGE_MARKER + item for item in observed)
                log += '\n' + ios.STAGE_MARKER + 'diag-storage-/private/path'
                log += '\n' + ios.TEST_MARKER + json.dumps(result_value())
                return ios.CommandResult(65, log, 'private native error')
            return original(args, **kwargs)

        self.commands.run = navigation_failure
        with self.assertRaisesRegex(ios.PreviewError, 'runtime-xcodebuild-failed'):
            self.runtime()
        saved = json.loads((self.root / 'evidence/ios-runtime-failure.json').read_text())
        self.assertEqual(saved['stages'], observed)
        self.assertEqual(saved['xcodebuildExitCode'], 65)
        self.assertEqual(saved['failure'], 'runtime-xcodebuild-failed')
        self.assertTrue(saved['cleanup']['deletedOwnedSimulator'])
        for flag in ('passed', 'offlineVerified', 'physicalDeviceVerified', 'productionReleaseAccepted'):
            self.assertFalse(saved[flag])
        self.assertFalse(saved['privateApplicationDataExported'])
        serialized = json.dumps(saved)
        for forbidden in ('/private/path', 'private native error'):
            self.assertNotIn(forbidden, serialized)
        self.assertFalse((self.root / 'evidence/ios-runtime.json').exists())

    def test_test_failure_retains_only_allowlisted_stage_and_deletes_owned_device(self):
        self.verify()
        self.commands.code = 65
        with self.assertRaisesRegex(ios.PreviewError, 'runtime-xcodebuild-failed'):
            self.runtime()
        saved = json.loads((self.root / 'evidence/ios-runtime-failure.json').read_text())
        self.assertEqual(saved['stages'], ['launch'])
        self.assertTrue(saved['cleanup']['deletedOwnedSimulator'])
        self.assertNotIn('not retained', json.dumps(saved))
        self.assertFalse((self.root / 'evidence/ios-runtime.json').exists())

    def test_success_marker_does_not_override_changed_host_preview(self):
        self.verify()
        self.commands.on_test = lambda: (self.output / ios.APP_NAME / 'Development').write_bytes(b'changed')
        with self.assertRaisesRegex(ios.PreviewError, 'preview-files-changed'):
            self.runtime()
        self.assertTrue(self.commands.deleted)

    def test_success_marker_does_not_override_failed_cleanup(self):
        self.verify()
        self.commands.delete_sticks = True
        with self.assertRaisesRegex(ios.PreviewError, 'owned-simulator-cleanup-unverified'):
            self.runtime()
        saved = json.loads((self.root / 'evidence/ios-runtime-failure.json').read_text())
        self.assertFalse(saved['passed'])
        self.assertFalse(saved['cleanup']['deletedOwnedSimulator'])

    def test_interruption_after_test_result_cannot_create_acceptance(self):
        self.verify()
        original = ios.verify_existing_preview
        calls = 0
        def interrupt_last(*args):
            nonlocal calls
            calls += 1
            if calls == 3:
                raise KeyboardInterrupt()
            return original(*args)
        with patch.object(ios, 'verify_existing_preview', side_effect=interrupt_last):
            with self.assertRaisesRegex(ios.PreviewError, 'unexpected-harness-error'):
                self.runtime()
        saved = json.loads((self.root / 'evidence/ios-runtime-failure.json').read_text())
        self.assertIn('checks', saved)
        self.assertFalse(saved['passed'])
        self.assertTrue(saved['cleanup']['deletedOwnedSimulator'])


class WireAndInventory(unittest.TestCase):
    def test_available_compatible_iphone_runtime_is_selected(self):
        self.assertEqual(ios.select_simulator(inventory())['runtimeIdentifier'], RUNTIME)

    def test_runtime_must_also_support_the_actual_app_deployment_minimum(self):
        with self.assertRaisesRegex(ios.PreviewError, 'compatible-simulator-unavailable'):
            ios.select_simulator(inventory(), minimum='27.0')

    def test_unavailable_old_incompatible_and_non_iphone_runtimes_fail(self):
        for kind in ('unavailable', 'old', 'device', 'bounds', 'malformed'):
            value = inventory()
            if kind == 'unavailable': value['runtimes'][0]['isAvailable'] = False
            if kind == 'old': value['runtimes'][0]['version'] = '16.3'
            if kind == 'device': value['devicetypes'][0]['productFamily'] = 'iPad'
            if kind == 'bounds': value['devicetypes'][0]['maxRuntimeVersion'] = 1
            if kind == 'malformed': value['devicetypes'][0]['minRuntimeVersion'] = True
            with self.subTest(kind=kind), self.assertRaises(ios.PreviewError):
                ios.select_simulator(value)

    def test_ambiguous_or_oversized_inventory_fails_before_selection(self):
        value = inventory()
        value['runtimes'].append(copy.deepcopy(value['runtimes'][0]))
        with self.assertRaisesRegex(ios.PreviewError, 'ambiguous-simulator-inventory'):
            ios.select_simulator(value)
        value = inventory()
        value['devicetypes'] *= 513
        with self.assertRaisesRegex(ios.PreviewError, 'simulator-inventory-limit'):
            ios.select_simulator(value)

    def test_malformed_device_group_cannot_prove_absence_or_ownership(self):
        for value in ({'devices': {RUNTIME: None}}, {'devices': {RUNTIME: ['unknown']}}, {'devices': []}):
            with self.subTest(value=value), self.assertRaisesRegex(ios.PreviewError, 'invalid-device-inventory'):
                ios.device_records(value)

    def test_exact_result_requires_all_checks_and_own_simulator(self):
        good = result_value()
        self.assertEqual(ios.runtime_result(ios.TEST_MARKER + json.dumps(good), UDID), good)
        variants = []
        for flag in ('standaloneLaunch', 'localDraftRecovered', 'workspaceIsolation', 'quotationRecovered', 'boqRecovered', 'bothWorkspacesRecovered'):
            changed = copy.deepcopy(good); changed[flag] = False; variants.append(changed)
        variants += [{**good, 'version': True}, {**good, 'extra': True}, {**good, 'simulatorUDID': 'different'},
                     {**good, 'bundleIdentifier': ios.PRODUCTION_ID}, {**good, 'observedConnectivity': 'pretend-offline'}]
        for variant in variants:
            with self.subTest(variant=variant), self.assertRaises(ios.PreviewError):
                ios.runtime_result(ios.TEST_MARKER + json.dumps(variant), UDID)

    def test_duplicate_result_unknown_output_and_duplicate_json_fields_fail(self):
        marker = ios.TEST_MARKER + json.dumps(result_value())
        for value in ('TEST SUCCEEDED', marker + '\n' + marker, ios.TEST_MARKER + '{"version":1,"version":1}'):
            with self.subTest(value=value[:30]), self.assertRaises(ios.PreviewError):
                ios.runtime_result(value, UDID)
        for value in ('{"a":NaN}', '{"a":Infinity}', '{"a":1,"a":2}'):
            with self.assertRaises(ios.PreviewError): ios.strict_json(value)

    def test_diagnostics_do_not_return_arbitrary_output(self):
        text = '\n'.join([ios.STAGE_MARKER+'launch', 'private:do not export', ios.STAGE_MARKER+'unknown', ios.STAGE_MARKER+'restart-a'])
        self.assertEqual(ios.public_stages(text), ['launch', 'restart-a'])

    def test_draft_entry_diagnostics_retain_only_fixed_flags(self):
        fixed = [
            'diag-draft-entry-failure', 'diag-draft-field-yes', 'diag-draft-value-no',
            'diag-draft-changed-no', 'diag-draft-keyboard-yes',
            'diag-draft-first-key', 'diag-draft-later-key', 'diag-draft-case-only',
            'diag-draft-shorter', 'diag-draft-longer', 'diag-draft-different-same-length',
            'diag-draft-exact-after-timeout',
        ]
        observed = ios.public_stages('\n'.join(ios.STAGE_MARKER + stage for stage in [
            *fixed, 'diag-draft-value-PrivateDraftName', 'diag-draft-keyboard-yes/PrivateDraftName',
        ]))
        self.assertEqual(observed, fixed)

    def test_navigation_diagnostic_stages_are_fixed_and_bounded(self):
        fixed = sorted(ios.NAV_DIAGNOSTIC_STAGES)
        allowed = ['launch', *fixed, *(['restart-a'] * 40)]
        log = '\n'.join(
            [ios.STAGE_MARKER + value for value in allowed[:len(fixed) + 1]]
            + [
                ios.STAGE_MARKER + 'diag-link-global-yes/private-value',
                ios.STAGE_MARKER + 'diag-storage-/private/path',
                'private-value: must not be retained',
            ]
            + [ios.STAGE_MARKER + 'restart-a'] * 40
        )
        observed = ios.public_stages(log)
        self.assertEqual(observed, allowed[:32])
        self.assertEqual(len(observed), 32)
        self.assertNotIn('private', json.dumps(observed))

    def test_workflow_transports_the_exact_harness_stage_allowlist(self):
        root = Path(__file__).resolve().parents[2]
        workflow = (root / '.github/workflows/v3-universal.yml').read_text()
        blocks = workflow.split('          stage_labels = {')[1:]
        self.assertEqual(len(blocks), 2)
        for block in blocks:
            expression = '{' + block.split('          }', 1)[0] + '}'
            self.assertEqual(ast.literal_eval(expression), set(ios.STAGES))

    def test_navigation_diagnostics_preserve_the_frozen_failure_and_privacy(self):
        root = Path(__file__).resolve().parents[2]
        swift = (root / 'v3/tests/ios/StandalonePreviewTests.swift').read_text()
        diagnostic = swift.split('private func navigationFailure(', 1)[1].split('private func route(', 1)[0]
        route = swift.split('private func route(', 1)[1].split('private func waitForLeadRegister()', 1)[0]
        self.assertIn('let reachable = link.exists && link.isHittable', route)
        self.assertIn('if !reachable { navigationFailure(path, navigation: navigation, link: link) }', route)
        self.assertIn('try require(reachable, "Preview navigation item is unreachable")', route)
        self.assertLess(route.index('let reachable ='), route.index('if !reachable'))
        self.assertLess(route.index('if !reachable'), route.index('try require(reachable'))
        self.assertLess(route.index('try require(reachable'), route.index('link.tap()'))
        self.assertIn('for attempt in 0..<24', route)
        self.assertIn('if attempt < 12', route)
        self.assertEqual(route.count('waitForExistence(timeout: 30)'), 2)
        for forbidden in ('debugDescription', '.label', '.value', '.frame', '.tap(', '.swipe', 'waitForExistence(', 'app.launch(', 'app.terminate('):
            self.assertNotIn(forbidden, diagnostic)
        self.assertIn('matching(identifier: "workspace-nav:" + path)', diagnostic)
        self.assertIn('matching(identifier: "workspace-content")', diagnostic)
        self.assertIn('element(["Protected local storage is unavailable."]).exists', diagnostic)
        self.assertIn('element(["Opening protected local storage…"]).exists', diagnostic)

    def test_destination_diagnostics_are_read_only_after_the_original_wait_fails(self):
        root = Path(__file__).resolve().parents[2]
        swift = (root / 'v3/tests/ios/StandalonePreviewTests.swift').read_text()
        diagnostic = swift.split('private func destinationFailure(', 1)[1].split('private func route(', 1)[0]
        route = swift.split('private func route(', 1)[1].split('private func waitForLeadRegister()', 1)[0]
        frozen = 'let arrived = heading.waitForExistence(timeout: 30)'
        observation = 'destinationFailure(path, title: title, navigation: navigation,'
        verdict = 'try require(arrived, "Preview destination did not open")'
        self.assertIn(frozen, route)
        self.assertIn(observation, route)
        self.assertIn(verdict, route)
        self.assertLess(route.index('link.tap()'), route.index(frozen))
        self.assertLess(route.index('let keyboardWasVisible ='), route.index('link.tap()'))
        self.assertLess(route.index(frozen), route.index(observation))
        self.assertLess(route.index(observation), route.index(verdict))
        self.assertEqual(route.count('heading.waitForExistence('), 1)
        self.assertIn('NSPredicate(format: "label == %@", title)', route)
        self.assertIn('A global title can also match navigation text; it never proves arrival.', swift)
        for label in ('diag-content-count-0', 'diag-content-count-1', 'diag-content-count-multiple'):
            self.assertIn(label, diagnostic)
            self.assertIn(label, ios.STAGES)
        self.assertIn('link.exists && link.isSelected', diagnostic)
        self.assertIn('("diag-route-keyboard-before-tap", keyboardWasVisible)', diagnostic)
        for label in ('diag-route-keyboard-before-tap-yes', 'diag-route-keyboard-before-tap-no'):
            self.assertIn(label, ios.STAGES)
        self.assertIn('let scopedHeading = content.descendants(', diagnostic)
        self.assertIn('("diag-heading-scoped", scopedHeading.exists)', diagnostic)
        self.assertIn('globalExists && globalHeading.isHittable', diagnostic)
        self.assertIn('"Active synthetic workspace: A", "Active synthetic workspace: B"', diagnostic)
        self.assertIn('navigationFailure(path, navigation: navigation, link: link)', diagnostic)
        for forbidden in ('debugDescription', '.label', '.value', '.frame', '.tap(',
                          '.swipe', 'waitForExistence(', 'app.launch(', 'app.terminate(', 'print('):
            self.assertNotIn(forbidden, diagnostic)

    def test_source_diagnostics_retain_only_location_and_fixed_category(self):
        log = '\n'.join([
            '/temporary/private/path/StandalonePreviewTests.swift:71:12: error: cannot find private-value in scope',
            'another.swift:1:2: error: do not retain this',
            'key material and arbitrary output must not be retained',
        ])
        value = ios.public_test_diagnostics(log)
        self.assertEqual(value, [{'source': 'StandalonePreviewTests.swift', 'line': 71, 'column': 12, 'category': 'symbol-unavailable'}])
        self.assertNotIn('private', json.dumps(value))

    def test_test_scheme_has_only_release_ui_bundle_and_no_app_dependency(self):
        root = Path(__file__).resolve().parents[1] / 'tests/ios'
        scheme = ET.parse(root / 'BusinessOSPreviewRuntime.xcodeproj/xcshareddata/xcschemes/BusinessOSPreviewRuntime.xcscheme').getroot()
        self.assertEqual(scheme.find('TestAction').get('buildConfiguration'), 'Release')
        self.assertEqual(scheme.find('BuildAction').get('buildImplicitDependencies'), 'NO')
        refs = scheme.findall('.//BuildableReference')
        self.assertTrue(refs)
        self.assertTrue(all(r.get('BuildableName') == 'BusinessOSPreviewRuntime.xctest' for r in refs))
        self.assertEqual(scheme.find('.//TestableReference').get('skipped'), 'NO')
        project = (root / 'BusinessOSPreviewRuntime.xcodeproj/project.pbxproj').read_text()
        self.assertIn('productType = "com.apple.product-type.bundle.ui-testing";', project)
        self.assertIn('dependencies = ();', project)
        self.assertNotIn('TEST_HOST', project)
        self.assertNotIn('PBXShellScriptBuildPhase', project)

    def test_expected_simulator_is_bound_to_the_ui_test_bundle(self):
        root = Path(__file__).resolve().parents[1] / 'tests/ios'
        project = (root / 'BusinessOSPreviewRuntime.xcodeproj/project.pbxproj').read_text()
        self.assertIn('INFOPLIST_FILE = RuntimeInfo.plist;', project)
        self.assertIn('INFOPLIST_EXPAND_BUILD_SETTINGS = YES;', project)
        template = plistlib.loads((root / 'RuntimeInfo.plist').read_bytes())
        self.assertEqual(template, {
            'BusinessOSExpectedSimulatorUDID': '$(BUSINESS_OS_EXPECTED_SIMULATOR_UDID)',
        })
        swift = (root / 'StandalonePreviewTests.swift').read_text()
        self.assertIn('object(forInfoDictionaryKey: "BusinessOSExpectedSimulatorUDID")', swift)
        self.assertIn('guard simulator.lowercased() == expected.lowercased() else', swift)
        self.assertLess(swift.index('guard simulator.lowercased()'), swift.index('stage("launch")'))

    def test_navigation_uses_visible_links_and_confirms_the_destination(self):
        root = Path(__file__).resolve().parents[2]
        swift = (root / 'v3/tests/ios/StandalonePreviewTests.swift').read_text()
        frame = (root / 'apps/universal/src/ui/WorkspaceFrame.tsx').read_text()
        route = swift.split('private func route(', 1)[1].split('private func waitForLeadRegister()', 1)[0]
        self.assertIn('matching(identifier: "workspace-navigation")', route)
        self.assertIn('matching(identifier: "workspace-nav:" + path)', route)
        self.assertIn('testID={`workspace-nav:${href}`}', frame)
        self.assertIn('testID="workspace-navigation"\n          keyboardShouldPersistTaps="handled"', frame)
        self.assertIn('navigation.swipeLeft()', route)
        self.assertIn('navigation.swipeRight()', route)
        self.assertIn('link.tap()', route)
        self.assertIn('matching(identifier: "workspace-heading:" + path)', route)
        self.assertIn('NSPredicate(format: "label == %@", title)', route)
        self.assertIn('heading.waitForExistence(', route)
        self.assertNotIn('app.open(', route)

    def test_fixture_contact_entry_preserves_character_case_and_exact_prefixes(self):
        root = Path(__file__).resolve().parents[2]
        fields = (root / 'apps/universal/src/ui/NativeFields.tsx').read_text()
        editor = (root / 'apps/universal/src/app/modules/[module]/[id].tsx').read_text()
        input_field = (root / 'apps/universal/src/ui/components.tsx').read_text()
        swift = (root / 'v3/tests/ios/StandalonePreviewTests.swift').read_text()
        draft = swift.split('private func createDraft(', 1)[1].split('private func openDraft(', 1)[0]
        reopened = swift.split('private func openDraft(', 1)[1].split('private func switchWorkspace(', 1)[0]
        self.assertIn('const nameField = contactNameField(moduleId);', editor)
        self.assertIn('verbatimKeys={nameField ? [nameField] : undefined}', editor)
        self.assertIn('testID={verbatim ? `draft-field:${field.key}` : undefined}', fields)
        self.assertIn('testID={testID}', input_field)
        self.assertIn("autoCapitalize={verbatim ? 'none' : undefined}", fields)
        self.assertIn("autoCorrect={verbatim ? false : undefined}", fields)
        self.assertIn('autoCorrect={autoCorrect}', input_field)
        self.assertIn('for index in letters.indices {', draft)
        self.assertIn('field.typeText(String(letters[index]))', draft)
        self.assertIn('stage("draft-register-ready")', draft)
        self.assertIn('stage("draft-name-saved")', draft)
        self.assertIn('let expected = String(letters[...index])', draft)
        self.assertIn('field.value as? String == expected', draft)
        self.assertIn('let entered = XCTWaiter.wait(for: [changed], timeout: 30) == .completed', draft)
        self.assertIn('if !entered {', draft)
        self.assertIn(
            'draftEntryFailure(field, previous: previous, expected: expected, firstKey: index == 0)', draft,
        )
        self.assertIn('try require(entered, "Exact synthetic draft value was not entered")', draft)
        for attempt in (draft, reopened):
            self.assertIn('app.textFields.matching(identifier: "draft-field:name")', attempt)
        self.assertIn('field.value as? String == value', reopened)
        self.assertIn('try require(XCTWaiter.wait(for: [restored]', reopened)
        self.assertIn('try wait(["Open " + value, value])', draft)

    def test_native_route_identifiers_are_on_the_shared_headings(self):
        root = Path(__file__).resolve().parents[2] / 'apps/universal/src'
        screen = (root / 'ui/components.tsx').read_text()
        self.assertIn('accessibilityRole="header"', screen)
        self.assertIn('accessibilityLabel={headingTestID ? title : undefined}', screen)
        self.assertIn('testID={headingTestID}', screen)
        for path, identifier in (
            ('app/settings.tsx', '/settings'),
            ('app/modules/[module]/index.tsx', '/modules/leads'),
            ('ui/QuotationEditor.tsx', '/quotations'),
            ('ui/BoqEditor.tsx', '/boq'),
        ):
            self.assertIn('workspace-heading:' + identifier, (root / path).read_text())

    def test_lead_register_checks_the_active_fixture_after_workspace_switch(self):
        root = Path(__file__).resolve().parents[2]
        swift = (root / 'v3/tests/ios/StandalonePreviewTests.swift').read_text()
        fixture = (root / 'apps/universal/src/data/demo-workspace.ts').read_text()
        self.assertIn('workspace = name', swift)
        for title in ('Sample villa enquiry', 'Sample office enquiry'):
            self.assertIn(title, swift)
            self.assertIn(title, fixture)
        self.assertEqual(swift.count('try waitForLeadRegister()'), 2)

    def test_vertical_scrolling_uses_identified_content_surfaces(self):
        root = Path(__file__).resolve().parents[2]
        swift = (root / 'v3/tests/ios/StandalonePreviewTests.swift').read_text()
        frame = (root / 'apps/universal/src/ui/WorkspaceFrame.tsx').read_text()
        screen = (root / 'apps/universal/src/ui/components.tsx').read_text()
        register = (root / 'apps/universal/src/app/modules/[module]/index.tsx').read_text()
        self.assertIn('testID="workspace-content"', frame)
        self.assertIn('testID="workspace-navigation"', frame)
        self.assertIn('horizontal={!wide}', frame)
        self.assertIn('testID="workspace-screen-scroll"', screen)
        self.assertIn('testID="workspace-register-scroll"', register)
        scroll = swift.split('private func contentScroll()', 1)[1].split('private func seek(', 1)[0]
        self.assertIn('["workspace-screen-scroll", "workspace-register-scroll"]', scroll)
        self.assertIn('NSPredicate(format: "identifier IN %@", argumentArray: [scrollIDs])', scroll)
        self.assertIn('first(where: { $0.isHittable })', scroll)
        self.assertNotIn('workspace-navigation', scroll)
        self.assertNotIn('content.scrollViews', scroll)
        self.assertNotIn('app.scrollViews', swift)
        self.assertEqual(swift.count('try contentScroll()'), 4)


class ProcessBounds(unittest.TestCase):
    def descendant_probe(self, inherit_pipes):
        with tempfile.TemporaryDirectory() as directory:
            marker = str(Path(directory) / 'late-write')
            child = f"import time;from pathlib import Path;time.sleep(.4);Path({marker!r}).write_text('late')"
            stream_args = '' if inherit_pipes else ',stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL'
            parent = f"import subprocess,sys;subprocess.Popen([sys.executable,'-c',{child!r}]{stream_args})"
            script = f'''
import ctypes,json,sys,time
from pathlib import Path
sys.path.insert(0,{str(Path(__file__).parent)!r})
import ios_simulator_acceptance as ios
# Limit Linux orphan adoption to this disposable test subprocess. This lets
# the harness reap its own killed process-group descendants deterministically.
if sys.platform.startswith('linux'):
    assert ctypes.CDLL(None).prctl(36,1,0,0,0)==0
commands=ios.Commands()
reason=None
try:
    commands.run([sys.executable,'-c',{parent!r}],timeout=.1)
except ios.PreviewError as error:
    reason=str(error)
time.sleep(.55)
assert not Path({marker!r}).exists(), 'A command descendant survived the boundary'
assert commands.settled is True
print(json.dumps({{'reason':reason,'settled':commands.settled}}))
'''
            result = subprocess.run([sys.executable, '-B', '-c', script], text=True, capture_output=True, timeout=8)
            self.assertEqual(result.returncode, 0, result.stderr)
            return json.loads(result.stdout)

    def test_exited_leader_with_descendant_pipe_cannot_mutate_after_timeout(self):
        value = self.descendant_probe(True)
        self.assertEqual(value, {'reason': 'command-timeout', 'settled': True})

    def test_exited_leader_with_closed_child_pipes_is_not_a_successful_command(self):
        value = self.descendant_probe(False)
        self.assertEqual(value, {'reason': 'command-descendants-remained', 'settled': True})

    def test_unknown_group_settlement_blocks_every_subsequent_command(self):
        commands = ios.Commands()
        with patch.object(ios, 'COMMAND_SETTLEMENT_TIMEOUT', 0.02), patch.object(ios.os, 'killpg', return_value=None):
            with self.assertRaisesRegex(ios.PreviewError, 'command-group-unsettled'):
                commands.run([sys.executable, '-c', 'pass'])
        self.assertFalse(commands.settled)
        with patch.object(ios.subprocess, 'Popen') as spawn:
            with self.assertRaisesRegex(ios.PreviewError, 'command-group-unsettled'):
                commands.run([sys.executable, '-c', 'pass'])
        spawn.assert_not_called()

    def test_input_is_closed_and_output_is_collected_without_shell(self):
        result = ios.Commands().run([sys.executable, '-c', 'import sys;sys.stdout.buffer.write(sys.stdin.buffer.read())'], input_bytes=b'opaque fixture', timeout=2)
        self.assertEqual(result.stdout, 'opaque fixture')

    def test_output_limit_kills_and_reaps_process(self):
        with self.assertRaisesRegex(ios.PreviewError, 'command-output-limit'):
            ios.Commands().run([sys.executable, '-c', 'import sys,time;sys.stdout.write("x"*8192);sys.stdout.flush();time.sleep(5)'], max_bytes=100, timeout=2)

    def test_deadline_cannot_be_satisfied_by_late_output(self):
        with self.assertRaisesRegex(ios.PreviewError, 'command-timeout'):
            ios.Commands().run([sys.executable, '-c', 'import time;time.sleep(5);print("late success")'], timeout=0.05)

    def test_nonzero_exit_and_input_size_fail(self):
        with self.assertRaisesRegex(ios.PreviewError, 'command-failed'):
            ios.Commands().run([sys.executable, '-c', 'raise SystemExit(3)'])
        with self.assertRaisesRegex(ios.PreviewError, 'command-input-limit'):
            ios.Commands().run([sys.executable, '-c', 'pass'], input_bytes=b'x'*(4*ios.MAX_COMMAND_BYTES+1))


if __name__ == '__main__':
    unittest.main()
