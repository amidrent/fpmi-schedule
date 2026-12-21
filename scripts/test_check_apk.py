import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import call, patch
from zipfile import ZipFile

import check_apk as gate


BADGING = """package: name='io.github.amidrent.fpmi' versionCode='1000' versionName='0.1.0' platformBuildVersionName='16'
sdkVersion:'24'
targetSdkVersion:'36'
launchable-activity: name='io.github.amidrent.fpmi.MainActivity' label='Расписание ФПМИ' icon=''
"""
DIGEST = '07192c47a63f7d02abc43962d337b23d2b0b7a4993bda64205853aaee5d719e7'
REPORT = f'Verifies\nSigner #1 certificate SHA-256 digest: {DIGEST}\n'


class VersionTests(unittest.TestCase):
    def test_numeric_version_code(self):
        for version, code in [('0.0.1', 1), ('0.0.4', 4), ('0.1.0', 1000), ('1.0.0', 1_000_000),
                              ('1.10.2', 1_010_002), ('999.999.999', 999_999_999)]:
            with self.subTest(version=version):
                self.assertEqual(gate.version_code(version), code)

    def test_rejects_overflow_padding_and_non_releases(self):
        for version in ['0.0.0', '0.0.1000', '0.1000.0', '1000.0.1', '01.0.0', '0.00.1', '0.0.04',
                        '1.2', '1.2.3.4', 'v1.0.0', '-1.0.0', '1.2.3\n', '1.2.3-rc.1', '１.２.３', None, 1]:
            with self.subTest(version=version), self.assertRaises(ValueError):
                gate.version_code(version)

    def test_candidate_and_lock_agree(self):
        self.assertEqual(gate.candidate_version(), json.loads((gate.WEB / 'package.json').read_bytes())['version'])
        for top, root in [('0.0.4', '0.1.0'), ('0.1.0', '0.0.4')]:
            lock = {'version': top, 'packages': {'': {'version': root}}}
            with patch.object(Path, 'read_bytes', side_effect=[b'{"version":"0.1.0"}', json.dumps(lock)]):
                with self.assertRaisesRegex(ValueError, 'lock'):
                    gate.candidate_version()

    def test_all_four_signing_flags_are_mandatory(self):
        flags = {'HAS_' + name: 'true' for name in (
            'ANDROID_KEYSTORE_BASE64', 'ANDROID_KEYSTORE_PASSWORD', 'ANDROID_KEY_ALIAS', 'ANDROID_KEY_PASSWORD')}
        gate.require_secrets(flags)
        for key in flags:
            for value in ['false', '1', '', None]:
                invalid = dict(flags)
                if value is None:
                    del invalid[key]
                else:
                    invalid[key] = value
                with self.subTest(flag=key, value=value), self.assertRaisesRegex(ValueError, 'Missing signing'):
                    gate.require_secrets(invalid)


def release(tag, draft=False, prerelease=False):
    return {'tag_name': tag, 'draft': draft, 'prerelease': prerelease}


def page(records, number=1, more=False):
    response = io.BytesIO(json.dumps(records).encode())
    response.url = f'{gate.RELEASES}?per_page=100&page={number}'
    response.status = 200
    response.headers = {'Link': '<next>; rel="next"'} if more else {}
    return response


