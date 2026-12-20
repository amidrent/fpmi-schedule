import { describe, expect, it } from 'vitest'
import { clampDate, monthDays, moveDay, shiftMonth } from '../src/lib/calendar'
import { blank } from '../src/lib/filters'
import { initialFilters, profileKey, roomProfile } from '../src/lib/profiles'
import { addDays, weekday } from '../src/lib/time'
import { viewportInsets } from '../src/ui'
import { config, initialProfile } from './data'

describe('initial filters', () => {
  const profiles = [initialProfile], home = profileKey(initialProfile.filters), active = roomProfile('ГК 521')
  it('prioritizes shared filters and an explicit faculty day over the launch profile', () => {
    expect(initialFilters('?c=2&g=7&sg=А', profiles, home, active)).toMatchObject({ c: ['2'], g: ['7'], sg: ['А'] })
    expect(initialFilters('?day=2026-12-22', profiles, home, active)).toEqual(blank())
  })
  it('uses the launch profile, then a valid last selection, even with appearance or demo parameters', () => {
    expect(initialFilters('?mode=dark', profiles, home, active)).toEqual(initialProfile.filters)
    expect(initialFilters('?demo=class', profiles, '', active)).toEqual(active)
    expect(initialFilters('', [], home, active)).toEqual(active)
  })
  it('distinguishes a stale launch key from a new installation or invalid storage', () => {
    expect(initialFilters('', [], home, null)).toEqual(blank())
    expect(initialFilters('', [], '', null)).toBeUndefined()
    expect(initialFilters('', profiles, '', { c: '1' })).toBeUndefined()
  })
})

describe('visual viewport insets', () => {
  it('only subtracts the occluded portion and accounts for panning', () => {
    expect(viewportInsets(844, { height: 464, offsetTop: 0 })).toEqual({ height: 464, top: 0, keyboard: 380 })
    expect(viewportInsets(844, { height: 464, offsetTop: 36 })).toEqual({ height: 464, top: 36, keyboard: 344 })
    expect(viewportInsets(640, { height: 464, offsetTop: -4 })).toEqual({ height: 464, top: 0, keyboard: 176 })
  })
  it('does not subtract the keyboard twice with adjustResize or a stale or missing visual viewport', () => {
    const resized = { height: 464, top: 0, keyboard: 0 }
    expect(viewportInsets(464)).toEqual(resized)
    expect(viewportInsets(464, { height: 464, offsetTop: 0 })).toEqual(resized)
    expect(viewportInsets(464, { height: 844, offsetTop: 0 })).toEqual(resized)
  })
})

describe('semester calendar', () => {
  it('pads whole Monday-first weeks, including leap years and adjacent years', () => {
    for (const [day, first, last, count] of [
      ['2026-12-22', '2026-11-30', '2027-01-03', 35], ['2024-02-29', '2024-01-29', '2024-03-03', 35],
      ['2026-11-01', '2026-10-26', '2026-12-06', 42], ['2021-02-14', '2021-02-01', '2021-02-28', 28],
    ] as const) {
      const cells = monthDays(day)
      expect(cells).toHaveLength(count)
      expect(cells[0]).toBe(first); expect(cells.at(-1)).toBe(last)
      expect(cells).toContain(day)
      cells.forEach((date, i) => {
        expect(weekday(date)).toBe(i % 7 + 1)
        expect(date).toBe(addDays(first, i))
      })
    }
  })
  it('clamps by month length and partial semester bounds without skipping Sunday', () => {
    const term = { ...config, semesterStart: '2023-12-17', semesterEnd: '2024-03-12' }
    expect(shiftMonth('2024-01-31', 1, term)).toBe('2024-02-29')
    expect(shiftMonth('2024-02-29', 1, term)).toBe(term.semesterEnd)
    expect(shiftMonth('2024-01-02', -1, term)).toBe(term.semesterStart)
    expect(clampDate('2024-01-07', term)).toBe('2024-01-07')
    expect(clampDate('2025-02-01', term)).toBe(term.semesterEnd)
  })
  it('moves across weeks and months and never leaves the term', () => {
    expect(moveDay('2026-12-01', 'ArrowLeft', config)).toBe('2026-11-30')
    expect(moveDay('2026-11-30', 'ArrowRight', config)).toBe('2026-12-01')
    expect(moveDay('2026-12-22', 'ArrowUp', config)).toBe('2026-12-15')
    expect(moveDay('2026-12-22', 'ArrowDown', config)).toBe('2026-12-29')
    expect(moveDay('2026-12-22', 'Home', config)).toBe('2026-12-21')
    expect(moveDay('2026-12-22', 'End', config)).toBe('2026-12-27')
    expect(moveDay(config.semesterStart, 'Home', config)).toBe(config.semesterStart)
    expect(moveDay(config.semesterEnd, 'ArrowDown', config)).toBe(config.semesterEnd)
    expect(moveDay(config.semesterEnd, 'Tab', config)).toBeUndefined()
  })
})
