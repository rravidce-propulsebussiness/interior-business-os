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


ORIGINAL_PACKAGE = 'com.propulse.businessos'
ORIGINAL_SIGNER = '9aa8ab6fdc7356423e18dab3e74e5cdef2bb83d9033a18536797810173745f9d'


def prepare(apk, out, original=False, installed=None):
    package, signer = (ORIGINAL_PACKAGE, ORIGINAL_SIGNER) if original else (PACKAGE, SIGNER)
    sdk = Path(os.environ['ANDROID_HOME']) / 'build-tools' / '35.0.0'

    def run(tool, *args):
        return subprocess.check_output([sdk / tool, *args, apk], text=True)

    certs = run('apksigner', 'verify', '--print-certs')
    signers = re.findall(r'^Signer #\d+ certificate SHA-256 digest: (\w+)$', certs, re.M)
    if signers != [signer]:
        raise ValueError('Incorrect channel signing identity')
    run('zipalign', '-c', '-P', '16', '4')
    info = run('aapt', 'dump', 'badging')
    match = re.search(r"^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'", info, re.M)
    if not match or match[1] != package or 'application-debuggable' in info:
        raise ValueError('Expected the selected release package')
    code = int(match[2])
    if installed is not None and (code <= installed or code <= 37):
        raise ValueError('A workspace upgrade must be newer than 37 and the installed application')
    if code < 31 or match[3] != f'1.0.{code}' or 'android.permission.REQUEST_INSTALL_PACKAGES' not in info:
        raise ValueError('Invalid release version or missing installer permission')
    if not 0 < apk.stat().st_size <= 120 * 1024 * 1024:
        raise ValueError('APK outside updater size limits')
    meta = dict(packageName=package, versionCode=code, versionName=match[3], certificateSha256=signer,
                sha256=hashlib.sha256(apk.read_bytes()).hexdigest(), bytes=apk.stat().st_size)
    out.mkdir(parents=True, exist_ok=False)
    if original:
        name = f'Business-OS-Native-1.0.{code}-Update.apk'
        shutil.copyfile(apk, out / name)
        (out / 'SHA256SUMS').write_text(meta['sha256'] + '  ' + name + '\n')
        print(f'Prepared business-os-native-{code} in {out}')
        return
    shutil.copyfile(apk, out / f'Business-OS-Stable-1.0.{code}.apk')
    (out / 'Business-OS-Android.json').write_text(json.dumps(meta, indent=2) + '\n')
    print(f'Prepared business-os-android-{code} in {out}')


if __name__ == '__main__':
    if len(sys.argv) == 5 and sys.argv[3] in ('original', 'stable'):
        prepare(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3] == 'original', int(sys.argv[4]))
        sys.exit(0)
    if len(sys.argv) != 3:
        sys.exit('Usage: python3 checks/stable-release.py SIGNED_APK NEW_OUTPUT_DIRECTORY [original|stable INSTALLED_CODE]')
    prepare(Path(sys.argv[1]), Path(sys.argv[2]))
