"""Read-only functional signing checks for the isolated simulator preview.

This verifies built packaging metadata and standard code signatures. It does
not establish production signing, provisioning, device support or runtime use.
"""
from pathlib import Path
import plistlib
import re
import struct
import tempfile

BUNDLE_ID = 'in.sghomes.businessos.v3development'
ARCHITECTURES = frozenset({'arm64', 'x86_64'})
MAX_EXECUTABLE_BYTES = 256 * 1024 * 1024
MAX_ENTITLEMENT_BYTES = 65536
SIGNING_FAILURES = frozenset({
    'simulator-signature-required',
    'simulator-signature-identity-mismatch',
    'simulator-entitlements-required',
    'simulator-entitlement-identity-mismatch',
    'invalid-simulator-signing-input',
})


class SimulatorSigningError(RuntimeError):
    def __init__(self, reason):
        self.reason = reason if reason in SIGNING_FAILURES else 'invalid-simulator-signing-input'
        super().__init__(self.reason)


def require(value, reason='invalid-simulator-signing-input'):
    if not value:
        raise SimulatorSigningError(reason)


def app_executable(app):
    require(not app.is_symlink() and app.is_dir())
    info_path = app / 'Info.plist'
    require(not info_path.is_symlink() and info_path.is_file()
            and info_path.stat().st_size <= MAX_ENTITLEMENT_BYTES)
    info = plistlib.loads(info_path.read_bytes())
    require(type(info) is dict and info.get('CFBundleIdentifier') == BUNDLE_ID
            and info.get('CFBundleSupportedPlatforms') == ['iPhoneSimulator']
            and info.get('DTPlatformName') == 'iphonesimulator'
            and type(info.get('CFBundleExecutable')) is str
            and re.fullmatch(r'[A-Za-z0-9_-]+', info['CFBundleExecutable']))
    require(not (app / 'embedded.mobileprovision').exists()
            and not (app / 'embedded.mobileprovision').is_symlink())
    executable = app / info['CFBundleExecutable']
    require(not executable.is_symlink() and executable.is_file()
            and executable.stat().st_size <= MAX_EXECUTABLE_BYTES)
    return executable


def verify_signature_description(result):
    require(result.code == 0, 'simulator-signature-required')
    lines = (result.stdout + '\n' + result.stderr).splitlines()
    fields = {}
    for name in ('Identifier', 'Signature', 'TeamIdentifier'):
        matches = [line[len(name) + 1:] for line in lines if line.startswith(name + '=')]
        require(len(matches) == 1, 'simulator-signature-identity-mismatch')
        fields[name] = matches[0]
    require(fields == {
        'Identifier': BUNDLE_ID, 'Signature': 'adhoc', 'TeamIdentifier': 'not set',
    }, 'simulator-signature-identity-mismatch')
    require(not any(line.startswith('Authority=') for line in lines),
            'simulator-signature-identity-mismatch')


