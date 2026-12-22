"""Synthetic Android tool outputs exercise the channel gate without signing keys."""
import os
from pathlib import Path
import runpy
import tempfile
import unittest
from unittest.mock import patch

gate = runpy.run_path(str(Path(__file__).with_name('stable-release.py')))


class WorkspaceRelease(unittest.TestCase):
    def check(self, original, package, signer, installed=37, code=38, debug=False):
        with tempfile.TemporaryDirectory() as folder:
            apk = Path(folder) / 'fixture.apk'
            apk.write_bytes(b'synthetic')
            out = Path(folder) / 'out'
            info = (f"package: name='{package}' versionCode='{code}' versionName='1.0.{code}'\n"
                    "android.permission.REQUEST_INSTALL_PACKAGES\n")
            if debug:
                info += 'application-debuggable'
            responses = [f'Signer #1 certificate SHA-256 digest: {signer}', '', info]
            with patch.dict(os.environ, ANDROID_HOME=folder), patch('subprocess.check_output', side_effect=responses):
                gate['prepare'](apk, out, original, installed)
            return sorted(p.name for p in out.iterdir())

    def test_channels_and_recovery(self):
        for original in (True, False):
            prefix = 'ORIGINAL_' if original else ''
            package = gate[prefix+'PACKAGE']
            signer = gate[prefix+'SIGNER']
            self.assertIn('SHA256SUMS' if original else 'Business-OS-Android.json',
                          self.check(original, package, signer))
            self.check(original, package, signer, 38, 39)
            other = '' if original else 'ORIGINAL_'
            for bad_package, bad_signer in [(gate[other+'PACKAGE'], signer), (package, gate[other+'SIGNER'])]:
                with self.assertRaises(ValueError):
                    self.check(original, bad_package, bad_signer)
            for opts in [dict(installed=38), dict(code=37), dict(debug=True)]:
                with self.assertRaises(ValueError):
                    self.check(original, package, signer, **opts)


if __name__ == '__main__':
    unittest.main()
