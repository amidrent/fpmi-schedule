#!/usr/bin/env python3
"""Fail-closed offline asset, Android identity and protected signing gates."""

import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from urllib.request import Request, urlopen
from zipfile import BadZipFile, ZipFile

WEB = Path(__file__).resolve().parents[1] / 'web'
PACKAGE = 'io.github.amidrent.fpmi'
CERTIFICATE = '07:19:2C:47:A6:3F:7D:02:AB:C4:39:62:D3:37:B2:3D:2B:0B:7A:49:93:BD:A6:42:05:85:3A:AE:E5:D7:19:E7'
MAX_BYTES = 10 * 1024 * 1024
RELEASES = 'https://api.github.com/repos/amidrent/fpmi-schedule/releases'
SECRET_NAMES = ('ANDROID_KEYSTORE_BASE64', 'ANDROID_KEYSTORE_PASSWORD', 'ANDROID_KEY_ALIAS', 'ANDROID_KEY_PASSWORD')
COMPONENT = r'(?:0|[1-9][0-9]{0,2})'
VERSION = rf'{COMPONENT}\.{COMPONENT}\.{COMPONENT}'


def require(condition, message):
    if not condition:
        raise ValueError(message)


def version_code(version):
    require(isinstance(version, str) and re.fullmatch(VERSION, version), 'Expected canonical X.Y.Z (0..999)')
    major, minor, patch = map(int, version.split('.'))
    code = major * 1_000_000 + minor * 1_000 + patch
    require(code >= 1, 'versionCode must be positive')
    return code


def candidate_version():
    version = json.loads((WEB / 'package.json').read_bytes())['version']
    lock = json.loads((WEB / 'package-lock.json').read_bytes())
    require(lock['version'] == lock['packages']['']['version'] == version, 'Package and lock versions differ')
    version_code(version)
    return version


def require_secrets(flags):
    # Only presence flags reach this process, never the key or passwords.
    for name in SECRET_NAMES:
        require(flags.get('HAS_' + name) == 'true', f'Missing signing credential: {name}')


def published_codes():
    page = 1
    codes = []
    seen = set()
    more = False
    while True:
        request = Request(f'{RELEASES}?per_page=100&page={page}', headers={
            'Accept': 'application/vnd.github+json', 'User-Agent': 'fpmi-android-release-check',
        })
        if token := os.environ.get('GITHUB_TOKEN'):
            request.add_unredirected_header('Authorization', f'Bearer {token}')
        with urlopen(request, timeout=20) as response:
            require(response.status == 200 and response.url == request.full_url, 'Release history unavailable')
            releases = json.load(response)
            require(not more or releases, 'Incomplete release history')
            more = 'rel="next"' in response.headers.get('Link', '')
        require(isinstance(releases, list) and len(releases) <= 100, 'Invalid release history')
        for release in releases:
            require(isinstance(release, dict) and isinstance(release.get('draft'), bool), 'Invalid release record')
            if release['draft']:
                continue
            # GitHub prereleases count even when tagged with an -rc.N suffix.
            tag = release.get('tag_name')
            match = isinstance(tag, str) and re.fullmatch(rf'v?({VERSION})(?:-[0-9A-Za-z.-]+)?', tag)
            require(match, 'Unrecognized published version tag')
            require(tag not in seen, 'Repeated release page or tag')
            seen.add(tag)
            codes.append(version_code(match[1]))
        if len(releases) < 100 and not more:
            break
        require(releases, 'Incomplete release history')
        page += 1
    require(codes, 'No published release history')
    return codes


def check_history(version):
    code = version_code(version)
    floor = max(4, max(published_codes()))
    require(code > floor, f'versionCode {code} must exceed published floor {floor}')
    return floor


def check_certificate(report):
    signers = re.findall(r'^Signer #(\d+) certificate SHA-256 digest: (.*)$', report, re.M)
    require(len(signers) == 1 and signers[0][0] == '1', 'Expected a single APK signer')
    digest = signers[0][1].strip().upper()
    require(digest in (CERTIFICATE, CERTIFICATE.replace(':', '')), 'Wrong release certificate')


def check_badging(report, version):
    def fields(prefix):
        lines = [line for line in report.splitlines() if line.startswith(prefix + ': ')]
        require(len(lines) == 1, f'Expected one {prefix} declaration')
        return dict(re.findall(r" (\w+)='([^']*)'", lines[0]))

    package = fields('package')
    require(package.get('name') == PACKAGE, 'Wrong package name')
    require(package.get('versionCode') == str(version_code(version)), 'Wrong APK versionCode')
    require(package.get('versionName') == version, 'Wrong APK versionName')
    require(fields('launchable-activity').get('name') == PACKAGE + '.MainActivity', 'Wrong launcher')
    for pattern, label, value in [
        (r"(?:^|\s)(?:minSdkVersion|sdkVersion):'([0-9]+)'(?=\s|$)", 'minSdkVersion', '24'),
        (r"(?:^|\s)targetSdkVersion:'([0-9]+)'(?=\s|$)", 'targetSdkVersion', '36'),
    ]:
        found = re.findall(pattern, report, re.M)
        if found != [value]:
            lines = [line for line in report.splitlines() if 'sdk' in line.lower()]
            raise ValueError(f'Wrong {label}: got {found!r}, lines={lines!r}')


