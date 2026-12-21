import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'

const main = new URL('../../android/app/src/main/', import.meta.url)
const kotlin = 'java/io/github/amidrent/fpmi/'
const read = path => readFileSync(new URL(path, main), 'utf8')

test('compact static Onest faces are pinned with the offline OFL and proportional lookups', () => {
  const expected = {
    500: 'eef34da9aea94b87c95923266570ab92db8841bc89ca31bc3729930ebcef61b6',
    600: 'f0bc97b66fe4b6b5ce95248de09b37f2a3824f7f6875cdb9c4a01c375c478962',
  }
  let total = 0
  for (const [weight, hash] of Object.entries(expected)) {
    const face = readFileSync(new URL(`res/font/onest_${weight}.ttf`, main))
    assert.equal(createHash('sha256').update(face).digest('hex'), hash)
    assert.equal(face.readUInt32BE(0), 0x10000)
    assert.ok(face.includes('pnum') && !face.includes('fvar'))
    total += face.length
  }
  assert.ok(total < 128 * 1024)
  assert.equal(read('res/raw/onest_ofl.txt'), readFileSync(new URL('../../web/public/fonts/OFL.txt', import.meta.url), 'utf8'))
})

test('launcher metadata defaults to 4x2, resizes to 2x1 and has a 30-minute fallback', () => {
  const provider = read('res/xml/fpmi_widget.xml')
  for (const [key, value] of Object.entries({ targetCellWidth: 4, targetCellHeight: 2, minWidth: '250dp', minHeight: '110dp',
    minResizeWidth: '110dp', minResizeHeight: '40dp', resizeMode: 'horizontal|vertical', widgetCategory: 'home_screen',
    updatePeriodMillis: 1800000, previewLayout: '@layout/fpmi_widget_preview', previewImage: '@drawable/fpmi_widget_preview' })) {
    assert.ok(provider.includes(`android:${key}="${value}"`), key)
  }
  const manifest = read('AndroidManifest.xml')
  for (const action of ['APPWIDGET_UPDATE', 'TIME_SET', 'TIMEZONE_CHANGED', 'DATE_CHANGED', 'BOOT_COMPLETED',
    'USER_UNLOCKED', 'MY_PACKAGE_REPLACED', 'WIDGET_TRANSITION']) assert.ok(manifest.includes(`.${action}"`))
  assert.match(manifest, /\.widget\.FpmiWidgetProvider"\s+android:exported="false"/)
  assert.doesNotMatch(manifest, /USE_EXACT_ALARM/)
})

test('background code is offline, uses projected lessons and one direct immutable Activity tap', () => {
  const folder = kotlin + 'widget/'
  const source = readdirSync(new URL(folder, main)).filter(path => path.endsWith('.kt')).map(path => read(folder + path)).join('\n')
  assert.doesNotMatch(source, /WebView|java\.net\.|com\.getcapacitor|\.document\b|\.slots\b|\.teachers\b|\.profiles\b|[\u00b7\u2192]/)
  assert.match(source, /fontFeatureSettings = "'pnum' 1"/)
  assert.match(source, /PendingIntent\.getActivity\([\s\S]*?MainActivity::class\.java\)\.putExtra\("fpmi_target", "today"\)/)
  assert.equal((source.match(/PendingIntent\.getBroadcast\(/g) ?? []).length, 1)
  assert.equal((source.match(/PendingIntent\.FLAG_UPDATE_CURRENT or PendingIntent\.FLAG_IMMUTABLE/g) ?? []).length, 2)
  assert.match(source, /Build\.VERSION\.SDK_INT >= 31 && !manager\.canScheduleExactAlarms\(\)/)
  assert.match(source, /goAsync\(\)[\s\S]*StateStore\.io\.execute[\s\S]*finally \{\s+result\.finish\(\)/)
})
