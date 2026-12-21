#!/usr/bin/env python3
"""Companion to check_android_api.py: check the inventory against ALL Kotlin sources.

After `cd web && npm ci`, run `python3 scripts/reminders/compile_public.py` at
repo root. K2 resolves Java source declarations, without an SDK or android.jar.
Only the inventoried public API 36 members are exposed. This is a type check,
not a substitute for Android resource linking, lint, R8 or device acceptance.
"""
import concurrent.futures
from collections import defaultdict
import io
import os
from pathlib import Path
import re
import subprocess
import tempfile
import zipfile

from check_android_api import MEMBERS, ROOT, SRC, fetch, signatures, source

# Compile-time dependencies only. Pin the original AAR/JAR, not an extracted file.
ARTIFACTS = '''
androidx.work:work-runtime:2.10.5 6c72e877bfed9fa8382b13856af9bf2086b886210f4c6ed5810880831bc85bc7
androidx.activity:activity:1.11.0 26726186b34f90b0fe55bbf0ebbf640ade99915bc35f4cb0153ddcf751499bd3
androidx.core:core:1.17.0 e1bd22bbcf5cee3a992dedb7d2d3c3b31c9f761c01e56d00ea443c8aaa981182
androidx.appcompat:appcompat:1.7.1 2ad334a323b28046e89b738c77d184cb3dcca32a551ab048851b2fda23a3ba26
androidx.fragment:fragment:1.8.9 12de5b89ab6641c1d8da82b63dc816652622b06d2781b949b6fbd2dff9fac492
androidx.webkit:webkit:1.14.0 265604786ea1c9679e3f860f7f13072375c141f46db9092ed8ef5ecd599a516d
androidx.lifecycle:lifecycle-common-jvm:2.9.3:jar 37d89b2101f074ac6c260917dabb185607645ee200aa3018c7c5bde70edcf184
androidx.lifecycle:lifecycle-viewmodel-android:2.9.3 3e4eedf5a9dc8aeac273e5e95b46a422af60b1c0eaf3ba32153738e6598a026f
androidx.savedstate:savedstate-android:1.3.1 45dbbd54dc986f17b260ffae74e3d224e2ca64498fd0c02e5b584a569f79dce8
androidx.annotation:annotation-jvm:1.9.1:jar 1e343917ebf27ba96fe4dc52b1cad7fd32b738fbc6355bb6cd5b3b305d7212d0
androidx.test.ext:junit:1.3.0 3363df84da4540ba8daff02c3f7cd65471037a6a5370591a7e6deba377b36e7f
androidx.test:core:1.7.0 f4dacd8edceeec48e0c76ecf28339b28f4b4f6b74f8e34e9e59b472c27d9eb81
androidx.test:monitor:1.8.0 56cb7496a06d9f2dca7d3ff76c50a8a30bd18e00a24a3b267d5a31437b278e67
junit:junit:4.13.2:jar 8e495b634469d64fb8acfa3495a065cbacc8a0fff55ce1e31007be4c16dc57d3
org.hamcrest:hamcrest-core:1.3:jar 66fdef91e9739348df7a096aa384a5685f4e875584cce89386a7a47251c4d8e9
org.bouncycastle:bcprov-jdk18on:1.87:jar 12d2d3dd82a9ec15e92ec7c7943ee64f6097c6dc12c07e984f1693b77565b9aa
org.jspecify:jspecify:1.0.0:jar 1fad6e6be7557781e4d33729d49ae1cdc8fdda6fe477bb0cc68ce351eafdfbab
'''


def dependency(row):
    spec, digest = row.split()
    group, name, version, *extension = spec.split(':')
    ext = extension[0] if extension else 'aar'
    host = 'dl.google.com/dl/android/maven2' if group.startswith('androidx.') else 'repo.maven.apache.org/maven2'
    data = fetch(f'https://{host}/{group.replace(".", "/")}/{name}/{version}/{name}-{version}.{ext}', digest)
    if ext == 'aar':
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            data = archive.read('classes.jar')
    return f'{group}.{name}.jar', data


def declaration(line):
    kind, _, member = line.strip().partition(' ')
    member = member.split(';')[0].split(' = ')[0]
    member = re.sub(r'"(?:[^"\\]|\\.)*"', '""', member)
    member = re.sub(r'@(?!Nullable\b|NonNull\b)[\w.]+(?:\([^()]*\))?\s*', '', member)
    member = member.replace('@Nullable', '@org.jetbrains.annotations.Nullable').replace('@NonNull', '@org.jetbrains.annotations.NotNull')
    if kind in ('method', 'ctor'):
        match = re.match(r'(.* )([\w.]+)\((.*)\)', member)
        if not match:
            raise ValueError(line)
        params = re.split(r', (?![^<]*>)', match[3]) if match[3] else []
        args = ', '.join(f'{param} p{i}' for i, param in enumerate(params))
        member = match[1] + match[2].split('.')[-1] + '(' + args + ')'
    return member + ';'


