"""One-use, read-only inspection of the exact failed V3 simulator artifact.

No artifact executable is run. No simulator, application container or Keychain
is accessed. Remove this script and its workflow job after collecting evidence.
"""
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import plistlib
import re
import stat
import struct
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile

import ios_simulator_acceptance as preview

REPOSITORY = 'rravidce-propulsebussiness/interior-business-os'
RUN = 52013994951
ARTIFACT = 17939032451
HEAD = '97dadef22363d5e18e257fa21e21a45e8a0f67f3'
SOURCE = '8b21656d4fd2ea6b337e4724f7883ceca514dc20'
ARCHIVE_BYTES = 28276432
ARCHIVE_HASH = '425028a4a7507df16b8253d98a0649e367d0667f7738a94003f4229f4b027013'
ARTIFACT_NAME = 'v3-ios-simulator-compile-' + SOURCE
API = 'https://api.github.com/repos/' + REPOSITORY + '/actions/artifacts/' + str(ARTIFACT)
MAX_INNER_BYTES = 128 * 1024 * 1024
MAX_TOTAL_BYTES = 512 * 1024 * 1024
MAX_MEMBERS = 10000
MAX_PLIST_BYTES = 65536


class InspectionError(RuntimeError):
    pass


def require(value):
    if not value:
        raise InspectionError()


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def storage_url(value):
    require(type(value) is str and len(value) <= 16384)
    parsed = urllib.parse.urlsplit(value)
    require(parsed.scheme == 'https' and not parsed.username and not parsed.password
            and not parsed.fragment and parsed.port in (None, 443))
    host = parsed.hostname or ''
    require(host.endswith('.blob.core.windows.net') or
            host.endswith('.actions.githubusercontent.com'))
    return value


def response(url, headers, deadline):
    remaining = deadline - time.monotonic()
    require(remaining > 0)
    opener = urllib.request.build_opener(NoRedirect())
    request = urllib.request.Request(url, headers=headers)
    try:
        return opener.open(request, timeout=min(20, remaining))
    except urllib.error.HTTPError as error:
        if error.code in (301, 302, 303, 307, 308):
            return error
        error.close()
        raise InspectionError() from None


def copy_bounded(stream, limit, deadline, target=None):
    total = 0
    digest = hashlib.sha256()
    data = bytearray() if target is None else None
    while True:
        require(time.monotonic() < deadline)
        block = stream.read(min(65536, limit + 1 - total))
        if not block:
            break
        total += len(block)
        require(total <= limit)
        digest.update(block)
        if target is None:
            data.extend(block)
        else:
            target.write(block)
    return total, digest.hexdigest(), bytes(data) if data is not None else None


def download_archive(destination, token, deadline):
    require(type(token) is str and bool(token))
    headers = {
        'Authorization': 'Bearer ' + token,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'Business-OS-V3-read-only-artifact-inspection',
    }
    with response(API, headers, deadline) as result:
        require(result.status == 200)
        _, _, body = copy_bounded(result, 65536, deadline)
    metadata = preview.strict_json(body.decode('utf-8', 'strict'))
    run = metadata.get('workflow_run', {}) if type(metadata) is dict else {}
    require(metadata.get('id') == ARTIFACT and metadata.get('name') == ARTIFACT_NAME
            and metadata.get('size_in_bytes') == ARCHIVE_BYTES
            and metadata.get('digest') == 'sha256:' + ARCHIVE_HASH
            and metadata.get('expired') is False
            and metadata.get('archive_download_url') == API + '/zip'
            and run.get('id') == RUN and run.get('head_sha') == HEAD
            and run.get('repository_id') == 1401769151
            and run.get('head_repository_id') == 1401769151)
    url = API + '/zip'
    # Authorization is used only for the fixed api.github.com endpoint.
    # Every redirected request has a fresh, explicitly token-free header set.
    for hop in range(4):
        request_headers = headers if hop == 0 else {
            'User-Agent': 'Business-OS-V3-read-only-artifact-inspection',
        }
        with response(url, request_headers, deadline) as result:
            if result.status in (301, 302, 303, 307, 308):
                url = storage_url(result.headers.get('Location'))
                continue
            require(result.status == 200)
            with destination.open('xb') as target:
                size, digest, _ = copy_bounded(result, ARCHIVE_BYTES, deadline, target)
            require(size == ARCHIVE_BYTES and digest == ARCHIVE_HASH)
            return
    raise InspectionError()


