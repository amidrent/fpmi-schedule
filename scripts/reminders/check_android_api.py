#!/usr/bin/env python3
"""Check the app's framework signatures and resources against pinned public AOSP texts.

No SDK, private APIs or platform jars. On Android 12+ libcore has its own API
text (including android.system and org.json). Run from any working directory.
"""
import base64
import concurrent.futures
import hashlib
import io
from pathlib import Path
import re
import struct
import urllib.request
import xml.etree.ElementTree as ET
import zipfile

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / 'android/app/src'
NS = '{http://schemas.android.com/apk/res/android}'
RELEASES = {
    24: (7, 'e824663e691bf7877b47adcb96c84a34299dbf84603df3cbb3012516508b3761', None),
    31: (12, '3f2d819db0a765a99db87b8008c7053810e5e22f377f80ee3ed079a3e7565ff1',
         'f4adc5be403a7972f6895d84eed031c3fcac090d3bc0d8d59b748bc8f9a953af'),
    33: (13, 'b81f2c9481116901ccd986d973fa4d6e658f016e8d8d3224ee15fb25c3f9d4e6',
         '485d70679c9da7d5d25c1181fabbbbd45c699e0bdadc24d9936eb9dc20f9a18e'),
    36: (16, '1f84aa28d5e59cd4b24087032bdd6880d87570dda64a8a6474817fb043b39b16',
         '5fdbc5046294287f39d030a948c28fb2da2619546da893224c2333f32bae7c39'),
}