def read_embedded_entitlements(executable, architecture):
    expected_cpu = {'arm64': 0x0100000c, 'x86_64': 0x01000007}
    require(architecture in expected_cpu and not executable.is_symlink())
    size = executable.stat().st_size
    require(size <= MAX_EXECUTABLE_BYTES)
    with executable.open('rb') as stream:
        header = stream.read(32)
        require(len(header) == 32 and header[:4] == b'\xcf\xfa\xed\xfe')
        _, cpu, _, filetype, count, command_bytes, _, _ = struct.unpack('<IiiIIIII', header)
        require(cpu == expected_cpu[architecture] and filetype == 2
                and count <= 4096 and command_bytes <= 2 * 1024 * 1024
                and 32 + command_bytes <= size)
        commands = stream.read(command_bytes)
        require(len(commands) == command_bytes)
        offset = 0
        xml = None
        der_present = False
        signature_present = False
        for _ in range(count):
            require(offset + 8 <= len(commands))
            command, length = struct.unpack_from('<II', commands, offset)
            require(length >= 8 and length % 8 == 0 and offset + length <= len(commands))
            if command == 0x19:
                require(length >= 72)
                segment_name = commands[offset + 8:offset + 24].split(b'\0')[0]
                sections = struct.unpack_from('<I', commands, offset + 64)[0]
                require(sections <= 128 and length == 72 + 80 * sections)
                for section in range(sections):
                    start = offset + 72 + 80 * section
                    name = commands[start:start + 16].split(b'\0')[0]
                    segment = commands[start + 16:start + 32].split(b'\0')[0]
                    if (segment_name != b'__TEXT' or segment != b'__TEXT'
                            or name not in (b'__entitlements', b'__ents_der')):
                        continue
                    length_in_file = struct.unpack_from('<Q', commands, start + 40)[0]
                    start_in_file = struct.unpack_from('<I', commands, start + 48)[0]
                    require(0 < length_in_file <= MAX_ENTITLEMENT_BYTES
                            and start_in_file + length_in_file <= size)
                    if name == b'__ents_der':
                        require(not der_present)
                        der_present = True
                    else:
                        require(xml is None)
                        stream.seek(start_in_file)
                        data = stream.read(length_in_file)
                        require(len(data) == length_in_file)
                        xml = plistlib.loads(data.rstrip(b'\0'))
                        require(type(xml) is dict)
            elif command == 0x1d:
                require(length == 16 and not signature_present)
                start_in_file, length_in_file = struct.unpack_from('<II', commands, offset + 8)
                require(length_in_file > 0 and start_in_file + length_in_file <= size)
                signature_present = True
            offset += length
        require(offset == len(commands))
    require(signature_present, 'simulator-signature-required')
    require(xml is not None, 'simulator-entitlements-required')
    # Simulator application entitlements live in the simulated Mach-O section,
    # distinct from the host code-signature entitlement dictionary.
    require(xml.get('application-identifier') == BUNDLE_ID
            and xml.get('com.apple.application-identifier') in (None, BUNDLE_ID)
            and xml.get('keychain-access-groups') == [BUNDLE_ID]
            and xml.get('com.apple.developer.team-identifier') in (None, ''),
            'simulator-entitlement-identity-mismatch')
    return {
        'embeddedXmlIdentityVerified': True,
        'keychainGroupVerified': True,
        # Presence only; DER values are not decoded or inferred from this flag.
        'embeddedDerEntitlementsPresent': der_present,
    }


def validate_signing_evidence(value, architectures):
    require(type(value) is dict and set(value) == {
        'version', 'kind', 'architectures', 'physicalDeviceVerified', 'productionSigningVerified',
    })
    require(type(value['version']) is int and value['version'] == 1
            and value['kind'] == 'ad-hoc-simulator-only'
            and value['physicalDeviceVerified'] is False
            and value['productionSigningVerified'] is False
            and type(value['architectures']) is dict
            and set(value['architectures']) == set(architectures))
    require(bool(architectures) and set(architectures) <= ARCHITECTURES
            and len(architectures) == len(set(architectures)))
    for entry in value['architectures'].values():
        require(type(entry) is dict and set(entry) == {
            'adHocSignatureVerified', 'codeSigningIdentifierVerified',
            'embeddedXmlIdentityVerified', 'keychainGroupVerified',
            'embeddedDerEntitlementsPresent',
        })
        require(all(entry[name] is True for name in (
            'adHocSignatureVerified', 'codeSigningIdentifierVerified',
            'embeddedXmlIdentityVerified', 'keychainGroupVerified',
        )) and type(entry['embeddedDerEntitlementsPresent']) is bool)
    return value


def verify_simulator_signing(app, architectures, commands):
    require(type(architectures) is list and bool(architectures)
            and all(type(value) is str for value in architectures)
            and len(architectures) == len(set(architectures))
            and set(architectures) <= ARCHITECTURES)
    executable = app_executable(app)
    entries = {}
    with tempfile.TemporaryDirectory(prefix='v3-simulator-signature-check-') as temp:
        for architecture in architectures:
            checked = commands.run(
                ['/usr/bin/codesign', '--verify', '--deep', '--strict', '--arch', architecture, str(app)],
                timeout=30, max_bytes=65536, check=False,
            )
            require(checked.code == 0, 'simulator-signature-required')
            description = commands.run(
                ['/usr/bin/codesign', '--display', '--verbose=4', '--arch', architecture, str(app)],
                timeout=30, max_bytes=65536, check=False,
            )
            verify_signature_description(description)
            thin = executable
            if len(architectures) > 1:
                thin = Path(temp) / ('preview-' + architecture)
                commands.run(
                    ['xcrun', 'lipo', str(executable), '-thin', architecture, '-output', str(thin)],
                    timeout=30, max_bytes=65536,
                )
            entries[architecture] = {
                'adHocSignatureVerified': True,
                'codeSigningIdentifierVerified': True,
                **read_embedded_entitlements(thin, architecture),
            }
    return validate_signing_evidence({
        'version': 1, 'kind': 'ad-hoc-simulator-only', 'architectures': entries,
        'physicalDeviceVerified': False, 'productionSigningVerified': False,
    }, architectures)