def safe_name(value):
    require(type(value) is str and 0 < len(value) <= 1024
            and '\\' not in value and ':' not in value
            and not any(ord(c) < 32 for c in value))
    path = PurePosixPath(value)
    require(not path.is_absolute() and '..' not in path.parts
            and path.as_posix() == value.rstrip('/') and path.parts)
    return path


def zip_entries(archive, maximum):
    infos = archive.infolist()
    require(len(infos) <= maximum)
    entries = {}
    for info in infos:
        name = safe_name(info.filename).as_posix()
        require(name not in entries and not info.flag_bits & 1
                and info.file_size >= 0 and info.compress_size >= 0)
        entries[name] = info
    return entries


def member_bytes(archive, info, maximum, deadline):
    require(info.file_size <= maximum)
    with archive.open(info) as source:
        size, _, data = copy_bounded(source, maximum, deadline)
    require(size == info.file_size)
    return data


def reconstruct_preview(outer_path, destination, deadline):
    destination.mkdir()
    wanted = ('ios-integrity.json', 'ios-app-manifest.json', preview.ARCHIVE_NAME)
    with zipfile.ZipFile(outer_path) as outer:
        entries = zip_entries(outer, 1000)
        for name in wanted:
            matches = [entry for path, entry in entries.items()
                       if PurePosixPath(path).name == name]
            require(len(matches) == 1)
            info = matches[0]
            mode = info.external_attr >> 16
            require(not info.is_dir() and stat.S_IFMT(mode) in (0, stat.S_IFREG))
            limit = MAX_INNER_BYTES if name == preview.ARCHIVE_NAME else 8 * 1024 * 1024
            require(info.file_size <= limit)
            with outer.open(info) as source, (destination / name).open('xb') as target:
                size, _, _ = copy_bounded(source, limit, deadline, target)
            require(size == info.file_size)
    evidence = preview.read_json(destination / 'ios-integrity.json', 65536)
    manifest = preview.read_json(destination / 'ios-app-manifest.json', 8 * 1024 * 1024)
    require(type(evidence) is dict and evidence.get('sourceCommit') == SOURCE
            and evidence.get('bundleIdentifier') == preview.BUNDLE_ID
            and evidence.get('app') == preview.APP_NAME
            and evidence.get('manifestSha256') == preview.json_hash(manifest)
            and type(manifest) is dict and len(manifest) <= MAX_MEMBERS)
    archive_path = destination / preview.ARCHIVE_NAME
    require(evidence.get('archive') == {
        'name': preview.ARCHIVE_NAME, 'bytes': archive_path.stat().st_size,
        'sha256': preview.digest(archive_path),
    })
    total = 0
    for name, entry in manifest.items():
        safe_name(name)
        require(type(entry) is dict and type(entry.get('mode')) is int
                and 0 <= entry['mode'] <= 0o777)
        kind = entry.get('kind')
        fields = {
            'file': {'kind', 'mode', 'bytes', 'sha256'},
            'directory': {'kind', 'mode'},
            'link': {'kind', 'mode', 'target'},
        }.get(kind)
        require(fields is not None and set(entry) == fields)
        for parent in PurePosixPath(name).parents:
            if parent.as_posix() != '.':
                require(manifest.get(parent.as_posix(), {}).get('kind') == 'directory')
        if kind == 'file':
            require(type(entry['bytes']) is int and 0 <= entry['bytes'] <= MAX_INNER_BYTES
                    and type(entry['sha256']) is str
                    and re.fullmatch(r'[0-9a-f]{64}', entry['sha256']))
            total += entry['bytes']
            require(total <= MAX_TOTAL_BYTES)
        elif kind == 'link':
            target = entry['target']
            require(type(target) is str and 0 < len(target) <= 1024
                    and not PurePosixPath(target).is_absolute() and '\\' not in target
                    and not any(ord(c) < 32 for c in target))
    app = destination / preview.APP_NAME
    app.mkdir()
    with zipfile.ZipFile(archive_path) as archive:
        entries = zip_entries(archive, MAX_MEMBERS)
        require(set(entries) == {preview.APP_NAME + '/' + name for name in manifest})
        for name, entry in manifest.items():
            info = entries[preview.APP_NAME + '/' + name]
            mode = info.external_attr >> 16
            expected = {'file': stat.S_IFREG, 'directory': stat.S_IFDIR,
                        'link': stat.S_IFLNK}[entry['kind']]
            require(stat.S_IFMT(mode) == expected and stat.S_IMODE(mode) == entry['mode'])
            require(info.is_dir() == (entry['kind'] == 'directory'))
            if entry['kind'] == 'directory':
                require(info.file_size == 0)
            elif entry['kind'] == 'file':
                require(info.file_size == entry['bytes'])
            else:
                require(member_bytes(archive, info, 4096, deadline) == entry['target'].encode())
        # Create links last, so no archive write can traverse an archive link.
        for name in sorted(manifest, key=lambda n: len(PurePosixPath(n).parts)):
            if manifest[name]['kind'] == 'directory':
                (app / name).mkdir()
        for name, entry in manifest.items():
            path = app / name
            if entry['kind'] == 'file':
                with archive.open(entries[preview.APP_NAME + '/' + name]) as source, path.open('xb') as target:
                    size, digest, _ = copy_bounded(source, entry['bytes'], deadline, target)
                require(size == entry['bytes'] and digest == entry['sha256'])
                path.chmod(entry['mode'])
        for name, entry in manifest.items():
            if entry['kind'] == 'link':
                path = app / name
                path.symlink_to(entry['target'])
                if os.chmod in os.supports_follow_symlinks:
                    os.chmod(path, entry['mode'], follow_symlinks=False)
                else:
                    require(stat.S_IMODE(path.lstat().st_mode) == entry['mode'])
        # Existing verifier resolves every link and rejects paths outside the app.
        for name in sorted(manifest, key=lambda n: -len(PurePosixPath(n).parts)):
            if manifest[name]['kind'] == 'directory':
                (app / name).chmod(manifest[name]['mode'])
    verified, app = preview.verify_existing_preview(destination, SOURCE)
    return verified, manifest, app