# Declaring owner, overload (erased parameter types), fields. Includes Kotlin
# property accessors, framework callbacks, tests and RemoteViews' reflective call.
# The suffix is the API floor of an API-gated path, not a missing-member waiver.
MEMBERS = '''
android.app.Activity getIntent() setIntent(Intent) setContentView(int) setContentView(View) onCreate(Bundle) onSaveInstanceState(Bundle) onNewIntent(Intent) onStart() onResume() onStop() onDestroy() runOnUiThread(Runnable) isDestroyed() isFinishing() recreate()
android.app.Application Application() onCreate() onConfigurationChanged(Configuration)
android.app.AlarmManager RTC_WAKEUP cancel(PendingIntent) setExactAndAllowWhileIdle(int,long,PendingIntent) setAndAllowWhileIdle(int,long,PendingIntent) canScheduleExactAlarms()@31 ACTION_SCHEDULE_EXACT_ALARM_PERMISSION_STATE_CHANGED@31
android.app.PendingIntent FLAG_UPDATE_CURRENT FLAG_IMMUTABLE getActivity(Context,int,Intent,int) getBroadcast(Context,int,Intent,int) isActivity()@31 isImmutable()@31
android.app.Notification VISIBILITY_PRIVATE PRIORITY_LOW EXTRA_TITLE EXTRA_TEXT extras contentIntent priority sound vibrate visibility getChannelId()@26
android.app.Notification.Builder Builder(Context) Builder(Context,String)@26 setPriority(int) setDefaults(int) setSmallIcon(int) setContentTitle(CharSequence) setContentText(CharSequence) setContentIntent(PendingIntent) setVisibility(int) setAutoCancel(boolean) build()
android.app.NotificationChannel NotificationChannel(String,CharSequence,int)@26 setSound(Uri,AudioAttributes)@26 enableVibration(boolean)@26 setLockscreenVisibility(int)@26 getImportance()@26 getSound()@26 shouldVibrate()@26
android.app.NotificationManager IMPORTANCE_LOW IMPORTANCE_NONE areNotificationsEnabled() getActiveNotifications() cancel(String,int) notify(String,int,Notification) createNotificationChannel(NotificationChannel)@26 getNotificationChannel(String)@26
android.service.notification.StatusBarNotification getTag() getId()
android.app.Instrumentation getTargetContext() getContext() runOnMainSync(Runnable)
android.appwidget.AppWidgetManager OPTION_APPWIDGET_MIN_WIDTH OPTION_APPWIDGET_MIN_HEIGHT getInstance(Context) getAppWidgetIds(ComponentName) getAppWidgetOptions(int) updateAppWidget(int,RemoteViews)
android.appwidget.AppWidgetProvider AppWidgetProvider() onReceive(Context,Intent) onUpdate(Context,AppWidgetManager,int[]) onAppWidgetOptionsChanged(Context,AppWidgetManager,int,Bundle) onDisabled(Context)
android.content.BroadcastReceiver BroadcastReceiver() goAsync() onReceive(Context,Intent)
android.content.BroadcastReceiver.PendingResult finish()
android.content.ComponentName ComponentName(Context,Class)
android.content.Context MODE_PRIVATE startActivity(Intent) getSystemService(Class) getString(int) getString(int,Object[]) getApplicationContext() getPackageName() getAssets() getResources() getContentResolver() getPackageManager() getFilesDir() getSharedPreferences(String,int) checkSelfPermission(String) createConfigurationContext(Configuration)
android.content.ContentResolver openOutputStream(Uri,String)
android.content.Intent Intent(Context,Class) Intent(String) Intent(String,Uri) ACTION_VIEW CATEGORY_BROWSABLE ACTION_TIME_CHANGED ACTION_TIMEZONE_CHANGED ACTION_DATE_CHANGED ACTION_BOOT_COMPLETED ACTION_USER_UNLOCKED ACTION_MY_PACKAGE_REPLACED addCategory(String) getStringExtra(String) putExtra(String,String) getAction() setAction(String) getData() setData(Uri)
android.content.IntentFilter IntentFilter(String) addAction(String)
android.content.SharedPreferences getBoolean(String,boolean) edit()
android.content.SharedPreferences.Editor putBoolean(String,boolean) apply()
android.content.pm.PackageManager PERMISSION_GRANTED getPackageInfo(String,int)
android.content.pm.PackageInfo versionName versionCode
android.content.res.AssetManager open(String)
android.content.res.Configuration Configuration(Configuration) uiMode fontScale UI_MODE_NIGHT_MASK UI_MODE_NIGHT_YES
android.content.res.Resources getIdentifier(String,String,String) openRawResource(int) getConfiguration() getDisplayMetrics()
android.graphics.Bitmap createBitmap(int,int,Config) recycle() getAllocationByteCount()
android.graphics.Bitmap.Config ARGB_8888
android.graphics.Canvas Canvas(Bitmap) scale(float,float) drawText(String,float,float,Paint) drawRoundRect(float,float,float,float,float,float,Paint) drawCircle(float,float,float,Paint)
android.graphics.Paint Paint(int) ANTI_ALIAS_FLAG SUBPIXEL_TEXT_FLAG setFontFeatureSettings(String) setTypeface(Typeface) setLetterSpacing(float) setTextSize(float) getTextSize() setColor(int) ascent() descent() measureText(String)
android.graphics.drawable.BitmapDrawable getBitmap()
android.graphics.drawable.Drawable getLevel()
android.net.Uri parse(String) getScheme() getLastPathSegment()
android.os.BaseBundle getBoolean(String) putBoolean(String,boolean) getInt(String)
android.os.Bundle getCharSequence(String)
android.os.Build.VERSION SDK_INT
android.os.SystemClock elapsedRealtime()
android.os.Parcel obtain() dataSize() setDataPosition(int) recycle()
android.os.Parcelable.Creator createFromParcel(Parcel)
android.provider.Settings ACTION_APPLICATION_DETAILS_SETTINGS ACTION_REQUEST_SCHEDULE_EXACT_ALARM@31 ACTION_APP_NOTIFICATION_SETTINGS@26 ACTION_CHANNEL_NOTIFICATION_SETTINGS@26 EXTRA_APP_PACKAGE@26 EXTRA_CHANNEL_ID@26
android.system.Os open(String,int,int) fstat(FileDescriptor) fsync(FileDescriptor) close(FileDescriptor)
android.system.OsConstants O_RDONLY O_NOFOLLOW S_ISDIR(int)
android.system.StructStat st_mode
android.util.DisplayMetrics density
android.util.TypedValue applyDimension(int,float,DisplayMetrics) COMPLEX_UNIT_SP COMPLEX_UNIT_DIP
android.view.Gravity CENTER
android.view.View VISIBLE GONE setId(int) setSaveFromParentEnabled(boolean) setPadding(int,int,int,int) getParent() findViewById(int) hasOnClickListeners() getContentDescription() getVisibility()
android.view.ViewGroup addView(View) removeView(View)
android.webkit.ValueCallback onReceiveValue(T)
android.webkit.WebSettings MIXED_CONTENT_NEVER_ALLOW LOAD_NO_CACHE setAllowFileAccess(boolean) setAllowContentAccess(boolean) setJavaScriptCanOpenWindowsAutomatically(boolean) setMixedContentMode(int) setCacheMode(int)
android.webkit.WebView loadUrl(String) getUrl() setWebContentsDebuggingEnabled(boolean) removeJavascriptInterface(String) getSettings()
android.webkit.WebViewClient shouldOverrideUrlLoading(WebView,WebResourceRequest) shouldInterceptRequest(WebView,WebResourceRequest) onRenderProcessGone(WebView,RenderProcessGoneDetail)@26
android.webkit.WebResourceRequest getMethod() getUrl() isForMainFrame()
android.webkit.WebResourceResponse WebResourceResponse(String,String,int,String,Map,InputStream)
android.widget.Chronometer isCountDown()
android.widget.FrameLayout FrameLayout(Context)
android.widget.ImageView getDrawable() setImageLevel(int)
android.widget.TextView TextView(Context) setText(CharSequence) setGravity(int) setTextSize(float)
android.widget.RemoteViews RemoteViews(String,int) setInt(int,String,int) setImageViewBitmap(int,Bitmap) setContentDescription(int,CharSequence) setOnClickPendingIntent(int,PendingIntent) setViewVisibility(int,int) setTextViewTextSize(int,int,float) setTextColor(int,int) setChronometerCountDown(int,boolean) setChronometer(int,long,String,boolean) writeToParcel(Parcel,int) CREATOR apply(Context,ViewGroup)
org.json.JSONArray JSONArray(String) length() getString(int)
org.json.JSONObject NULL length() opt(String)
'''

