import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { css, files, palettes } from './palette.mjs'

// Independent reference order: six neutrals, live, break, lecture, lab,
// hairline and ring track. CSS rgba alpha is rounded to the nearest byte.
const expected = {
  'graphite/light': 'FFEFEFF2 FFFFFFFF FFF2F3F5 FF141416 FF63656C FF8E9098 FF1B9668 FFD99B3C FF7BA4F7 FFA78BFA 120F172A FFE6E7EB',
  'graphite/dark': 'FF0E0E0E FF161618 FF242426 FFF2F2F4 FF94949A FF63636A FF4CB98F FFD99B3C FF7BA4F7 FFA78BFA 12FFFFFF 1FF2F2F4',
  'onyx/light': 'FFFFFFFF FFF5F5F7 FFECECEF FF0E0E10 FF5E6068 FF8C8E96 FF1B9668 FFD99B3C FF7BA4F7 FFA78BFA 14000000 FFEAEAEF',
  'onyx/dark': 'FF000000 FF111113 FF1D1D20 FFF5F5F7 FF909098 FF606068 FF4CB98F FFD99B3C FF7BA4F7 FFA78BFA 17FFFFFF 1FF5F5F7',
  'stone/light': 'FFE6E8EC FFF7F8FA FFECEEF2 FF181A1F FF5D6270 FF898F9E FF1B9668 FFD99B3C FF7BA4F7 FFA78BFA 140F172A FFDFE2E8',
  'stone/dark': 'FF17191D FF21242A FF2D313A FFEFF1F5 FF9BA1AE FF6E7482 FF4CB98F FFD99B3C FF7BA4F7 FFA78BFA 12FFFFFF 1FEFF1F5',
  'twilight/light': 'FFE8EDF7 FFF7F9FE FFE1E8F6 FF1B254B FF566388 FF838FAD FF1B9668 FFD99B3C FF7BA4F7 FFA78BFA 171F2B54 FFDCE3F2',
  'twilight/dark': 'FF202D5E FF37416E FF465180 FFF5F7FC FFB8C2DC FF8D99BC FF4CB98F FFD99B3C FF7BA4F7 FFA78BFA 1CFFFFFF 1FF5F7FC',
}

const resolved = palettes()
for (const [key, values] of Object.entries(expected)) {
  test(`tokens.css: ${key}`, () => {
    const row = resolved.find(row => `${row.palette}/${row.mode}` === key)
    assert.deepEqual(Object.keys(row.colors), ['ground', 'surface', 'surfaceElevated', 'inkPrimary', 'inkSecondary', 'inkMuted',
      'statusLive', 'statusBreak', 'statusLecture', 'statusLab', 'hairline', 'ringTrack'])
    assert.deepEqual(Object.values(row.colors), values.split(' '))
  })
}

test('generated Kotlin, resource values and drawable levels are byte-for-byte current', () => {
  assert.equal(resolved.length, 8)
  for (const [path, contents] of files()) assert.equal(readFileSync(path, 'utf8'), contents, path)
})

test('matches the DESIGN.md palette table, including alpha and inherited live colors', () => {
  const design = readFileSync(new URL('../../DESIGN.md', import.meta.url), 'utf8')
  const table = design.split('\n').filter(line => line.startsWith('| `'))
  const order = [1, 0, 3, 2, 5, 4, 7, 6]
  for (const key of ['ground', 'surface', 'surface-elevated', 'ink-primary', 'ink-secondary', 'ink-muted', 'hairline', 'status-live']) {
    const line = table.find(line => line.startsWith('| `' + key + '` |'))
    const values = line.split('|').slice(2, -1).map(cell => cell.trim().replaceAll('`', ''))
    assert.equal(values.length, 8)
    for (const [column, value] of values.entries()) {
      const argb = resolved[order[column]].colors[key.replace(/-([a-z])/g, (_, c) => c.toUpperCase())]
      const bytes = Buffer.from(argb, 'hex')
      if (key === 'hairline') {
        const [r, g, b, a] = value.slice(5, -1).split(',').map(Number)
        assert.deepEqual([...bytes], [Math.round(a * 255), r, g, b])
      } else assert.equal(argb, 'FF' + value.slice(1))
    }
  }
})

test('resolves var and color-mix after overrides, rejects missing, cyclic and unsupported inputs', () => {
  const changed = palettes(css.replace('#DCE3F2', '#123456').replace('#F5F7FC', '#111111'))
  assert.equal(changed[6].colors.ringTrack, 'FF123456')
  assert.equal(changed[7].colors.ringTrack, '1F111111')
  assert.throws(() => palettes(css.replace('--status-lab:', '--removed:')), /status-lab/)
  assert.throws(() => palettes(css.replace('#D99B3C', 'var(--status-break)')), /Cyclic/)
  assert.throws(() => palettes(css.replace('#D99B3C', 'currentColor')), /unsupported/)
  assert.throws(() => palettes(css.replace("[data-palette='stone']", "[data-palette='unknown']")), /Missing/)
})