def entitlement_flags(value):
    require(value is None or type(value) is dict)
    value = value or {}
    identifier = value.get('application-identifier')
    if identifier is None:
        identifier = value.get('com.apple.application-identifier')
    valid_identifier = (type(identifier) is str and
                        re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9.-]{0,254}', identifier) is not None)
    groups = value.get('keychain-access-groups')
    valid_groups = (type(groups) is list and len(groups) <= 64 and
                    all(type(item) is str and len(item) <= 255 for item in groups))
    return {
        'applicationIdentifierPresent': valid_identifier,
        'applicationIdentifierMatchesIsolatedBundle': valid_identifier and (
            identifier == preview.BUNDLE_ID or identifier.endswith('.' + preview.BUNDLE_ID)),
        'keychainAccessGroupsPresent': bool(valid_groups and groups),
        'keychainGroupMatchesApplicationIdentifier': bool(
            valid_groups and valid_identifier and identifier in groups),
        'applicationGroupsPresent': type(value.get('com.apple.security.application-groups')) is list
            and bool(value['com.apple.security.application-groups']),
    }


def plist_value(data):
    require(type(data) is bytes and len(data) <= MAX_PLIST_BYTES)
    value = plistlib.loads(data.rstrip(b'\0'))
    require(type(value) is dict)
    return value