class ReleaseHistoryTests(unittest.TestCase):
    def test_preflight_requires_flags_then_rechecks_apk_and_history(self):
        flags = {'HAS_' + name: 'true' for name in gate.SECRET_NAMES}
        with (patch.object(gate.sys, 'argv', ['check_apk.py', 'preflight', 'aligned.apk']),
              patch.object(gate, 'candidate_version', return_value='0.1.0'),
              patch.object(gate, 'check_apk') as check, patch('builtins.print'),
              patch.object(gate, 'urlopen', return_value=page([release('v0.1.0', prerelease=True)])) as fetch):
            with patch.dict(gate.os.environ, {}, clear=True), self.assertRaisesRegex(ValueError, 'Missing signing'):
                gate.main()
            check.assert_not_called()
            fetch.assert_not_called()
            with patch.dict(gate.os.environ, flags), self.assertRaisesRegex(ValueError, 'must exceed'):
                gate.main()
            check.assert_called_once_with(Path('aligned.apk'), '0.1.0', False)
            fetch.assert_called_once()

    def test_ignores_only_drafts_and_counts_higher_prereleases(self):
        for tag in ['v1.10.0', 'v1.10.0-rc.1', '1.10.0-beta']:
            history = [release('v1.2.0'), release(tag, prerelease=True), release('v99.0.0', draft=True)]
            for candidate in ['1.9.999', '1.10.0']:
                with self.subTest(tag=tag, candidate=candidate), patch.object(gate, 'urlopen', return_value=page(history)):
                    with self.assertRaisesRegex(ValueError, 'must exceed'):
                        gate.check_history(candidate)
            with patch.object(gate, 'urlopen', return_value=page(history)):
                self.assertEqual(gate.check_history('1.10.1'), 1_010_000)

    def test_floor_does_not_fall_below_shipping_twa(self):
        for candidate in ['0.0.1', '0.0.4']:
            with patch.object(gate, 'urlopen', return_value=page([release('v0.0.1')])):
                with self.assertRaisesRegex(ValueError, 'floor 4'):
                    gate.check_history(candidate)
        with patch.object(gate, 'urlopen', return_value=page([release('v0.0.4')])):
            self.assertEqual(gate.check_history('0.1.0'), 4)

    def test_paginates_instead_of_trusting_latest_release(self):
        first = [release(f'v0.0.{i}') for i in range(1, 101)]
        second = [release('v0.2.0', prerelease=True)]
        for first_page in [page(first), page(first[:2], more=True)]:
            with patch.object(gate, 'urlopen', side_effect=[first_page, page(second, 2)]) as request:
                with self.assertRaisesRegex(ValueError, 'floor 2000'):
                    gate.check_history('0.1.0')
                urls = [args.args[0].full_url for args in request.call_args_list]
                self.assertEqual(urls, [f'{gate.RELEASES}?per_page=100&page={i}' for i in (1, 2)])

    def test_unavailable_or_partial_history_is_not_an_empty_history(self):
        first = [release('v0.0.4')]
        for failure in [TimeoutError(), OSError(), page([], 2), page(first, 2)]:
            with patch.object(gate, 'urlopen', side_effect=[page(first, more=True), failure]):
                with self.assertRaises((OSError, ValueError)):
                    gate.check_history('0.1.0')
        for records in [[], [release('v1.2.3', draft=True)], {'message': 'rate limited'}, [None], [{}],
                        [release('unknown')], [release('v1.1000.0')], [release('v00.2.0')], [release(None)]]:
            with self.subTest(records=records), patch.object(gate, 'urlopen', return_value=page(records)):
                with self.assertRaises(ValueError):
                    gate.check_history('0.1.0')

    def test_rejects_redirected_or_non_success_responses(self):
        for attr, value in [('url', 'https://example.org/'), ('status', 403)]:
            response = page([release('v0.0.4')])
            setattr(response, attr, value)
            with patch.object(gate, 'urlopen', return_value=response), self.assertRaises(ValueError):
                gate.check_history('0.1.0')


class IdentityTests(unittest.TestCase):
    def test_single_pinned_signer_only(self):
        gate.check_certificate(REPORT)
        gate.check_certificate(REPORT.replace(DIGEST, gate.CERTIFICATE))
        for report in ['', REPORT.replace(DIGEST, '0' * 64), REPORT.replace('SHA-256', 'SHA-1'),
                       REPORT.replace('#1', '#2'), REPORT + REPORT.replace('#1', '#2')]:
            with self.subTest(report=report), self.assertRaises(ValueError):
                gate.check_certificate(report)

    def test_exact_package_launcher_version_and_sdks(self):
        gate.check_badging(BADGING, '0.1.0')
        gate.check_badging(BADGING.replace("sdkVersion:'24'", "minSdkVersion:'24'"), '0.1.0')
        gate.check_badging(BADGING.replace("sdkVersion:'24'\ntargetSdkVersion:'36'", "minSdkVersion:'24' targetSdkVersion:'36'"), '0.1.0')
        with self.assertRaisesRegex(ValueError, r"got \['24', '24'\]"):
            gate.check_badging(BADGING.replace("sdkVersion:'24'", "sdkVersion:'24'\nminSdkVersion:'24'"), '0.1.0')
        with self.assertRaisesRegex(ValueError, r"got \['25'\].*minSdkVersion:'25'"):
            gate.check_badging(BADGING.replace("sdkVersion:'24'", "minSdkVersion:'25'"), '0.1.0')
        for old, wrong in [('io.github.amidrent.fpmi.MainActivity', 'com.google.androidbrowserhelper.trusted.LauncherActivity'),
                           ('MainActivity', 'OtherActivity'), ('amidrent.fpmi', 'amidrent.fpmi.debug'), ('1000', '999'),
                           ('0.1.0', '0.1.1'), ('24', '25'), ('36', '35'), ('launchable-activity:', 'activity:')]:
            with self.subTest(wrong=wrong), self.assertRaises(ValueError):
                gate.check_badging(BADGING.replace(old, wrong, 1), '0.1.0')
        with self.assertRaises(ValueError):
            gate.check_badging(BADGING + BADGING, '0.1.0')

    def test_size_limit_is_exclusive_and_empty_apks_fail(self):
        for size in [0, 10 * 1024 * 1024, 10 * 1024 * 1024 + 1]:
            with patch.object(Path, 'stat') as stat, patch.object(gate, 'tool') as tool:
                stat.return_value.st_size = size
                with self.assertRaisesRegex(ValueError, '10 MiB'):
                    gate.check_apk(Path('candidate.apk'), '0.1.0', True)
                tool.assert_not_called()

    def test_alignment_or_tool_failure_aborts_verification(self):
        with patch.object(subprocess, 'run', side_effect=subprocess.CalledProcessError(1, 'zipalign')):
            with self.assertRaises(subprocess.CalledProcessError):
                gate.check_apk(Path(__file__), '0.1.0', True)


