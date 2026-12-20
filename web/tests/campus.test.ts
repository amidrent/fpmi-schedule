import { describe, expect, it } from 'vitest'
import { clockFor, thisMinute } from '../src/lib/agenda'
import { floors, isRoom, plans, roomAgenda, roomsOnFloor, roomSide } from '../src/lib/campusData'
import type { Slot } from '../src/lib/model'
import { effective, timeLabel } from '../src/lib/time'
import { freeRooms, lessonPeriod } from '../src/lib/windows'
import { data, live, mondaySlot } from './data'

describe('ГК wing geometry', () => {
  it('places each of the 34 real rooms exactly once, including both suffixed numbers', () => {
    expect(floors).toEqual([1, 2, 3, 4, 5])
    expect(floors.map(n => roomsOnFloor(n).length)).toEqual([3, 1, 0, 13, 17])
    const rooms = floors.flatMap(roomsOnFloor)
    expect(rooms).toContain('400а')
    expect(rooms).toContain('521а')
    expect(rooms.map(r => `ГК ${r}`).sort()).toEqual(live.facets.rooms.filter(r => r.startsWith('ГК ')).sort())
  })
  it('aligns 22 modules per side and reserves the unnamed two-bay space without any shafts', () => {
    for (const floor of floors) {
      expect(plans[floor][0][3]).toEqual([2])
      plans[floor].forEach((row, side) => {
        expect(row.reduce((n, [span]) => n + span, 0)).toBe(22)
        for (const [, id] of row) {
          if (isRoom(id)) {
            expect(id[0]).toBe(String(floor))
            expect(parseInt(id, 10) % 2).toBe(side)
            expect(roomSide(id)).toBe(side ? 'Дворик' : 'Площадь')
          } else expect([undefined, 'wc', 'stairs', 'deanery', 'gate']).toContain(id)
        }
      })
    }
    expect(floors.filter(n => plans[n].flat().some(([, id]) => id === 'deanery'))).toEqual([4])
    expect(JSON.stringify(plans)).not.toMatch(/лифт|lift|elevator/iu)
  })
})

describe('room occupancy and next lessons', () => {
  const room = '438', date = '2026-09-07'
  const second = data.bells[1]
  const lesson: Slot = { ...mondaySlot, rooms: [`ГК ${room}`, 'ГК 435'], ...second }
  it('matches the faculty-wide free list on every floor at every bell and right now', () => {
    const now = clockFor('class', live)
    for (const bell of [thisMinute(now), ...live.bells]) {
      const free = freeRooms(live, { date: now.date }, bell)['ГК'] ?? []
      for (const id of floors.flatMap(roomsOnFloor)) {
        expect(roomAgenda(live, now.date, bell, id).current.length === 0).toBe(free.includes(id))
      }
    }
  })
  it('respects alternative rooms, half-open times, changed starts, date bounds and parity', () => {
    const later: Slot = { ...lesson, id: 'later', ...data.bells[4] }
    const moved: Slot = { ...lesson, id: 'moved', altTime: { start: '13:00', end: '14:25' } }
    const slots: Slot[] = [later, moved, lesson, { ...lesson, phase: 'odd' },
      { ...lesson, bounds: { from: '2026-09-08', to: null } }, { ...lesson, explicitDates: ['2026-09-14'] }]
    const day = { ...data, slots }
    const busy = roomAgenda(day, date, second, '435')
    expect(busy.current).toEqual([lesson])
    expect(timeLabel(effective(busy.current[0]))).toBe('09:50–11:15')
    expect(busy.upcoming).toEqual([moved, later])
    const gap = roomAgenda(day, date, { pair: 0, start: second.end, end: '13:00' }, room)
    expect(gap.current).toEqual([])
    expect(gap.until).toBe('13:00')
    expect(roomAgenda(day, date, data.bells[7], room)).toEqual({ current: [], upcoming: [], until: null })
  })
  it('never offers a room with an unknown endpoint as free or as a second upcoming occurrence', () => {
    const partial = { ...lesson, altTime: { start: '14:50', end: null } }
    const result = roomAgenda({ ...data, slots: [partial] }, date, second, room)
    expect(result.current).toEqual([partial]); expect(result.upcoming).toEqual([])
  })
  it('opens a lesson on a real occurrence, preferring the displayed week and the effective bell', () => {
    const dated = { ...lesson, explicitDates: ['2026-09-09', '2026-09-23'], altTime: { start: '14:50', end: '16:15' } }
    expect(lessonPeriod(data, '2026-09-10', dated)).toEqual({ day: '2026-09-09', pair: 5 })
    expect(lessonPeriod(data, '2026-09-16', dated).day).toBe('2026-09-23')
    expect(lessonPeriod(data, '2026-11-02', dated).day).toBe('2026-09-23')
    expect(lessonPeriod(data, date, { ...lesson, phase: 'odd' })).toEqual({ day: '2026-09-14', pair: 2 })
  })
})
