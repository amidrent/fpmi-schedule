import { describe, expect, it } from 'vitest'
import { clockFor, daySummary, formatRoom, handoff, liveMetric, roomLabel, subject, thisMinute } from '../src/lib/agenda'
import { blank, filterTitle, initialProfile } from '../src/lib/filters'
import { filterStats, groupProfile, pin, profileKey, profileLabel, subjectChoices, teacherProfile, validProfiles } from '../src/lib/profiles'
import { minskNow } from '../src/lib/time'
import { config, data, mondaySlot } from './data'

function lesson(id: string, start: string, end: string, room = 'ГК 440') {
  const [building, roomNumber] = room.split(' ')
  return { ...mondaySlot, id, start, end, building, roomNumber, rooms: [room], discipline: 'МА' }
}
const first = lesson('one', '08:15', '09:40')
const second = lesson('two', '09:50', '11:15')
const third = lesson('three', '11:35', '13:00', 'ФМО 1013')
const lessons = [first, second, third]
const clock = (time: string) => minskNow(new Date(`2026-12-21T${time}:00+03:00`))

describe('widget metrics', () => {
  it('counts a 20 minute break but not a 10 minute handoff', () => {
    expect(daySummary(lessons)).toMatchObject({
      label: '3 пары, до 13:00', campus: '2 корпуса: ГК, ФМО',
      gaps: [{ beforeId: third.id, start: '11:15', minutes: 20 }],
    })
    expect(daySummary([])).toMatchObject({ gaps: [], label: 'Нет пар', campus: '' })
  })
  it('merges overlapping occupied intervals, including alternate times', () => {
    const parallel = { ...second, altTime: { start: '09:55', end: '10:20' } }
    const result = daySummary([first, second, parallel, third])
    expect(result.longest?.minutes).toBe(20)
    expect(daySummary([first, { ...second, altTime: { start: '09:45', end: '11:20' } }, third]).gaps).toEqual([])
  })
  it('uses room identity, building transitions and actual last class', () => {
    expect(handoff(first, lessons)).toBe('Следующая пара в 09:50 в той же аудитории.')
    expect(handoff(second, lessons)).toContain('перейти из ГК в ФМО')
    expect(handoff(third, lessons)).toBe('Последняя пара сегодня')
    expect(handoff({ ...first, rooms: [] }, lessons)).not.toContain('той же аудитории')
    expect(subject('МА')).toBe('Математический анализ')
    expect(roomLabel(first)).toBe('440')
    expect(roomLabel(third)).toBe('1013 ФМО')
    expect(roomLabel({ ...first, rooms: ['ГК 436', 'ГФ 105'], roomRaw: '105 ГФ / 436' })).toBe('105 ГФ / 436')
    expect(formatRoom('ГК 126')).toBe('126')
    expect(formatRoom('ФМО 1008')).toBe('1008 ФМО')
    expect(formatRoom('Дзержинского 5, 1,4эт')).toBe('Дзержинского 5, 1,4эт')
    expect(filterTitle({ ...blank(), r: ['ГК 126'] })).toBe('Ауд. 126')
    expect(filterTitle({ ...blank(), r: ['ФМО 1008'] })).toBe('Ауд. 1008 ФМО')
    expect(filterTitle({ ...blank(), r: ['Дзержинского 5, 1,4эт'] })).toBe('Ауд. Дзержинского 5, 1,4эт')
  })
  it('uses the same intervals for the real and demo clocks, including exact boundaries', () => {
    const at = (time: string) => liveMetric(lessons, config, clock(time), 'all')
    expect(at('07:10')).toMatchObject({ kind: 'next', value: '08:15' })
    expect(at('09:40')).toMatchObject({ kind: 'break', value: '10м', progress: 1 })
    expect(at('09:45')).toMatchObject({ kind: 'break', value: '5м', progress: .5 })
    expect(at('09:50')).toMatchObject({ kind: 'live', value: '85м', progress: 0 })
    expect(liveMetric(lessons, config, clockFor('class', data), 'all')).toMatchObject({ kind: 'live', value: '50м' })
    expect(clockFor('break', data)).toEqual(clock('11:15'))
    expect(liveMetric(lessons, config, clockFor('weekend', data), 'all')).toMatchObject({ kind: 'next', description: 'Сегодня выходной' })
    expect(thisMinute(clock('23:59'))).toMatchObject({ start: '23:59', end: '24:00' })
  })
  it('does not count an off-week class as live or project past semester end', () => {
    expect(liveMetric(lessons, config, clock('10:00'), 'even').kind).not.toBe('live')
    expect(liveMetric(lessons, { ...config, semesterEnd: '2026-12-21' }, clock('13:00'), 'all').slot).toBeUndefined()
  })
})

describe('profile shortcuts', () => {
  it('pins by filters, not by display name, and validates stored profiles', () => {
    const teacher = teacherProfile(data.facets.teachers[0])
    const items = pin(pin([initialProfile], teacher, 'Профиль'), teacher, 'Семинар')
    expect(items).toHaveLength(2)
    expect(items[0].name).toBe('Семинар')
    expect(validProfiles(items)).toBe(true)
    expect(validProfiles([{ name: 'Группа', filters: { c: '1' } }])).toBe(false)
    expect(validProfiles(null)).toBe(false)
    expect(profileLabel(groupProfile('1', '12', 'А'))).toBe(initialProfile.name)
    expect(profileLabel(teacher)).toBe(data.facets.teachers[0])
    expect(profileKey(blank())).not.toBe('')
    expect(profileKey({ ...blank(), g: ['1', '2'] })).toEqual(profileKey({ ...blank(), g: ['2', '1'] }))
  })
  it('consolidates abbreviations without losing the original subject keys', () => {
    const subjects = ['МА', 'Математический анализ', 'АГ']
    expect(subjectChoices(subjects)).toEqual([['Аналитическая геометрия', ['АГ']], ['Математический анализ', subjects.slice(0, 2)]])
    expect(filterStats({ ...blank(), a: ['АГ'] }, subjects).hidden).toBe(1)
  })
  it('does not count selecting a profile as a hidden subject or active filter', () => {
    const subjects = ['МА', 'АГ', 'АиТЧ']
    expect(filterStats(initialProfile.filters, subjects)).toEqual({ hidden: 0, count: 0 })
    expect(filterStats({ ...blank(), a: ['МА'], k: ['lecture'] }, subjects)).toEqual({ hidden: 2, count: 3 })
  })
})
