import { describe, expect, it } from 'vitest'
import { blank, decode, encode, filterTitle, initialProfile, matches } from '../src/lib/filters'
import { focusDate, minskNow, nowNext, occurs, onDay, parity } from '../src/lib/time'
import { config, data, mondaySlot, sample, teachingSample } from './data'

const personal = [mondaySlot, { ...mondaySlot, ...data.bells[1] }]
describe('filters and share links', () => {
  it('selects a usable live teaching example even if an unassigned lesson sorts first', () => {
    expect(teachingSample([{ ...sample, teachers: [] }, sample])).toBe(sample)
  })
  it('round-trips combined and repeated facets, including Cyrillic and punctuation', () => {
    const f = { ...initialProfile.filters, p: 'even' as const, t: data.facets.teachers.slice(0, 2),
      s: [data.facets.streams[0]], k: ['practice'], q: 'гр. 1, + / & ?' }
    expect(decode(encode(f))).toEqual(f)
    expect(decode('?c=2&g=12&sg=А&p=odd&t=Иванов').sg).toEqual(['А'])
    expect(decode('?p=week&junk=1')).toEqual(blank())
  })
  it('supports direct profile, subject, teacher, room, subgroup and instant search', () => {
    const [g] = sample.groups
    const [building, number] = sample.rooms[0].split(' ')
    const f = { ...blank(), c: [String(sample.course)], g: [g.group], sg: [g.subgroup!] }
    expect(matches(sample, f)).toBe(true)
    expect(matches({ ...sample, groups: [{ ...g, subgroup: null }] }, f)).toBe(true)
    for (const q of [sample.teachers[0], sample.discipline.toLowerCase(), number, sample.groupKeys[0], `группа ${g.group}${g.subgroup}`]) {
      expect(matches(sample, { ...blank(), q })).toBe(true)
    }
    expect(matches(sample, { ...blank(), r: sample.rooms, b: [building], a: [sample.discipline] })).toBe(true)
    expect(matches(sample, { ...blank(), b: [building === 'ГФ' ? 'ГК' : 'ГФ'] })).toBe(false)
    expect(matches(sample, { ...blank(), sg: [g.subgroup === 'А' ? 'Б' : 'А'] })).toBe(false)
    expect(filterTitle({ ...blank(), sg: ['А'] })).toContain('А')
  })
  it('requires group and department to refer to the same association', () => {
    const slot = { ...mondaySlot, groups: [
      { group: '1', subgroup: 'А', stream: 's1', department: 'a' },
      { group: '2', subgroup: 'Б', stream: 's2', department: 'b' },
    ] }
    expect(matches(slot, { ...blank(), g: ['1'], d: ['b'] })).toBe(false)
    expect(matches(slot, { ...blank(), g: ['2'], s: ['s1'] })).toBe(false)
  })
})

describe('Minsk clock and timetable', () => {
  it('anchors parity on the configured Monday, including before it and across a year', () => {
    expect(parity('2026-09-01', config)).toBe('odd')
    expect(parity('2026-09-07', config)).toBe('even')
    expect(parity('2026-09-13', config)).toBe('even')
    expect(parity('2026-09-14', config)).toBe('odd')
    expect(parity('2027-01-04', config)).toBe('odd')
    expect(parity('2026-09-07', { ...config, evenWeekStart: '2026-09-14' })).toBe('odd')
    expect(focusDate('2026-12-20', config)).toBe('2026-12-21')
    expect(focusDate('2026-12-31', config, 'odd')).toBe('2026-12-24')
  })
  it('rolls over at Minsk midnight, gives progress and counts down through breaks', () => {
    const at = (time: string) => minskNow(new Date(`2026-12-21T${time}:00+03:00`))
    expect(minskNow(new Date('2026-12-20T21:01:00Z'))).toEqual({ date: '2026-12-21', time: '00:01', minute: 1 })
    expect(nowNext(personal, config, at('07:59'))).toMatchObject({ status: 'next', remaining: 16 })
    expect(nowNext(personal, config, at('08:15'))).toMatchObject({ status: 'active', progress: 0 })
    expect(nowNext(personal, config, at('08:55'))).toMatchObject({ status: 'active', progress: 40 / 85, remaining: 45 })
    expect(nowNext(personal, config, at('09:40'))).toMatchObject({ status: 'next', remaining: 10 })
    expect(nowNext(personal, config, at('21:11')).status).toBe('finished')
  })
  it('checks explicit dates, semester and slot bounds, including conflict on both weeks', () => {
    expect(onDay(personal, '2026-12-21', config)[0]).toEqual(mondaySlot)
    const slot = { ...mondaySlot, phase: 'conflict' as const, bounds: { from: '2026-09-14', to: '2026-09-28' },
      explicitDates: ['2026-09-07', '2026-09-14', '2026-09-21', '2026-10-05'] }
    for (const day of ['2026-09-14', '2026-09-21']) expect(occurs(slot, day, config)).toBe(true)
    for (const day of ['2026-09-07', '2026-09-28', '2026-10-05']) expect(occurs(slot, day, config)).toBe(false)
    expect(occurs(mondaySlot, '2027-01-04', config)).toBe(false)
  })
})
