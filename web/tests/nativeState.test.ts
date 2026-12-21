import { describe, expect, it } from 'vitest'
import { roomLabel } from '../src/lib/agenda'
import { blank, type Filters } from '../src/lib/filters'
import type { Snapshot } from '../src/lib/model'
import {
  bookmarkEdit, buildSelection, byteLimits, contentHash, deserializeNativeState, freshness, initialNativeState, nextNativeState,
  parseStrictJson, serializeNativeState, validateNativeState, verifySnapshot, verifyVersion,
} from '../src/lib/nativeState'
import { effective, knownTime, minskNow, minutes, onDay, parity } from '../src/lib/time'
import { snapshot as tracked } from './data'
import fixture from './fixtures/native/snapshot.json'
import dates from './fixtures/native/dates.json'
import filters from './fixtures/native/filters.json'
import intervals from './fixtures/native/intervals.json'
import malformed from './fixtures/native/malformed.json'
import projection from './fixtures/native/projection.json'
import rooms from './fixtures/native/rooms.json'

// This synthetic publication was produced by schema.py's documents(). All
// other vectors refer to its IDs and can be read without running TypeScript.
const snapshot = fixture as Snapshot
const { slots, semesterConfig } = snapshot.schedule
const slot = (id: string) => slots.find(s => s.id === id)!
const faculty = () => ({ ...initialNativeState(snapshot), active: blank(), selection: structuredClone(projection) })

describe('shared TS/Kotlin vectors', () => {
  it('matches Python hashes on both publications and on non-BMP and numeric object keys', async () => {
    expect(await verifySnapshot(snapshot)).toBe(snapshot)
    expect(await contentHash(tracked.schedule)).toBe(tracked.version.contentHash)
    const bookIds = { 2: 'Б', 10: 'А\u007f', 1: '📖', '\ue001': '\u2028', '📅': 'test' }
    expect(await contentHash({ ...snapshot.schedule, semesterConfig: { ...semesterConfig, bookIds } }))
      .toBe('3dd56654646152c8839f091b4c442cc4c8f2985a57c5697ed634a09f2dbf296f')
  })
  it('projects the whole faculty in effective time order without reordering the source', () => {
    const ids = slots.map(s => s.id)
    expect(buildSelection(slots, null)).toEqual([])
    expect(buildSelection(slots, blank())).toEqual(projection)
    expect(slots.map(s => s.id)).toEqual(ids)
  })
  it.each(filters)('filters: $case', ({ filters, ids }) => {
    const active = { ...blank(), ...filters } as Filters
    expect(buildSelection(slots, active).map(item => item.id)).toEqual(ids)
  })
  it.each(rooms)('room: $label', ({ id, label }) => expect(roomLabel(slot(id))).toBe(label))
  it.each(intervals)('effective interval: $id', ({ id, start, end, timed, leadMinutes, alarm }) => {
    const interval = effective(slot(id))
    expect(interval).toMatchObject({ start, end })
    expect(knownTime(interval)).toBe(timed)
    expect(knownTime(interval) ? minutes(interval.start) - leadMinutes : null).toBe(alarm && minutes(alarm))
  })
  it.each(dates)('Minsk: $instant, week $week', vector => {
    const { date, time } = minskNow(new Date(vector.instant))
    expect([date, time]).toEqual([vector.date, vector.time])
    const phase = parity(date, semesterConfig)
    expect(phase).toBe(vector.parity)
    const lessons = vector.week === 'all' || vector.week === phase ? onDay(slots, date, semesterConfig) : []
    expect(lessons.map(s => s.id)).toEqual(vector.ids)
  })
  it.each(malformed.mutations)('rejects $case', async ({ path, value, rehash }) => {
    const candidate = structuredClone(snapshot)
    const keys = path.split('.'), last = keys.pop()!
    const parent = keys.reduce<object>((node, key) => Reflect.get(node, key), candidate)
    Reflect.set(parent, last, value)
    if (rehash) {
      const digest = await contentHash(candidate.schedule)
      candidate.version.contentHash = candidate.schedule.contentHash = candidate.diff.currentHash = digest
    }
    await expect(verifySnapshot(candidate)).rejects.toThrow()
  })
  it('accepts adjacent bells and preserves nullable source intervals', async () => {
    const candidate = structuredClone(snapshot)
    candidate.schedule.bells[1].start = candidate.schedule.bells[0].end
    expect(await verifySnapshot(candidate)).toBe(candidate)
  })
})

