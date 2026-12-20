import { describe, expect, it } from 'vitest'
import { freeRooms, freeWindows, groupOverlap, groupTarget, overlaps, teacherTarget, type Period } from '../src/lib/windows'
import type { Slot } from '../src/lib/model'
import { data, live, mondaySlot } from './data'

const [key] = mondaySlot.groupKeys
const whole = key.split('-').slice(0, 2).join('-')
const a = groupTarget(key), b = groupTarget(`${whole}-${key.endsWith('А') ? 'Б' : 'А'}`)
const other = groupTarget(`${mondaySlot.course === 1 ? 2 : 1}-1`)
const week = { weekday: 1, week: 'all' } as const
const pairs = (slots: Slot[], period: Period = week, selected = [a, other]) =>
  freeWindows({ ...data, slots }, selected, period).map(bell => bell.pair)

describe('mutually free windows', () => {
  it('overlaps whole groups symmetrically, not sibling subgroups or other courses', () => {
    expect(groupOverlap('2-12', '2-12-А')).toBe(true)
    expect(groupOverlap('2-12-Б', '2-12')).toBe(true)
    expect(groupOverlap('2-12-А', '2-12-Б')).toBe(false)
    expect(groupOverlap('2-12', '1-12')).toBe(false)
    expect(pairs([mondaySlot], week, [a])).toEqual([])
    expect(pairs([mondaySlot], week, [a, a])).toEqual([])
    expect(pairs([mondaySlot], week, [b, other])).toContain(1)
    expect(pairs([mondaySlot], week, [b, teacherTarget(mondaySlot.teachers[0])])).not.toContain(1)
    expect(pairs([{ ...mondaySlot, groupKeys: [whole] }], week, [b, other])).not.toContain(1)
  })
  it('both = intersection of free sets, conflicts conservatively block both', () => {
    const slots: Slot[] = [{ ...mondaySlot, phase: 'odd' }, { ...mondaySlot, phase: 'even', ...data.bells[1] },
      { ...mondaySlot, phase: 'conflict', ...data.bells[2] }]
    expect(pairs(slots)).toEqual([4, 5, 6, 7, 8])
    expect(pairs(slots, { ...week, week: 'even' })).toEqual([1, 4, 5, 6, 7, 8])
    expect(pairs(slots, { ...week, week: 'odd' })).toEqual([2, 4, 5, 6, 7, 8])
  })
  it('uses half-open effective ranges and treats missing endpoints as all day', () => {
    const alt = { ...mondaySlot, altTime: { start: '14:30', end: '16:00' } }
    expect(pairs([alt])).toEqual([1, 2, 3, 6, 7, 8])
    expect(overlaps({ ...alt, altTime: { start: '14:40', end: '14:50' } }, data.bells[4])).toBe(false)
    expect(pairs([{ ...mondaySlot, start: null }])).toEqual([])
    expect(pairs([{ ...alt, altTime: { start: '14:30', end: null } }])).toEqual([])
  })
  it('applies date bounds, explicit exceptions and parity together', () => {
    const slot: Slot = { ...mondaySlot, phase: 'odd', explicitDates: ['2026-09-14', '2026-09-21', '2026-09-28'],
      bounds: { from: '2026-09-15', to: '2026-10-10' } }
    expect(pairs([slot], { date: '2026-09-14' })).toContain(1)
    expect(pairs([slot], { date: '2026-09-21' })).toContain(1)
    expect(pairs([slot], { date: '2026-09-28' })).not.toContain(1)
    expect(pairs([slot], { date: '2026-10-05' })).toContain(1)
  })
  it('checks rooms across the faculty, including every alternative room and building', () => {
    const facets = { ...data.facets, rooms: ['ГК 436', 'ГК 437', 'ГФ 105', 'ХФ 709'] }
    const roomSet = { ...data, facets, slots: [{ ...mondaySlot, groupKeys: ['3-10'], rooms: ['ГК 436', 'ГФ 105'],
      altTime: { start: '14:30', end: '16:00' } }] }
    const rooms = freeRooms(roomSet, week, data.bells[4])
    expect(rooms['ГК']).not.toContain('436')
    expect(rooms['ГФ']).toBeUndefined()
    expect(rooms['ХФ']).toContain('709')
    expect(freeRooms(roomSet, week, data.bells[0])['ГК']).toContain('436')
  })
  it('never offers an occupied room from any of the four live courses', () => {
    for (const course of live.facets.courses) {
      const slot = live.slots.find(s => s.course === course && s.rooms.length && !s.explicitDates.length && !s.altTime
        && live.bells.some(b => b.start === s.start))!
      const bell = live.bells.find(b => b.start === slot.start)!
      const free = freeRooms(live, { weekday: slot.weekday, week: 'all' }, bell)
      for (const room of slot.rooms) {
        const [building, number] = room.split(' ')
        expect(free[building] ?? []).not.toContain(number)
      }
    }
  })
})