def framework(folder):
    text = source(36)
    api = signatures(text)
    classes, members, nested = {}, {}, defaultdict(set)
    for line in text.splitlines():
        if line.startswith('package '):
            package = line.split()[1]
        if line.startswith('  ') and not line.startswith('    ') and line.endswith(' {'):
            match = re.search(r'(@?interface|class|enum) ([\w.]+)(<[^>]*>)?( extends [\w.]+)?', line)
            if match:
                classes[package + '.' + match[2]] = package, match

    def include(owner):
        if owner in members:
            return
        package, match = classes[owner]
        members[owner] = set()
        if '.' in match[2]:
            parent = owner.rsplit('.', 1)[0]
            include(parent)
            nested[parent].add(owner)
        if match[4] and match[4].split()[1] in classes:
            include(match[4].split()[1])

    def add(owner, name):
        include(owner)
        member = declaration(api[owner][name])
        members[owner].add(member)
        for dep in re.findall(r'(?:android|org\.json)\.[\w.]+', member):
            if dep in classes:
                include(dep)

    for row in MEMBERS.strip().splitlines():
        owner, *items = row.split()
        for item in items:
            name = item.split('@')[0]
            add(owner, name)
            if owner == 'android.content.Context' and name in api['android.content.ContextWrapper']:
                add('android.content.ContextWrapper', name)
            # Kotlin requires a matching Java getter for a synthetic setter property.
            if name.startswith('set'):
                for prefix in ('get', 'is'):
                    getter = prefix + name.split('(')[0][3:] + '()'
                    if getter in api[owner]:
                        add(owner, getter)
    add('android.Manifest.permission', 'POST_NOTIFICATIONS')
    add('android.annotation.SuppressLint', 'value()')
    # Supertype/signature dependencies of the actual AndroidX binaries and Capacitor sources.
    for name in ('view.Menu view.KeyEvent view.LayoutInflater.Factory view.LayoutInflater.Factory2 view.Window.Callback '
                 'content.ComponentCallbacks content.ComponentCallbacks2 graphics.drawable.Drawable.Callback os.Parcelable '
                 'os.Handler util.AttributeSet view.MenuItem view.View.OnCreateContextMenuListener view.ViewParent '
                 'content.DialogInterface view.ViewManager view.accessibility.AccessibilityEventSource view.KeyEvent.Callback '
                 'view.MenuInflater').split():
        include('android.' + name)

    def render(owner):
        _, match = classes[owner]
        kind, name, generic, parent = match.groups()
        if kind == 'enum':  # enum_constant entries are static fields in the API text
            kind = 'class'
        if 'abstract class' in match.string:
            kind = 'abstract class'
        header = 'public ' + ('static ' if '.' in name else '') + kind + ' ' + name.split('.')[-1] + (generic or '')
        if parent and parent.split()[1] in members:
            header += parent
        return '\n'.join([header + ' {', *sorted(members[owner]), *map(render, sorted(nested[owner])), '}'])

    for owner in members:
        package, match = classes[owner]
        if '.' not in match[2]:
            target = folder / (owner.replace('.', '/') + '.java')
            target.parent.mkdir(exist_ok=True, parents=True)
            target.write_text(f'package {package};\n' + render(owner))
    return len(members)


def resource_names(folder, package, res):
    # Generate only symbols actually present, not names inferred from Kotlin callers.
    symbols = defaultdict(set)
    for item in res.glob('*/*'):
        kind = item.parent.name.split('-')[0]
        if kind in ('layout', 'font', 'drawable'):
            symbols[kind].add(item.stem)
        if kind == 'layout':
            symbols['id'].update(re.findall(r'@\+id/(\w+)', item.read_text()))
        if kind == 'values':
            symbols['string'].update(re.findall(r'<string name="(\w+)"', item.read_text()))
    target = folder / package.replace('.', '/') / 'R.java'
    target.parent.mkdir(exist_ok=True, parents=True)
    types = [f'public static class {kind} {{ public static int {", ".join(sorted(values))}; }}'
             for kind, values in symbols.items() if values]
    target.write_text(f'package {package};\npublic class R {{\n' + '\n'.join(types) + '\n}')


def compile_sources(folder):
    lib = Path(os.environ.get('KOTLIN_LIB', Path.home() / '.local/opt/gradle-9.6.0/lib'))
    capacitor = ROOT / 'web/node_modules/@capacitor/android/capacitor/src/main'
    if not capacitor.is_dir():
        raise SystemExit('Run npm ci in web/ first')
    java = folder / 'src'
    count = framework(java)
    resource_names(java, 'io.github.amidrent.fpmi', SRC / 'main/res')
    resource_names(java, 'com.getcapacitor.android', capacitor / 'res')
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        for name, data in pool.map(dependency, ARTIFACTS.strip().splitlines()):
            (folder / name).write_bytes(data)
    jars = [*folder.glob('*.jar'), *lib.glob('kotlin-stdlib-2*.jar'), *lib.glob('annotations-*.jar')]
    sources = sorted(SRC.rglob('*.kt'))
    subprocess.run(['java', '-Xmx2g', '-XX:ActiveProcessorCount=3', '-XX:TieredStopAtLevel=1', '-cp', str(lib / '*'),
                    'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler', '-language-version', '2.2', '-api-version', '2.2',
                    '-jvm-target', '21', '-no-stdlib', '-no-reflect', '-classpath', os.pathsep.join(map(str, jars)),
                    '-d', str(folder / 'check.jar'), f'-Xjava-source-roots={java}', f'-Xjava-source-roots={capacitor}/java',
                    *map(str, sources)], check=True)
    print(f'K2: {len(sources)} Kotlin sources, {count} public API 36 types, AndroidX + Capacitor: OK (no SDK)')


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(dir=Path(__file__).parent, prefix='.api-') as temp:
        compile_sources(Path(temp))
