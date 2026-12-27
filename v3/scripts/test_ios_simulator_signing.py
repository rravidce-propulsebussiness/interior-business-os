"""Portable packaging guards; synthetic signatures are not native signing proof."""
import copy
import hashlib
import plistlib
from pathlib import Path
import struct
import tempfile
import unittest
from types import SimpleNamespace

import ios_simulator_signing as signing


def entitlements():
    return {
        'application-identifier': signing.BUNDLE_ID,
        'keychain-access-groups': [signing.BUNDLE_ID],
    }


def thin_image(architecture='arm64', xml=None, *, include_xml=True, include_der=False, signature=True):
    sections = []
    if include_xml:
        sections.append((b'__entitlements', plistlib.dumps(entitlements() if xml is None else xml)))
    if include_der:
        sections.append((b'__ents_der', b'SYNTHETIC-DER-NOT-DECODED'))
    segment_length = 72 + 80 * len(sections)
    command_bytes = segment_length + (16 if signature else 0)
    payload_offset = 32 + command_bytes
    payload = b''
    section_commands = []
    for name, data in sections:
        section_commands.append(struct.pack(
            '<16s16sQQIIIIIIII', name, b'__TEXT', 0, len(data),
            payload_offset + len(payload), 0, 0, 0, 0, 0, 0, 0,
        ))
        payload += data
    signature_bytes = b'SYNTHETIC-SIGNATURE' if signature else b''
    total = payload_offset + len(payload) + len(signature_bytes)
    header = struct.pack(
        '<IiiIIIII', 0xfeedfacf, {'arm64': 0x0100000c, 'x86_64': 0x01000007}[architecture],
        0, 2, 1 + int(signature), command_bytes, 0, 0,
    )
    segment = struct.pack('<II16sQQQQiiII', 0x19, segment_length, b'__TEXT', 0, total, 0, total, 5, 5, len(sections), 0)
    signature_command = struct.pack('<IIII', 0x1d, 16, payload_offset + len(payload), len(signature_bytes)) if signature else b''
    return header + segment + b''.join(section_commands) + signature_command + payload + signature_bytes


class Commands:
    def __init__(self, images):
        self.images = images
        self.calls = []
        self.failed_architecture = None
        self.description = (
            'Identifier=' + signing.BUNDLE_ID + '\nSignature=adhoc\nTeamIdentifier=not set\n'
        )

    def run(self, args, **options):
        self.calls.append((args, options))
        if args[0] == '/usr/bin/codesign':
            architecture = args[args.index('--arch') + 1]
            if '--verify' in args:
                return SimpleNamespace(code=1 if architecture == self.failed_architecture else 0,
                                       stdout='', stderr='PRIVATE command detail')
            if '--display' in args:
                return SimpleNamespace(code=0, stdout='', stderr=self.description)
        if args[:2] == ['xcrun', 'lipo']:
            architecture = args[args.index('-thin') + 1]
            Path(args[args.index('-output') + 1]).write_bytes(self.images[architecture])
            return SimpleNamespace(code=0, stdout='', stderr='')
        raise AssertionError('Unexpected synthetic inspection command')


