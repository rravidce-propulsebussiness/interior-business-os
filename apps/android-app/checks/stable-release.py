"""Prepare the public release files from a signed hybrid APK. Requires Android build tools."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import zipfile

PACKAGE = 'com.propulse.businessos.stable'
SIGNER = '78893c1ebaef7438800b9b685bdb7227ab079bab4c93561190afaf282fb88378'


ORIGINAL_PACKAGE = 'com.propulse.businessos'
ORIGINAL_SIGNER = '9aa8ab6fdc7356423e18dab3e74e5cdef2bb83d9033a18536797810173745f9d'


def verify_workspace(apk, package, code, installed, recovery=False):
    if package not in (PACKAGE, ORIGINAL_PACKAGE) or not 0 < installed < code <= 2_100_000_000 or code <= 37:
        raise ValueError('Invalid workspace upgrade')
    if recovery and installed < 38:
        raise ValueError('Recovery requires an installed workspace')
    mode = f'recovery:{installed}' if recovery else 'workspace'
    with zipfile.ZipFile(apk) as archive:
        files = archive.namelist()
        for name in ['business-os-build.txt', 'studio/studio.js', 'studio/studio.css',
                     'studio/workspace.js', 'studio/workspace.css']:
            path = 'assets/' + name
            if files.count(path) != 1 or archive.getinfo(path).file_size <= 0:
                raise ValueError('Incomplete or ambiguous runtime assets')
        if archive.read('assets/business-os-build.txt') != f'{package}|{code}|{mode}'.encode():
            raise ValueError('APK runtime does not match the requested migration')


def verify_hosted(apk, package, code):
    # Legacy releases predate the signed runtime marker. A workspace or
    # recovery artifact must never pass through the hosted-only command.
    with zipfile.ZipFile(apk) as archive:
        path = 'assets/business-os-build.txt'
        count = archive.namelist().count(path)
        if count == 0 and code <= 37:
            return
        expected = f'{package}|{code}|hosted'.encode()
        if count != 1 or archive.getinfo(path).file_size != len(expected) or archive.read(path) != expected:
            raise ValueError('Expected the selected hosted runtime')


def prepare(apk, out, original=False, installed=None, recovery=False):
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
    if installed is not None:
        verify_workspace(apk, package, code, installed, recovery)
    elif recovery:
        raise ValueError('Recovery requires the installed version')
    else:
        verify_hosted(apk, package, code)
    if code > 2_100_000_000 or code < 31 or match[3] != f'1.0.{code}' or 'android.permission.REQUEST_INSTALL_PACKAGES' not in info:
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
    if len(sys.argv) == 6 and sys.argv[3] in ('original', 'stable') and sys.argv[5] == 'recovery':
        prepare(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3] == 'original', int(sys.argv[4]), True)
        sys.exit(0)
    if len(sys.argv) == 5 and sys.argv[3] in ('original', 'stable'):
        prepare(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3] == 'original', int(sys.argv[4]))
        sys.exit(0)
    if len(sys.argv) != 3:
        sys.exit('Usage: python3 checks/stable-release.py SIGNED_APK NEW_OUTPUT_DIRECTORY [original|stable INSTALLED_CODE [recovery]]')
    prepare(Path(sys.argv[1]), Path(sys.argv[2]))
