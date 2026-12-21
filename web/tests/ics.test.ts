import { afterEach, describe, expect, it, vi } from 'vitest'
import { calendar, downloadCalendar, fold } from '../src/lib/ics'
import type { Slot } from '../src/lib/model'
import { data, mondaySlot } from './data'

const unfold = (ics: string) => ics.replaceAll('\r\n ', '')
const biweekly: Slot = { ...mondaySlot, phase: 'even', bounds: { from: '2026-09-09', to: '2026-10-15' } }

describe('calendar export destination', () => {
  afterEach(() => {
    vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers()
  })
  it('uses the system picker and never falls back to a blob on missing, cancelled or failed native saves', async () => {
    vi.stubEnv('VITE_BUILD_TARGET', 'capacitor')
    const blob = vi.spyOn(URL, 'createObjectURL'), saveCalendar = vi.fn()
    const FpmiBridge = { readEmbeddedSnapshot: vi.fn(), saveCalendar: undefined as typeof saveCalendar | undefined }
    vi.stubGlobal('window', { Capacitor: {
      isNativePlatform: () => true, getPlatform: () => 'android', isPluginAvailable: () => true, Plugins: { FpmiBridge },
    } })
    const { ics } = calendar(data, [mondaySlot])
    await expect(downloadCalendar(ics)).rejects.toThrow('unavailable')
    FpmiBridge.saveCalendar = saveCalendar
    for (const reason of [{ code: 'CANCELLED' }, new Error('IO')]) {
      saveCalendar.mockRejectedValueOnce(reason)
      await expect(downloadCalendar(ics)).rejects.toBe(reason)
    }
    await downloadCalendar(ics)
    expect(saveCalendar).toHaveBeenLastCalledWith({ ics })
    expect(blob).not.toHaveBeenCalled()
  })
  it('retains the browser download and releases its temporary object URL', async () => {
    vi.stubEnv('VITE_BUILD_TARGET', '')
    vi.useFakeTimers()
    const click = vi.fn(), link = { click, href: '', download: '' }
    vi.stubGlobal('document', { createElement: () => link })
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    await downloadCalendar(calendar(data, [mondaySlot]).ics)
    expect(click).toHaveBeenCalledOnce()
    expect(link.download).toBe('fpmi.ics')
    expect(link.href).toMatch(/^blob:/)
    vi.advanceTimersByTime(30_000)
    expect(revoke).toHaveBeenCalledWith(link.href)
  })
})

describe('RFC 5545', () => {
  it('finds the first matching anchored Monday after a mid-week bound and writes UTC UNTIL', () => {
    const result = calendar(data, [biweekly])
    expect(result.events).toBe(1)
    expect(result.skipped).toBe(0)
    const event = unfold(result.ics)
    expect(event).toContain('BEGIN:VTIMEZONE\r\nTZID:Europe/Minsk')
    expect(event).toContain('TZOFFSETTO:+0300')
    expect(event).toContain('DTSTART;TZID=Europe/Minsk:20260921T081500')
    expect(event).toContain('DTEND;TZID=Europe/Minsk:20260921T094000')
    expect(event).toContain('RRULE:FREQ=WEEKLY;INTERVAL=2;UNTIL=20261015T235959Z')
    expect(event).toMatch(/UID:.+@fpmi-schedule\r\nDTSTAMP:\d{8}T\d{6}Z/)
    expect(calendar(data, [biweekly])).toEqual(result)
  })
  it('clamps at semester boundaries and never extends an empty series', () => {
    const full = { ...mondaySlot, bounds: { from: '2026-01-01', to: '2027-07-01' } }
    const { ics } = calendar(data, [full])
    expect(ics).toContain('DTSTART;TZID=Europe/Minsk:20260907T081500')
    expect(ics).toContain('INTERVAL=1;UNTIL=20261231T235959Z')
    expect(calendar(data, [full], 'odd').ics).toContain('DTSTART;TZID=Europe/Minsk:20260914T081500')
    expect(calendar(data, [{ ...biweekly, bounds: { from: '2026-09-09', to: '2026-09-20' } }]).events).toBe(0)
  })
  it('emits bounded explicit dates individually with unique UIDs and alternative start/end', () => {
    const slot = { ...mondaySlot, bounds: { from: '2026-09-14', to: '2026-09-21' },
      explicitDates: ['2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28'],
      altTime: { start: '14:30', end: '16:00' } }
    const { ics, events } = calendar(data, [slot])
    expect(events).toBe(2)
    expect(ics).not.toContain('RRULE')
    expect(ics).toContain('20260914T143000')
    expect(ics).toContain('20260921T160000')
    expect(new Set(ics.match(/^UID:.+$/gm)).size).toBe(2)
  })
  it('does not invent times, periods or week for ambiguous assignments', () => {
    const bad: Slot[] = [{ ...mondaySlot, end: null }, { ...biweekly, phase: 'conflict' },
      ...['dates-ambiguous', 'bounds-ambiguous'].map(code => ({ ...biweekly, ambiguities: [code] }))]
    const result = calendar(data, bad)
    expect(result.skipped).toBe(4)
    expect(result.ics).not.toContain('BEGIN:VEVENT')
  })
  it('escapes TEXT and folds complete Unicode characters into <=75 UTF-8 octets, including spaces', () => {
    const line = 'DESCRIPTION:' + 'Дискретная математика 📚 '.repeat(8)
    expect(unfold(fold(line))).toBe(line)
    const title = 'Москва, Минск; тест\\А\nВ'
    const { ics } = calendar(data, [{ ...mondaySlot, discipline: title }, ...data.slots])
    expect(unfold(ics)).toContain('SUMMARY:Москва\\, Минск\\; тест\\\\А\\nВ')
    expect(ics.endsWith('\r\n')).toBe(true)
    expect(ics.replaceAll('\r\n', '')).not.toMatch(/[\r\n]/)
    const physical = [...ics.split('\r\n'), ...fold(line).split('\r\n')]
    expect(physical.some(v => v.startsWith(' '))).toBe(true)
    expect(physical.every(v => Buffer.byteLength(v) <= 75 && Buffer.from(v).toString() === v)).toBe(true)
  })
})