class SigningChecks(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.app = self.root / 'Preview.app'
        self.app.mkdir()
        self.info = {
            'CFBundleIdentifier': signing.BUNDLE_ID,
            'CFBundleSupportedPlatforms': ['iPhoneSimulator'],
            'DTPlatformName': 'iphonesimulator',
            'CFBundleExecutable': 'Preview',
        }
        self.save_info()
        self.images = {architecture: thin_image(architecture) for architecture in ('arm64', 'x86_64')}
        self.executable = self.app / 'Preview'
        self.executable.write_bytes(self.images['arm64'])
        self.commands = Commands(self.images)

    def save_info(self):
        (self.app / 'Info.plist').write_bytes(plistlib.dumps(self.info))

    def test_both_architectures_require_signature_and_actual_embedded_identity(self):
        value = signing.verify_simulator_signing(self.app, ['arm64', 'x86_64'], self.commands)
        self.assertEqual(set(value['architectures']), {'arm64', 'x86_64'})
        self.assertFalse(value['physicalDeviceVerified'])
        self.assertFalse(value['productionSigningVerified'])
        for entry in value['architectures'].values():
            self.assertTrue(entry['adHocSignatureVerified'])
            self.assertTrue(entry['embeddedXmlIdentityVerified'])
            self.assertTrue(entry['keychainGroupVerified'])
            self.assertFalse(entry['embeddedDerEntitlementsPresent'])
        verification = [args for args, _ in self.commands.calls if '--verify' in args]
        self.assertEqual([args[args.index('--arch') + 1] for args in verification], ['arm64', 'x86_64'])
        for args, options in self.commands.calls:
            self.assertFalse(any(value in args for value in ('--sign', '--force', 'simctl', 'security')))
            self.assertEqual(options['timeout'], 30)
            self.assertEqual(options['max_bytes'], 65536)

    def test_missing_xml_wrong_identity_extra_groups_and_real_team_are_denied(self):
        variants = (
            {**entitlements(), 'application-identifier': 'com.propulse.businessos'},
            {**entitlements(), 'com.apple.application-identifier': 'other.application'},
            {**entitlements(), 'keychain-access-groups': ['other.group']},
            {**entitlements(), 'keychain-access-groups': [signing.BUNDLE_ID, 'other.group']},
            {**entitlements(), 'com.apple.developer.team-identifier': 'PRIVATE-TEAM'},
            {},
        )
        for value in variants:
            self.executable.write_bytes(thin_image(xml=value))
            with self.assertRaises(signing.SimulatorSigningError) as caught:
                signing.read_embedded_entitlements(self.executable, 'arm64')
            self.assertEqual(caught.exception.reason, 'simulator-entitlement-identity-mismatch')
            self.assertNotIn('PRIVATE', str(caught.exception))
        self.executable.write_bytes(thin_image(include_xml=False, include_der=True))
        with self.assertRaisesRegex(signing.SimulatorSigningError, 'simulator-entitlements-required'):
            signing.read_embedded_entitlements(self.executable, 'arm64')

    def test_signature_failure_or_ambiguous_signer_metadata_is_fatal(self):
        self.executable.write_bytes(thin_image(signature=False))
        with self.assertRaisesRegex(signing.SimulatorSigningError, 'simulator-signature-required'):
            signing.read_embedded_entitlements(self.executable, 'arm64')
        self.executable.write_bytes(self.images['arm64'])
        self.commands.failed_architecture = 'x86_64'
        with self.assertRaisesRegex(signing.SimulatorSigningError, 'simulator-signature-required'):
            signing.verify_simulator_signing(self.app, ['arm64', 'x86_64'], self.commands)
        for text in (
            'Identifier=' + signing.BUNDLE_ID + '\nSignature=Apple Development\nTeamIdentifier=not set\n',
            self.commands.description + 'Identifier=' + signing.BUNDLE_ID + '\n',
            self.commands.description + 'Authority=PRIVATE SIGNER\n',
            self.commands.description.replace('not set', 'PRIVATE TEAM'),
        ):
            with self.assertRaises(signing.SimulatorSigningError) as caught:
                signing.verify_signature_description(SimpleNamespace(code=0, stdout='', stderr=text))
            self.assertNotIn('PRIVATE', str(caught.exception))

    def test_nonisolated_products_profiles_and_unsafe_architectures_start_no_commands(self):
        for key, value in (
            ('CFBundleIdentifier', 'com.propulse.businessos'),
            ('CFBundleSupportedPlatforms', ['iPhoneOS']),
            ('DTPlatformName', 'iphoneos'),
            ('CFBundleExecutable', '../outside'),
        ):
            saved = self.info[key]
            self.info[key] = value
            self.save_info()
            with self.assertRaises(signing.SimulatorSigningError):
                signing.verify_simulator_signing(self.app, ['arm64'], self.commands)
            self.info[key] = saved
        self.save_info()
        profile = self.app / 'embedded.mobileprovision'
        profile.write_bytes(b'PRIVATE PROFILE')
        with self.assertRaises(signing.SimulatorSigningError):
            signing.verify_simulator_signing(self.app, ['arm64'], self.commands)
        profile.unlink()
        for architectures in ([], ['arm64', 'arm64'], ['physical'], ['arm64', 1]):
            with self.assertRaises(signing.SimulatorSigningError):
                signing.verify_simulator_signing(self.app, architectures, self.commands)
        self.assertEqual(self.commands.calls, [])

    def test_macho_bounds_cpu_and_duplicate_sections_are_rejected(self):
        with self.assertRaises(signing.SimulatorSigningError):
            signing.read_embedded_entitlements(self.executable, 'x86_64')
        for position, value in ((16, 999999), (20, 99999999), (32 + 4, 7), (32 + 72 + 48, 99999999)):
            image = bytearray(self.images['arm64'])
            struct.pack_into('<I', image, position, value)
            self.executable.write_bytes(image)
            with self.assertRaises(signing.SimulatorSigningError):
                signing.read_embedded_entitlements(self.executable, 'arm64')
        image = bytearray(thin_image(include_der=True))
        second = 32 + 72 + 80
        image[second:second + 16] = b'__entitlements'.ljust(16, b'\0')
        self.executable.write_bytes(image)
        with self.assertRaises(signing.SimulatorSigningError):
            signing.read_embedded_entitlements(self.executable, 'arm64')

    def test_metadata_cannot_claim_missing_checks_extra_authority_or_nonboolean_values(self):
        value = signing.verify_simulator_signing(self.app, ['arm64'], self.commands)
        variants = []
        for key, changed in (('version', True), ('productionSigningVerified', True),
                             ('physicalDeviceVerified', True), ('extra', 'PRIVATE')):
            variants.append({**value, key: changed})
        missing = copy.deepcopy(value)
        missing['architectures']['arm64']['keychainGroupVerified'] = False
        variants.append(missing)
        nonboolean = copy.deepcopy(value)
        nonboolean['architectures']['arm64']['embeddedDerEntitlementsPresent'] = 1
        variants.append(nonboolean)
        for variant in variants:
            with self.assertRaises(signing.SimulatorSigningError):
                signing.validate_signing_evidence(variant, ['arm64'])

    def test_inspection_preserves_every_app_byte_and_does_not_export_native_messages(self):
        paths = list(self.app.iterdir())
        before = {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in paths}
        value = signing.verify_simulator_signing(self.app, ['arm64', 'x86_64'], self.commands)
        after = {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in paths}
        self.assertEqual(before, after)
        self.assertNotIn('PRIVATE', repr(value))
        self.assertNotIn(str(self.root), repr(value))


if __name__ == '__main__':
    unittest.main()
