"""Synthetic Android tool outputs exercise the channel gate without signing keys."""
import os
from pathlib import Path
import runpy
import tempfile
import unittest
import zipfile
from unittest.mock import patch

gate = runpy.run_path(str(Path(__file__).with_name('stable-release.py')))


class WorkspaceRelease(unittest.TestCase):
    def check(self, original, package, signer, installed=37, code=38, debug=False, mode="workspace", recovery=False, missing=False):
        with tempfile.TemporaryDirectory() as folder:
            apk = Path(folder) / 'fixture.apk'
            with zipfile.ZipFile(apk, 'w') as archive:
                if mode is not None:
                    archive.writestr('assets/business-os-build.txt', f'{package}|{code}|{mode}')
                for name in ['studio.js', 'studio.css', 'workspace.js', 'workspace.css']:
                    if not missing or name != 'workspace.js':
                        archive.writestr('assets/studio/' + name, b'synthetic')
            out = Path(folder) / 'out'
            info = (f"package: name='{package}' versionCode='{code}' versionName='1.0.{code}'\n"
                    "android.permission.REQUEST_INSTALL_PACKAGES\n")
            if debug:
                info += 'application-debuggable'
            responses = [f'Signer #1 certificate SHA-256 digest: {signer}', '', info]
            with patch.dict(os.environ, ANDROID_HOME=folder), patch('subprocess.check_output', side_effect=responses):
                gate['prepare'](apk, out, original, installed, recovery)
            return sorted(p.name for p in out.iterdir())

    def test_hosted_cannot_package_a_migration(self):
        for original in (True, False):
            prefix = 'ORIGINAL_' if original else ''
            channel = (original, gate[prefix+'PACKAGE'], gate[prefix+'SIGNER'])
            self.check(*channel, installed=None, code=37, mode=None)
            self.check(*channel, installed=None, mode='hosted')
            for mode in [None, 'workspace', 'validation', 'recovery:38']:
                with self.assertRaises(ValueError):
                    self.check(*channel, installed=None, code=39, mode=mode)
            with self.assertRaises(ValueError):
                self.check(*channel, installed=None, mode='hosted', recovery=True)

    def test_channels_and_recovery(self):
        for original in (True, False):
            prefix = 'ORIGINAL_' if original else ''
            package = gate[prefix+'PACKAGE']
            signer = gate[prefix+'SIGNER']
            self.assertIn('SHA256SUMS' if original else 'Business-OS-Android.json',
                          self.check(original, package, signer))
            self.check(original, package, signer, 38, 39)
            self.check(original, package, signer, 38, 39, mode='recovery:38', recovery=True)
            for opts in [dict(mode='hosted'), dict(mode='validation'), dict(missing=True),
                         dict(installed=38, code=39, mode='recovery:37', recovery=True),
                         dict(installed=38, code=39, recovery=True), dict(mode='recovery:37')]:
                with self.assertRaises(ValueError):
                    self.check(original, package, signer, **opts)
            other = '' if original else 'ORIGINAL_'
            for bad_package, bad_signer in [(gate[other+'PACKAGE'], signer), (package, gate[other+'SIGNER'])]:
                with self.assertRaises(ValueError):
                    self.check(original, bad_package, bad_signer)
            for opts in [dict(installed=38), dict(code=37), dict(debug=True)]:
                with self.assertRaises(ValueError):
                    self.check(original, package, signer, **opts)


if __name__ == '__main__':
    unittest.main()