describe('native state v1', () => {
  it('round-trips a real first launch without implicit faculty choice or consent', async () => {
    const initial = initialNativeState(tracked)
    expect(initial).toEqual({
      schemaVersion: 1, revision: 1, timeZone: 'Europe/Minsk', snapshot: tracked,
      active: null, profiles: [], homeKey: '', density: 'standard', tourDone: false,
      appearance: { palette: 'graphite', mode: 'system' }, notifications: { enabled: false, leadMinutes: 5 }, selection: [],
    })
    const bytes = new TextEncoder().encode(await serializeNativeState(initial))
    expect(await deserializeNativeState(bytes)).toEqual(initial)
  })
  it.each([5, 10, 15] as const)('distinguishes a pinned faculty profile from null, lead %i', async leadMinutes => {
    const state = { ...faculty(), homeKey: '?', profiles: [{ name: 'Все', filters: blank() }], notifications: { enabled: true, leadMinutes } }
    expect(await deserializeNativeState(await serializeNativeState(state))).toEqual(state)
  })
  it.each([
    { revision: 0 }, { revision: 1.5 }, { revision: Number.MAX_SAFE_INTEGER + 1 }, { revision: Infinity }, { schemaVersion: 2 },
    { notifications: { enabled: true, leadMinutes: 5 } }, { notifications: { enabled: false, leadMinutes: 30 } },
    { selection: projection }, { extra: 1 }, { timeZone: 'UTC' }, { homeKey: '?' }, { active: { ...blank(), k: ['invalid'] } },
    { active: { ...blank(), extra: true } }, { profiles: [{ name: 'A\u00b7B', filters: blank() }] },
    { profiles: [{ name: 'A', filters: { ...blank(), c: ['1', '2'] } }, { name: 'B', filters: { ...blank(), c: ['2', '1'] } }] },
  ])('rejects closed-schema and profile violations %#', async patch => {
    await expect(validateNativeState({ ...initialNativeState(snapshot), ...patch })).rejects.toThrow()
  })
  it('serializes the checked generation even if a later edit happens while hashing', async () => {
    const state = faculty()
    const pending = serializeNativeState(state)
    state.selection[0].room = '999'
    state.revision++
    expect(await deserializeNativeState(await pending)).toEqual(faculty())
  })
  it('rejects wrong title or room even if the ID and every other entry are right', async () => {
    for (const patch of [{ title: 'T1' }, { room: '999' }, { id: '000000000000' }, { id: projection[1].id }]) {
      const state = faculty()
      Object.assign(state.selection[0], patch)
      await expect(serializeNativeState(state)).rejects.toThrow('selection')
    }
  })
  it('can rederive a stale index on hydration, never on commit or over an invalid publication', async () => {
    const state = faculty()
    state.selection[0].title = 'wrong'
    const encoded = JSON.stringify(state)
    await expect(deserializeNativeState(encoded)).rejects.toThrow('selection')
    await expect(deserializeNativeState(encoded, { rebuildSelection: true })).resolves.toEqual(faculty())
    const corrupt = structuredClone(state)
    corrupt.snapshot.schedule.slots[0].roomRaw = 'wrong'
    await expect(deserializeNativeState(JSON.stringify(corrupt), { rebuildSelection: true })).rejects.toThrow('Inconsistent')
  })
  it('rejects wrong order, incomplete lists, and entries outside the active filters', async () => {
    await expect(validateNativeState({ ...faculty(), selection: [...projection].reverse() })).rejects.toThrow('selection')
    await expect(validateNativeState({ ...faculty(), selection: projection.slice(1) })).rejects.toThrow('selection')
    await expect(validateNativeState({ ...faculty(), active: { ...blank(), c: ['2'] } })).rejects.toThrow('selection')
  })
  it('reprojects only changes to applied filters or the complete publication, and never infers consent', async () => {
    const state = faculty()
    expect(nextNativeState(state, () => ({ active: blank(), density: 'standard' }))).toBe(state)
    const compact = nextNativeState(state, () => ({ density: 'compact' }))
    expect(compact.selection).toBe(state.selection)
    const group = nextNativeState(compact, () => ({ active: { ...blank(), g: ['2'], sg: ['А'] } }))
    expect(group.revision).toBe(3)
    expect(group.selection.map(item => item.id)).toEqual(['7fde56031ce1', 'b7555d271557'])
    expect(group.notifications).toEqual({ enabled: false, leadMinutes: 5 })
    const enabled = nextNativeState(group, () => ({ notifications: { enabled: true, leadMinutes: 15 } }))
    const cleared = nextNativeState(enabled, () => ({ active: null }))
    expect(cleared.selection).toEqual([])
    expect(cleared.notifications).toEqual({ enabled: false, leadMinutes: 15 })
    await expect(validateNativeState(cleared)).resolves.toBe(cleared)
  })
  it('replays just the intended bookmark and home delta over competing pins', async () => {
    const all = { name: 'Все', filters: blank() }
    const group = { name: 'Группа', filters: { ...blank(), g: ['2'] } }
    const other = { name: 'Курс', filters: { ...blank(), c: ['2'] } }
    const edit = bookmarkEdit([all], [group, all], '', '')
    const concurrent = { ...faculty(), profiles: [other, all], homeKey: '?c=2' }
    const merged = nextNativeState(concurrent, edit)
    expect(merged.profiles).toEqual([group, other, all])
    expect(merged.homeKey).toBe('?c=2')
    const unpinned = nextNativeState(merged, bookmarkEdit([other, all], [all], '?c=2', ''))
    expect(unpinned.homeKey).toBe('')
    expect(unpinned.profiles).toEqual([group, all])
    expect(unpinned.active).toEqual(blank())
    await expect(validateNativeState(unpinned)).resolves.toBe(unpinned)
  })
  it('bounds serialized UTF-8, not just the number of JS characters', async () => {
    const state = { ...initialNativeState(snapshot), active: { ...blank(), q: 'Я'.repeat(byteLimits.state / 2) } }
    await expect(serializeNativeState(state)).rejects.toThrow('byte limit')
  })
})