# New layout/manifest attributes are ignored on old platforms. Styles and
# widget metadata include tools:targetApi; these are not Kotlin API calls.
NEW_ATTRS = {'roundIcon': 25, 'windowLightNavigationBar': 27, 'navigationBarDividerColor': 28,
             'enforceNavigationBarContrast': 29, 'enforceStatusBarContrast': 29,
             'dataExtractionRules': 31, 'targetCellWidth': 31, 'targetCellHeight': 31,
             'previewLayout': 31, 'windowSplashScreenBackground': 31}
PERMISSIONS = {'INTERNET': 1, 'RECEIVE_BOOT_COMPLETED': 1, 'SCHEDULE_EXACT_ALARM': 31, 'POST_NOTIFICATIONS': 33}


def fetch(url, digest, encoded=False):
    with urllib.request.urlopen(url, timeout=45) as response:
        data = response.read()
    if encoded:
        data = base64.b64decode(data)
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f'Unexpected digest: {url}')
    return data


def source(api):
    version, digest, core = RELEASES[api]
    tag = f'android-{version}.0.0_r1'
    path = 'core/api' if core else 'api'
    url = f'https://raw.githubusercontent.com/aosp-mirror/platform_frameworks_base/{tag}/{path}/current.txt'
    text = fetch(url, digest).decode()
    if core:
        url = f'https://android.googlesource.com/platform/libcore/+/{tag}/api/current.txt?format=TEXT'
        text += '\n' + fetch(url, core, encoded=True).decode()
    return text


def signatures(text):
    owners = {}
    for line in text.splitlines():
        if line.startswith('package '):
            package = line.split()[1]
        elif line.startswith('  ') and not line.startswith('    ') and line.endswith(' {'):
            name = re.search(r'(?:class|interface|enum) ([\w.]+)', line)
            if name:
                owner = owners.setdefault(package + '.' + name[1], {})
        elif line.startswith('    '):
            kind, _, member = line.strip().partition(' ')
            if kind in ('field', 'enum_constant'):
                owner[member.split(';')[0].split(' = ')[0].split()[-1]] = line
            elif kind in ('method', 'ctor'):
                member = re.sub(r'"(?:[^"\\]|\\.)*"', '""', member)
                member = re.sub(r'@[\w.]+(?:\([^()]*\))?\s*', '', member)
                while re.search('<[^<>]*>', member):
                    member = re.sub('<[^<>]*>', '', member)
                match = re.search(r'(\w+)\(([^()]*)\)', member)
                if match:
                    params = ','.join(p.strip().replace('...', '[]').split('.')[-1] for p in match[2].split(','))
                    owner[f'{match[1]}({params})'] = line
    return owners


