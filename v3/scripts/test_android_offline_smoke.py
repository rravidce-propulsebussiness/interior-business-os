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


if __name__ == '__main__':
    unittest.main()
