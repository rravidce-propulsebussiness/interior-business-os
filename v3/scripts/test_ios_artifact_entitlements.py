"""Portable guards for the one-use read-only artifact inspection."""
import hashlib
import io
import json
import os
from pathlib import Path
import plistlib
import stat
import struct
import tempfile
import time
import unittest
from unittest.mock import patch
import zipfile

import inspect_ios_artifact_entitlements as inspect
import ios_simulator_acceptance as preview


class Response(io.BytesIO):
    def __init__(self, data, status=200, headers=None):
        super().__init__(data)
        self.status = status
        self.headers = headers or {}


def thin_image(payload, section=b'__entitlements', section_offset=None):
    start = 32 + 72 + 80
    offset = start if section_offset is None else section_offset
    header = struct.pack('<IiiIIIII', 0xfeedfacf, 0x0100000c, 0, 2, 1, 152, 0, 0)
    segment = struct.pack('<II16sQQQQiiII', 0x19, 152, b'__TEXT',
                          0, start + len(payload), 0, start + len(payload), 5, 5, 1, 0)
    entry = struct.pack('<16s16sQQIIIIIIII', section, b'__TEXT', 0, len(payload),
                        offset, 0, 0, 0, 0, 0, 0, 0)
    return header + segment + entry + payload


def outer_fixture(root):
    source = root / 'source'
    source.mkdir()
    app = source / preview.APP_NAME
    app.mkdir()
    executable = 'PreviewFixture'
    (app / 'Info.plist').write_bytes(plistlib.dumps({
        'CFBundleIdentifier': preview.BUNDLE_ID,
        'CFBundleSupportedPlatforms': ['iPhoneSimulator'],
        'DTPlatformName': 'iphonesimulator', 'CFBundleExecutable': executable,
        'MinimumOSVersion': '16.4',
    }))
    (app / executable).write_bytes(b'SYNTHETIC-NOT-EXECUTABLE')
    (app / executable).chmod(0o755)
    bundle = app / 'main.jsbundle'
    bundle.write_bytes(b'SYNTHETIC' * 200)
    framework = app / 'Frameworks' / 'Fixture.framework'
    (framework / 'Versions' / 'A').mkdir(parents=True)
    (framework / 'Versions' / 'A' / 'Fixture').write_bytes(b'SYNTHETIC')
    (framework / 'Versions' / 'Current').symlink_to('A')
    manifest = preview.app_manifest(app)
    archive = source / preview.ARCHIVE_NAME
    preview.archive_app(app, archive, manifest)
    evidence = {
        'version': 1, 'kind': 'unsigned-release-simulator-preview',
        'sourceCommit': inspect.SOURCE, 'bundleIdentifier': preview.BUNDLE_ID,
        'configuration': 'Release', 'platform': 'iphonesimulator',
        'minimumOSVersion': '16.4', 'architectures': ['arm64'],
        'app': preview.APP_NAME, 'manifestSha256': preview.json_hash(manifest),
        'embeddedBundle': {'bytes': bundle.stat().st_size, 'sha256': preview.digest(bundle)},
        'archive': {'name': preview.ARCHIVE_NAME, 'bytes': archive.stat().st_size,
                    'sha256': preview.digest(archive)},
        'deviceRuntimeVerified': False, 'offlineVerified': False, 'productionRelease': False,
    }
    outer = root / 'outer.zip'
    with zipfile.ZipFile(outer, 'x') as target:
        prefix = 'workspace/repository/.tools/v3-ci/ios-preview/'
        target.writestr(prefix + 'ios-integrity.json', json.dumps(evidence))
        target.writestr(prefix + 'ios-app-manifest.json', json.dumps(manifest))
        target.write(archive, prefix + preview.ARCHIVE_NAME)
        target.writestr('workspace/_temp/build.log', 'PRIVATE: this file is never extracted')
    return outer, manifest