describe('wire safety', () => {
  it('detects duplicate decoded keys even inside nested arrays, but not string contents or siblings', () => {
    expect(() => parseStrictJson('[{"x":1,"\\u0078":2}]')).toThrow('duplicate')
    expect(() => parseStrictJson('{"a":{"b":1}, "a" :null}')).toThrow('duplicate')
    const valid = [{ x: '"x":{}\\[' }, { x: null }]
    expect(parseStrictJson(JSON.stringify(valid))).toEqual(valid)
  })
  it('rejects invalid UTF-8, invalid numbers, excess depth and oversize input before use', () => {
    expect(() => parseStrictJson(new Uint8Array([34, 255, 34]))).toThrow()
    for (const text of ['[1e999]', 'NaN', 'Infinity', '{"n":01}']) expect(() => parseStrictJson(text)).toThrow()
    const nested = (n: number) => '['.repeat(n) + ']'.repeat(n)
    expect(() => parseStrictJson(nested(32))).not.toThrow()
    expect(() => parseStrictJson(nested(33))).toThrow('depth')
    expect(() => parseStrictJson('"Я"', 3)).toThrow('byte limit')
    expect(() => parseStrictJson(new Uint8Array(byteLimits.state + 1))).toThrow('byte limit')
  })
  it.each(['2026-02-29T00:00:00Z', '2026-01-01T24:00:00Z', '2026-09-01T00:00:00+00:00', '2026-09-01'])('rejects marker time %s', generatedAt => {
    expect(() => verifyVersion({ ...snapshot.version, generatedAt })).toThrow()
  })
  it('does not truncate submillisecond publication order', () => {
    const marker = (fraction: string) => ({ ...snapshot.version, generatedAt: `2026-09-01T00:00:00.${fraction}Z` })
    const current = { ...marker('0011'), contentHash: 'a'.repeat(64) }
    expect(freshness(marker('0012'), current)).toBe('newer')
    expect(freshness(marker('00109'), current)).toBe('stale')
    expect(() => freshness(marker('00110'), current)).toThrow()
  })
})
