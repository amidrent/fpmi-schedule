import type { Bell, Schedule, Semester, Slot, Week } from './model'
import { addDays, effective, knownTime, matchesPhase, minutes, monday, occurs, parity, weekday } from './time'

export type Target = `g:${string}` | `t:${string}`
export type Period = { week: Week; weekday: number } | { date: string }
export const groupTarget = (key: string): Target => `g:${key}`
export const teacherTarget = (name: string): Target => `t:${name}`
export function groupLabel(key: string) {
  const [course, group, sub = ''] = key.split('-')
  return `${course} курс, ${group}${sub}`
}
export const targetLabel = (t: Target) => t.startsWith('g:') ? groupLabel(t.slice(2)) : t.slice(2)
export function groupKeys(data: Schedule) {
  const keys = new Set<string>()
  for (const slot of data.slots) for (const key of slot.groupKeys) {
    const [course, group] = key.split('-')
    keys.add(`${course}-${group}`)
    keys.add(key)
  }
  return [...keys].sort((a, b) => a.localeCompare(b, 'ru', { numeric: true }))
}
export function targets(data: Schedule): Target[] {
  return [...groupKeys(data).map(groupTarget), ...data.facets.teachers.map(teacherTarget)]
}
export function groupOverlap(a: string, b: string) {
  const [ac, ag, as] = a.split('-'), [bc, bg, bs] = b.split('-')
  return ac === bc && ag === bg && (!as || !bs || as === bs)
}
export function occupiedBy(s: Slot, t: Target) {
  return t.startsWith('g:') ? s.groupKeys.some(g => groupOverlap(g, t.slice(2))) : s.teachers.includes(t.slice(2))
}
export function overlaps(s: Slot, bell: Bell) {
  const time = effective(s)
  return !knownTime(time) || (minutes(time.start) < minutes(bell.end) && minutes(time.end) > minutes(bell.start))
}
export function inPeriod(slot: Slot, period: Period, config: Semester) {
  if ('date' in period) return occurs(slot, period.date, config)
  // A regular window must stay free across both sets of lessons, not just one of them.
  if (!matchesPhase(slot.phase, period.week)) return false
  if (slot.explicitDates.length) return slot.explicitDates.some(date => weekday(date) === period.weekday
    && occurs(slot, date, config) && (period.week === 'all' || parity(date, config) === period.week))
  return slot.weekday === period.weekday
}
// Search results have no occurrence date. Prefer the displayed week, then the next or last actual occurrence.
export function lessonPeriod(data: Schedule, date: string, slot: Slot) {
  const config = data.semesterConfig
  const matches = (day: string) => inPeriod(slot, { date: day }, config)
  function occurrence() {
    if (matches(date)) return date
    const start = monday(date)
    for (let day = start; day <= config.semesterEnd; day = addDays(day, 1)) if (matches(day)) return day
    for (let day = addDays(start, -1); day >= config.semesterStart; day = addDays(day, -1)) if (matches(day)) return day
    return date
  }
  const bell = data.bells.find(b => b.start === effective(slot).start)
    ?? data.bells.find(b => b.start === slot.start && overlaps(slot, b)) ?? data.bells.find(b => overlaps(slot, b))
  return { day: occurrence(), pair: bell?.pair ?? 1 }
}
export function freeWindows(data: Schedule, selected: Target[], period: Period) {
  if (new Set(selected).size < 2) return []
  const busy = data.slots.filter(slot => inPeriod(slot, period, data.semesterConfig) && selected.some(t => occupiedBy(slot, t)))
  return data.bells.filter(bell => !busy.some(slot => overlaps(slot, bell)))
}
export function freeRooms(data: Schedule, period: Period, bell: Bell) {
  // Never use a profile-filtered timetable here, including when opened from a lesson.
  const busy = new Set(data.slots.filter(s => overlaps(s, bell) && inPeriod(s, period, data.semesterConfig)).flatMap(s => s.rooms))
  const available: Record<string, string[]> = {}
  for (const room of data.facets.rooms) {
    if (busy.has(room)) continue
    const [building, number] = room.split(' ')
    ;(available[building] ??= []).push(number)
  }
  return available
}