def embedded_entitlements(executable):
    size = executable.stat().st_size
    require(size <= MAX_INNER_BYTES)
    with executable.open('rb') as stream:
        header = stream.read(32)
        require(len(header) == 32 and header[:4] == b'\xcf\xfa\xed\xfe')
        _, cpu, _, filetype, count, command_bytes, _, _ = struct.unpack('<IiiIIIII', header)
        require(cpu in (0x01000007, 0x0100000c) and filetype == 2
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
                    require(0 < length_in_file <= MAX_PLIST_BYTES
                            and start_in_file + length_in_file <= size)
                    if name == b'__ents_der':
                        der_present = True
                    else:
                        require(xml is None)
                        stream.seek(start_in_file)
                        xml = plist_value(stream.read(length_in_file))
            elif command == 0x1d:
                require(length == 16 and not signature_present)
                start_in_file, length_in_file = struct.unpack_from('<II', commands, offset + 8)
                require(length_in_file > 0 and start_in_file + length_in_file <= size)
                signature_present = True
            offset += length
        require(offset == len(commands))
    return {
        'codeSignatureLoadCommandPresent': signature_present,
        'embeddedXmlEntitlementsPresent': xml is not None,
        'embeddedDerEntitlementsPresent': der_present,
        **entitlement_flags(xml),
    }


def inspect(archive, working, deadline):
    evidence, manifest, app = reconstruct_preview(archive, working, deadline)
    commands = preview.Commands()
    info = preview.app_info(app)
    executable = app / info['CFBundleExecutable']
    architectures = preview.executable_metadata(commands, executable)
    require(architectures == evidence['architectures'])
    embedded = {}
    for architecture in architectures:
        thin = executable
        if len(architectures) > 1:
            thin = working.parent / ('thin-' + architecture)
            commands.run(['xcrun', 'lipo', str(executable), '-thin', architecture,
                          '-output', str(thin)], timeout=30, max_bytes=65536)
        embedded[architecture] = embedded_entitlements(thin)
    signed = commands.run(
        ['/usr/bin/codesign', '--display', '--entitlements', '-', '--xml', str(app)],
        timeout=30, max_bytes=256 * 1024, check=False,
    )
    unsigned = signed.code != 0 and any(
        line.strip().endswith('code object is not signed at all')
        for line in signed.stderr.splitlines()
    )
    require(signed.code == 0 or unsigned)
    signed_data = signed.stdout.strip()
    signed_value = plist_value(signed_data.encode()) if signed.code == 0 and signed_data else None
    require(preview.app_manifest(app) == manifest and commands.settled)
    return {
        'artifactDigestVerified': True, 'sourceIdentityVerified': True,
        'manifestVerified': True, 'isolatedSimulatorIdentityVerified': True,
        'appUnchangedByInspection': True, 'commandGroupSettled': True,
        'codeSignatureMetadataAvailable': signed.code == 0,
        'codeSignatureEntitlementsPresent': signed_value is not None,
        'codeSignatureEntitlements': entitlement_flags(signed_value),
        'embeddedEntitlements': embedded,
    }


def main():
    report = {
        'version': 1, 'artifactId': ARTIFACT, 'runId': RUN, 'sourceCommit': SOURCE,
        'headCommit': HEAD, 'inspectionPassed': False,
        'runtimeVerified': False, 'secureStoreOSStatusObserved': False,
        'physicalDeviceVerified': False, 'productionReleaseAccepted': False,
        'rawEntitlementsExported': False, 'applicationDataAccessed': False,
    }
    phase = 'download'
    try:
        token = os.environ.pop('GITHUB_TOKEN', '')
        deadline = time.monotonic() + 180
        with tempfile.TemporaryDirectory(prefix='v3-ios-entitlement-inspection-') as temp:
            root = Path(temp)
            archive = root / 'artifact.zip'
            download_archive(archive, token, deadline)
            token = None
            phase = 'inspect-verified-preview'
            report.update(inspect(archive, root / 'preview', deadline))
        report['inspectionPassed'] = True
    except Exception:
        report['failedPhase'] = phase
    text = json.dumps(report, sort_keys=True, separators=(',', ':'), allow_nan=False)
    require(len(text.encode()) <= 4096)
    print('IOS_ARTIFACT_ENTITLEMENTS ' + text, flush=True)
    return 0 if report['inspectionPassed'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