def check_assets(files):
    """Check both cap sync output and the actual ZIP, not just Vite's dist."""
    config = json.loads(files['capacitor.config.json'])
    require(config['appId'] == PACKAGE and config['webDir'] == 'dist', 'Wrong Capacitor app')
    require(config['server'] == {'hostname': 'localhost', 'androidScheme': 'https'}, 'Remote or unsafe server')
    android = config['android']
    require(android['minWebViewVersion'] == 111, 'Unexpected WebView minimum')
    for option in ('resolveServiceWorkerRequests', 'webContentsDebuggingEnabled', 'allowMixedContent'):
        require(android[option] is False, f'Unsafe WebView option: {option}')
    for plugin in ('CapacitorHttp', 'CapacitorCookies'):
        require(config['plugins'][plugin]['disabled'] is True, f'Unexpected plugin: {plugin}')
    public = {name[7:]: contents for name, contents in files.items() if name.startswith('public/')}
    version = candidate_version()
    meta = json.loads(public.get('bundle-meta.json', b'null'))
    require(meta == {'bundleVersion': version_code(version) * 1000, 'minNativeVersion': version}
            and type(meta['bundleVersion']) is int, 'Missing or incorrect embedded bundle metadata')
    sources = ['icon-192.png', 'icon-512.png', 'mark.svg', 'fonts/onest.css', 'fonts/OFL.txt']
    sources += [f'data/{name}.json' for name in ('version', 'schedule', 'diff')]
    sources += [f'fonts/onest-{subset}.woff2' for subset in ('cyrillic', 'cyrillic-ext', 'latin', 'latin-ext')]
    for name in sources:
        require(public.get(name) and public[name] == (WEB / 'public' / name).read_bytes(), f'Missing or stale {name}')
    require(sum(name.endswith('.woff2') for name in public) == 4, 'Unexpected font set')
    require(any(re.fullmatch(r'assets/CampusMap-[\w-]+\.js', name) and body for name, body in public.items()),
            'Missing lazy CampusMap chunk')
    links = json.loads(public['native-links.json'])
    session = json.loads((WEB / 'src/data/session.json').read_bytes())
    defaults = (WEB.parent / 'config/endpoints.json').read_text(encoding='utf-8')
    release_root = json.loads(os.environ.get('FPMI_ENDPOINTS_JSON', defaults))['releasesUrl']
    release_root = re.sub(r':443(?=/|$)', '', release_root).rstrip('/') + '/'
    required = {*session['sources'].values(), 'https://www.openstreetmap.org/copyright', release_root}
    require(isinstance(links, list) and len(links) == len(required) and required == set(links),
            'Unexpected external link policy')
    html = public['index.html'].decode('utf-8')
    require('Content-Security-Policy' in html and 'src="/assets/index-' in html, 'Invalid native entry')
    for asset in re.findall(r'(?:src|href)="([^"]+)"', html):
        require(asset.startswith('/') and public.get(asset[1:]), 'Missing or remote entry asset')
    for name, body in public.items():
        require(Path(name).name not in {'sw.js', 'registerSW.js', 'manifest.webmanifest'}, 'PWA file in APK')
        if name.endswith(('.js', '.html')):
            require(not any(marker in body for marker in (b'telegram.org/', b'window.Telegram', b'serviceWorker',
                                                        b'registerSW.js', b'manifest.webmanifest')), 'Web-only runtime in APK')


def check_sync(folder):
    files = {path.relative_to(folder).as_posix(): path.read_bytes() for path in folder.rglob('*') if path.is_file()}
    check_assets(files)
    dist = WEB / 'dist'
    for path in dist.rglob('*'):
        if path.is_file():
            name = path.relative_to(dist).as_posix()
            require(files.get('public/' + name) == path.read_bytes(), f'cap sync missed {name}')


def tool(*args):
    return subprocess.run(args, check=True, stdout=subprocess.PIPE, text=True).stdout


def check_apk(path, version, signed):
    size = path.stat().st_size
    require(0 < size < MAX_BYTES, f'APK must be nonempty and below 10 MiB, got {size} bytes')
    tool('zipalign', '-c', '-P', '16', '4', str(path))
    check_badging(tool('aapt2', 'dump', 'badging', str(path)), version)
    if signed:
        check_certificate(tool('apksigner', 'verify', '--verbose', '--print-certs', str(path)))
    with ZipFile(path) as apk:
        names = apk.namelist()
        require(len(set(names)) == len(names), 'Duplicate APK entry')
        check_assets({name[7:]: apk.read(name) for name in names if name.startswith('assets/')})
    return size


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='mode', required=True)
    commands.add_parser('history', help='check all public release pages without signing')
    for mode in ('assets', 'unsigned', 'preflight', 'signed'):
        commands.add_parser(mode).add_argument('path', type=Path)
    args = parser.parse_args()
    version = candidate_version()
    print(f'Candidate: {PACKAGE} {version} (versionCode {version_code(version)})')
    if args.mode == 'assets':
        check_sync(args.path)
        print('Synced APK assets: OK (local entry, publication, Onest, icons, session, lazy map, no SW/Telegram)')
    elif args.mode != 'history':
        if args.mode == 'preflight':
            require_secrets(os.environ)
        size = check_apk(args.path, version, args.mode == 'signed')
        print(f'{args.mode}: APK identity, assets, alignment and size OK ({size} bytes)')
    if args.mode in ('preflight', 'history'):
        print(f'Published versionCode floor (including prereleases): {check_history(version)}')


if __name__ == '__main__':
    try:
        main()
    except (ValueError, KeyError, OSError, BadZipFile, subprocess.CalledProcessError) as error:
        sys.exit(f'APK verification failed: {error}')