def xml_symbols():
    attrs, permissions, actions, colors = set(), set(), set(), set()
    for path in SRC.rglob('*.xml'):
        for element in ET.parse(path).iter():
            name = element.get(NS + 'name', '')
            if element.tag == 'uses-permission':
                permissions.add(name.removeprefix('android.permission.'))
            if element.tag in ('action', 'category', 'meta-data') and name.startswith('android.'):
                actions.add(name)
            for key, value in [*element.items(), ('', (element.text or '').strip())]:
                if key.startswith(NS):
                    attrs.add(key[len(NS):])
                if value.startswith('android:'):
                    attrs.add(value[8:])
                if value.startswith('@android:color/'):
                    colors.add(value.split('/')[-1])
    return attrs, permissions, actions, colors


def check(api):
    text = source(api)
    owners = signatures(text)
    errors = []
    imports = {name for path in SRC.rglob('*.kt') for name in
               re.findall(r'^import ((?:android|org\.json)\.[\w.]+)', path.read_text(), re.M)}
    for name in imports:
        if api < 26 and name in ('android.app.NotificationChannel', 'android.webkit.RenderProcessGoneDetail'):
            continue
        if name not in owners:
            errors.append(name)
    methods = fields = gated = 0
    for row in MEMBERS.strip().splitlines():
        owner, *members = row.split()
        for member in members:
            name, _, minimum = member.partition('@')
            if api < int(minimum or 24):
                gated += 1
                continue
            if name not in owners.get(owner, {}):
                errors.append(f'{owner}.{name}')
            if '(' in name:
                methods += 1
            else:
                fields += 1
    attrs, permissions, actions, colors = xml_symbols()
    if permissions != PERMISSIONS.keys():
        errors.append(f'unexpected permission set {permissions}')
    for permission, minimum in PERMISSIONS.items():
        if api >= minimum and f'"android.permission.{permission}"' not in owners['android.Manifest.permission'].get(permission, ''):
            errors.append(permission)
    for action in actions:
        if api >= (31 if action.startswith('android.app.action.SCHEDULE_EXACT') else 24) and f'= "{action}";' not in text:
            errors.append(action)
    for attr in attrs:
        if api >= NEW_ATTRS.get(attr, 24) and attr not in owners['android.R.attr']:
            errors.append('android:attr/' + attr)
    for color in colors:
        if color not in owners['android.R.color']:
            errors.append('android:color/' + color)
    if errors:
        raise ValueError(f'API {api}: missing {errors}')
    return (f'API {api}: {len(imports)} imports, {methods} methods/ctors, {fields} fields, {gated} gated; '
            f'{len(attrs)} XML attributes ({sum(api < NEW_ATTRS.get(a, 24) for a in attrs)} newer), '
            f'{len(permissions)} permissions ({sum(api < v for v in PERMISSIONS.values())} newer), '
            f'{len(actions)} framework names, {len(colors)} colors: OK')


def check_work():
    gradle = (ROOT / 'android/app/build.gradle').read_text()
    version = re.search(r"'androidx.work:work-runtime:([\d.]+)'", gradle)[1]
    url = f'https://dl.google.com/dl/android/maven2/androidx/work/work-runtime/{version}/work-runtime-{version}.aar'
    data = fetch(url, '6c72e877bfed9fa8382b13856af9bf2086b886210f4c6ed5810880831bc85bc7')
    with zipfile.ZipFile(io.BytesIO(data)) as aar:
        minimum = int(ET.fromstring(aar.read('AndroidManifest.xml')).find('uses-sdk').get(NS + 'minSdkVersion'))
        metadata = aar.read('META-INF/com/android/build/gradle/aar-metadata.properties').decode()
        compile_sdk = int(re.search(r'minCompileSdk=(\d+)', metadata)[1])
        with zipfile.ZipFile(io.BytesIO(aar.read('classes.jar'))) as classes:
            major = max(struct.unpack('>H', classes.read(path)[6:8])[0] for path in classes.namelist() if path.endswith('.class'))
    if minimum > 24 or compile_sdk > 36 or major > 65:
        raise ValueError('WorkManager incompatible with minSdk 24 / compileSdk 36 / JDK 21')
    return f'Google Maven work-runtime:{version}: {len(data)} bytes, minSdk {minimum}, minCompileSdk {compile_sdk}, max classfile {major}: OK'


if __name__ == '__main__':
    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        for result in pool.map(check, RELEASES):
            print(result)
    print(check_work())