class EntitlementInspectionGuards(unittest.TestCase):
    def test_paths_and_redirect_hosts_are_restricted(self):
        for value in ('../file', '/tmp/file', 'a/../b', 'a//b', 'a\\b', 'a:b', 'a\nb', ''):
            with self.subTest(value=value), self.assertRaises(inspect.InspectionError):
                inspect.safe_name(value)
        for value in (
            'http://storage.blob.core.windows.net/file',
            'https://api.github.com/file',
            'https://storage.blob.core.windows.net.evil.invalid/file',
            'https://user:token@storage.blob.core.windows.net/file',
            'https://storage.blob.core.windows.net:444/file',
            'https://storage.blob.core.windows.net/file#fragment',
        ):
            with self.subTest(value=value), self.assertRaises(inspect.InspectionError):
                inspect.storage_url(value)
        self.assertEqual(inspect.storage_url('https://storage.blob.core.windows.net/file?sig=PRIVATE'),
                         'https://storage.blob.core.windows.net/file?sig=PRIVATE')

    def test_download_never_forwards_authorization_and_rejects_digest_change(self):
        body = b'SYNTHETIC-ARCHIVE'
        digest = hashlib.sha256(body).hexdigest()
        metadata = {
            'id': inspect.ARTIFACT, 'name': inspect.ARTIFACT_NAME,
            'size_in_bytes': len(body), 'digest': 'sha256:' + digest, 'expired': False,
            'archive_download_url': inspect.API + '/zip',
            'workflow_run': {'id': inspect.RUN, 'head_sha': inspect.HEAD,
                             'repository_id': 1401769151, 'head_repository_id': 1401769151},
        }
        location = 'https://storage.blob.core.windows.net/file?sig=PRIVATE'
        for changed in (False, True):
            calls = []
            responses = [
                Response(json.dumps(metadata).encode()),
                Response(b'', 302, {'Location': location}),
                Response(body[:-1] + b'X' if changed else body),
            ]
            def request(url, headers, deadline):
                calls.append((url, dict(headers)))
                return responses.pop(0)
            with tempfile.TemporaryDirectory() as temp, patch.object(inspect, 'response', side_effect=request), patch.object(inspect, 'ARCHIVE_BYTES', len(body)), patch.object(inspect, 'ARCHIVE_HASH', digest):
                destination = Path(temp) / 'archive.zip'
                if changed:
                    with self.assertRaises(inspect.InspectionError):
                        inspect.download_archive(destination, 'PRIVATE-TOKEN', time.monotonic() + 30)
                else:
                    inspect.download_archive(destination, 'PRIVATE-TOKEN', time.monotonic() + 30)
                    self.assertEqual(destination.read_bytes(), body)
            self.assertEqual([call[0] for call in calls], [inspect.API, inspect.API + '/zip', location])
            self.assertEqual([call[1].get('Authorization') for call in calls],
                             ['Bearer PRIVATE-TOKEN', 'Bearer PRIVATE-TOKEN', None])

    def test_reconstruction_verifies_manifest_modes_links_and_ignores_logs(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            outer, manifest = outer_fixture(root)
            target = root / 'restored'
            evidence, actual, app = inspect.reconstruct_preview(outer, target, time.monotonic() + 30)
            self.assertEqual(actual, manifest)
            self.assertEqual(preview.app_manifest(app), manifest)
            self.assertEqual(evidence['sourceCommit'], inspect.SOURCE)
            self.assertFalse(any(path.name == 'build.log' for path in target.rglob('*')))
            self.assertTrue((app / 'Frameworks/Fixture.framework/Versions/Current').is_symlink())
            with zipfile.ZipFile(outer, 'a') as archive:
                archive.writestr('../escape', 'PRIVATE')
            with self.assertRaises(inspect.InspectionError):
                inspect.reconstruct_preview(outer, root / 'rejected', time.monotonic() + 30)
            self.assertFalse((root / 'escape').exists())

    def test_embedded_entitlements_are_bounded_and_reduced_to_booleans(self):
        identifier = 'TESTTEAM00.' + preview.BUNDLE_ID
        private = {
            'application-identifier': identifier,
            'keychain-access-groups': [identifier],
            'private-field': 'PRIVATE /data/keychain',
        }
        with tempfile.TemporaryDirectory() as temp:
            executable = Path(temp) / 'synthetic'
            payload = plistlib.dumps(private)
            executable.write_bytes(thin_image(payload))
            result = inspect.embedded_entitlements(executable)
            self.assertTrue(result['embeddedXmlEntitlementsPresent'])
            self.assertTrue(result['applicationIdentifierMatchesIsolatedBundle'])
            self.assertTrue(result['keychainGroupMatchesApplicationIdentifier'])
            self.assertTrue(all(type(value) is bool for value in result.values()))
            self.assertNotIn('PRIVATE', json.dumps(result))
            self.assertNotIn(identifier, json.dumps(result))
            executable.write_bytes(thin_image(payload, section_offset=99999999))
            with self.assertRaises(inspect.InspectionError):
                inspect.embedded_entitlements(executable)
            executable.write_bytes(thin_image(b'X' * (inspect.MAX_PLIST_BYTES + 1)))
            with self.assertRaises(inspect.InspectionError):
                inspect.embedded_entitlements(executable)

    def test_missing_or_malformed_identity_never_claims_a_bundle_match(self):
        for value in (None, {}, {'application-identifier': 'PRIVATE\n.' + preview.BUNDLE_ID},
                      {'application-identifier': 'other.bundle', 'keychain-access-groups': ['other.bundle']}):
            result = inspect.entitlement_flags(value)
            self.assertFalse(result['applicationIdentifierMatchesIsolatedBundle'])
            self.assertTrue(all(type(flag) is bool for flag in result.values()))
            self.assertNotIn('PRIVATE', json.dumps(result))


if __name__ == '__main__':
    unittest.main()
