import type { Interval, Parity, Phase, Semester, Slot, Week } from './model'

export const days = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс']
export const longDays = ['Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье']
const DAY = 86_400_000
const dateMs = (date: string) => Date.parse(`${date}T00:00Z`)
export const addDays = (date: string, n: number) => new Date(dateMs(date) + n * DAY).toISOString().slice(0, 10)
export const weekday = (date: string) => new Date(dateMs(date)).getUTCDay() || 7
export const monday = (date: string) => addDays(date, 1 - weekday(date))
export const validDate = (value: string | null): value is string => !!value && /^\d{4}-\d\d-\d\d$/.test(value)
  && Number.isFinite(dateMs(value)) && addDays(value, 0) === value
export const dayLabel = (date: string, month: 'short' | 'long' = 'long') =>
  new Date(dateMs(date)).toLocaleDateString('ru-RU', { timeZone: 'UTC', day: 'numeric', month }).replace(/\.$/, '')

// The timetable uses Minsk civil dates, never the device time zone or ISO week number.
const clock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Minsk', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
export function minskNow(instant = new Date()) {
  const [date, time] = clock.format(instant).split(' ')
  return { date, time, minute: minutes(time) }
}
export function parity(date: string, config: Semester): Parity {
  const offset = Math.floor((dateMs(date) - dateMs(config.evenWeekStart)) / (7 * DAY))
  return offset % 2 === 0 ? 'even' : 'odd'
}
export const matchesPhase = (phase: Phase, week: Week) => week === 'all' || phase === 'every'
  || phase === 'conflict' || phase === week
export const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3))
export const effective = (slot: Slot) => slot.altTime ?? slot
export const knownTime = (time: Interval): time is { start: string; end: string } =>
  !!time.start && !!time.end && time.start < time.end
export const timeLabel = ({ start, end }: Interval) => start ? `${start}${end ? `–${end}` : '–?'}` : 'Время уточняется'
export const byTime = (a: Slot, b: Slot) => (effective(a).start ?? '99').localeCompare(effective(b).start ?? '99')
  || a.course - b.course || a.discipline.localeCompare(b.discipline, 'ru') || a.id.localeCompare(b.id)

export function limits(slot: Slot, config: Semester) {
  const { from, to } = slot.bounds
  return {
    from: from && from > config.semesterStart ? from : config.semesterStart,
    to: to && to < config.semesterEnd ? to : config.semesterEnd,
  }
}
export function occurs(slot: Slot, date: string, config: Semester): boolean {
  const { from, to } = limits(slot, config)
  if (date < from || date > to || !matchesPhase(slot.phase, parity(date, config))) return false
  return slot.explicitDates.length ? slot.explicitDates.includes(date) : slot.weekday === weekday(date)
}
export const onDay = (slots: Slot[], date: string, config: Semester) =>
  slots.filter(s => occurs(s, date, config)).sort(byTime)

export function inTerm(date: string, config: Semester) {
  return date >= config.semesterStart && date <= config.semesterEnd
}
export function focusDate(date: string, config: Semester, week: Week = 'all') {
  let next = date < config.semesterStart ? config.semesterStart : date > config.semesterEnd ? config.semesterEnd : date
  if (weekday(next) === 7) next = addDays(next, next < config.semesterEnd ? 1 : -1)
  if (week !== 'all' && parity(next, config) !== week) {
    next = addDays(next, addDays(next, 7) <= config.semesterEnd ? 7 : -7)
  }
  return next
}
export function nowNext(slots: Slot[], config: Semester, now = minskNow()) {
  for (const slot of onDay(slots, now.date, config)) {
    const interval = effective(slot)
    if (!knownTime(interval)) continue
    const start = minutes(interval.start), end = minutes(interval.end)
    if (now.minute < start) return { status: 'next', slot, remaining: start - now.minute } as const
    if (now.minute < end) return {
      status: 'active', slot, remaining: end - now.minute, progress: (now.minute - start) / (end - start),
    } as const
  }
  return { status: 'finished' } as const
}
