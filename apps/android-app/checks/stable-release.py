"""Prepare the public release files from a signed hybrid APK. Requires Android build tools."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys

PACKAGE = 'com.propulse.businessos.stable'
SIGNER = '78893c1ebaef7438800b9b685bdb7227ab079bab4c93561190afaf282fb88378'


def prepare(apk, out):
    sdk = Path(os.environ['ANDROID_HOME']) / 'build-tools' / '35.0.0'

    def run(tool, *args):
        return subprocess.check_output([sdk / tool, *args, apk], text=True)

    certs = run('apksigner', 'verify', '--print-certs')
    signers = re.findall(r'^Signer #\d+ certificate SHA-256 digest: (\w+)$', certs, re.M)
    if signers != [SIGNER]:
        raise ValueError('Incorrect stable signing identity')
    run('zipalign', '-c', '-P', '16', '4')
    info = run('aapt', 'dump', 'badging')
    match = re.search(r"^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'", info, re.M)
    if not match or match[1] != PACKAGE or 'application-debuggable' in info:
        raise ValueError('Expected the stable release package')
    code = int(match[2])
    if code < 31 or match[3] != f'1.0.{code}' or 'android.permission.REQUEST_INSTALL_PACKAGES' not in info:
        raise ValueError('Invalid release version or missing installer permission')
    if not 0 < apk.stat().st_size <= 120 * 1024 * 1024:
        raise ValueError('APK outside updater size limits')
    meta = dict(packageName=PACKAGE, versionCode=code, versionName=match[3], certificateSha256=SIGNER,
                sha256=hashlib.sha256(apk.read_bytes()).hexdigest(), bytes=apk.stat().st_size)
    out.mkdir(parents=True, exist_ok=False)
    shutil.copyfile(apk, out / f'Business-OS-Stable-1.0.{code}.apk')
    (out / 'Business-OS-Android.json').write_text(json.dumps(meta, indent=2) + '\n')
    print(f'Prepared business-os-android-{code} in {out}')


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit('Usage: python3 checks/stable-release.py SIGNED_APK NEW_OUTPUT_DIRECTORY')
    prepare(Path(sys.argv[1]), Path(sys.argv[2]))