def assets():
    base = gate.WEB / 'public'
    result = {'public/' + p.relative_to(base).as_posix(): p.read_bytes() for p in base.rglob('*') if p.is_file()}
    links = list(json.loads((gate.WEB / 'src/data/session.json').read_bytes())['sources'].values())
    release_url = json.loads((gate.WEB.parent / 'config/endpoints.json').read_bytes())['releasesUrl']
    result.update({
        'capacitor.config.json': json.dumps({
            'appId': gate.PACKAGE, 'webDir': 'dist', 'server': {'hostname': 'localhost', 'androidScheme': 'https'},
            'android': {'minWebViewVersion': 111, 'resolveServiceWorkerRequests': False,
                        'webContentsDebuggingEnabled': False, 'allowMixedContent': False},
            'plugins': {'CapacitorHttp': {'disabled': True}, 'CapacitorCookies': {'disabled': True}},
        }).encode(),
        'public/native-links.json': json.dumps(links + ['https://www.openstreetmap.org/copyright', release_url]).encode(),
        'public/bundle-meta.json': json.dumps({'bundleVersion': gate.version_code(gate.candidate_version()) * 1000,
                                               'minNativeVersion': gate.candidate_version()}).encode(),
        'public/index.html': b'<meta http-equiv="Content-Security-Policy"><script src="/assets/index-a.js"></script>',
        'public/assets/index-a.js': b'export {}', 'public/assets/CampusMap-b.js': b'export {}',
    })
    return result


class PackagedAssetTests(unittest.TestCase):
    def test_inspects_real_zip_and_runs_all_tools_only_for_signed_apk(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / 'candidate.apk'
            with ZipFile(path, 'w') as apk:
                for name, contents in assets().items():
                    apk.writestr('assets/' + name, contents)
            expected = [call('zipalign', '-c', '-P', '16', '4', str(path)), call('aapt2', 'dump', 'badging', str(path))]
            for signed in (False, True):
                with patch.object(gate, 'tool', side_effect=['', BADGING, REPORT]) as tool:
                    self.assertEqual(gate.check_apk(path, '0.1.0', signed), path.stat().st_size)
                    signer = [call('apksigner', 'verify', '--verbose', '--print-certs', str(path))] if signed else []
                    self.assertEqual(tool.call_args_list, expected + signer)

    def test_rejects_missing_stale_or_web_only_assets(self):
        valid = assets()
        for meta in [b'{}', b'{"bundleVersion":1000001,"minNativeVersion":"0.1.0"}']:
            with self.assertRaises(ValueError):
                gate.check_assets({**valid, 'public/bundle-meta.json': meta})
        for name in ['bundle-meta.json', 'data/version.json', 'data/schedule.json', 'data/diff.json', 'fonts/onest.css', 'fonts/OFL.txt',
                     'fonts/onest-cyrillic.woff2', 'assets/CampusMap-b.js', 'assets/index-a.js', 'icon-512.png', 'mark.svg']:
            broken = valid.copy()
            del broken['public/' + name]
            with self.subTest(name=name), self.assertRaises(ValueError):
                gate.check_assets(broken)
        for name in ['sw.js', 'registerSW.js', 'manifest.webmanifest', 'assets/sw.js']:
            with self.subTest(name=name), self.assertRaises(ValueError):
                gate.check_assets({**valid, 'public/' + name: b''})
        for marker in [b'navigator.serviceWorker.register()', b'https://telegram.org/js/telegram-web-app.js']:
            with self.assertRaises(ValueError):
                gate.check_assets({**valid, 'public/assets/index-a.js': marker})
        with self.assertRaises(ValueError):
            gate.check_assets({**valid, 'public/data/version.json': b'{}'})
        links = json.loads(valid['public/native-links.json'])
        links[-1] = 'https://unapproved.example.org/releases/'
        with self.assertRaises(ValueError):
            gate.check_assets({**valid, 'public/native-links.json': json.dumps(links)})
        config = json.loads(valid['capacitor.config.json'])
        config['server']['url'] = 'https://example.org/'
        with self.assertRaises(ValueError):
            gate.check_assets({**valid, 'capacitor.config.json': json.dumps(config)})


if __name__ == '__main__':
    unittest.main()
