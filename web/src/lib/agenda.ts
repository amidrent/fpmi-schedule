import { kinds, type Bell, type Schedule, type Semester, type Slot, type Week } from './model'
import { addDays, effective, inTerm, knownTime, minskNow, minutes, monday, nowNext, onDay, parity, weekday } from './time'

export const timeModes = [
  ['real', 'Реальное'], ['class', 'Демо: пара'], ['break', 'Демо: перемена'], ['weekend', 'Демо: выходной'],
] as const
export type TimeMode = typeof timeModes[number][0]
export type Clock = ReturnType<typeof minskNow>

// Shift only the clock, never the teaching assignments, for reproducible previews.
export function clockFor(mode: TimeMode, data: Schedule): Clock {
  if (mode === 'real') return minskNow()
  const end = data.semesterConfig.semesterEnd
  const day = addDays(monday(end), weekday(end) < 6 ? -7 : 0)
  const date = mode === 'weekend' ? addDays(day, -1) : day
  const minute = minutes(data.bells[1].end) - (mode === 'class' ? 50 : 0)
  return { date, minute, time: hhmm(minute) }
}

const hhmm = (minute: number) => [Math.floor(minute / 60), minute % 60].map(n => String(n).padStart(2, '0')).join(':')
// A room can be free between bells even if occupied in both adjacent pairs.
export const thisMinute = (now: Clock): Bell => ({ pair: 0, start: now.time, end: hhmm(now.minute + 1) })

const subjects: Record<string, string> = {
  'МА': 'Математический анализ', 'АГ': 'Аналитическая геометрия', 'АиТЧ': 'Алгебра и теория чисел',
  'ДМиМЛ': 'Дискретная математика и логика', 'ОиМП': 'Основы и методологии программирования',
  'Англ. Яз': 'Английский язык', 'Англ.Яз': 'Английский язык', 'ИБГ': 'История белорусской государственности',
  'АиСД': 'Алгоритмы и структуры данных', 'ДУ': 'Дифференциальные уравнения', 'МВ': 'Методы вычислений',
  'ОС': 'Операционные системы', 'ЧМ': 'Численные методы', 'ФА': 'Функциональный анализ',
}
export const subject = (name: string) => subjects[name] ?? name
export const widgetSubject = (name: string) => subject(name).replace('математика и математическая логика', 'математика и логика')
export function lessonMeta(slot: Slot, viewedTeacher?: string) {
  const teachers = slot.teachers.filter(t => t !== viewedTeacher).join(', ')
  const kind = slot.kind === 'other' ? '' : kinds[slot.kind]
  if (!teachers || !kind) return teachers || kind
  return `${teachers}, ${slot.kind === 'ksr' ? kind : kind.toLowerCase()}`
}
export function groupSummary(slot: Slot) {
  const groups = slot.groupKeys.map(key => key.split('-').slice(1).join(''))
  return `${slot.course} курс, ${groups.length === 1 ? 'группа' : 'группы'} ${groups.join(', ')}`
}
export const MAIN_BUILDING = 'ГК'
const KNOWN_BUILDINGS = new Set(['ГК', 'ГФ', 'ММФ', 'ФМО', 'ФизФ', 'ХФ', 'ЮФ', 'ФФСН', 'Спорт', 'Онлайн'])
export const buildingSuffix = (building: string) =>
  !building || building === MAIN_BUILDING || building === 'Другое' ? '' : building
export function formatRoom(room: string) {
  const match = room.match(/^(\S+)\s+(\S+)$/)
  if (!match || !KNOWN_BUILDINGS.has(match[1])) return room
  const suffix = buildingSuffix(match[1])
  return suffix ? `${match[2]} ${suffix}` : match[2]
}
export function roomLabel(slot: Slot) {
  if (slot.rooms.length === 1 && slot.roomNumber) {
    const suffix = buildingSuffix(slot.building)
    return suffix ? `${slot.roomNumber} ${suffix}` : slot.roomNumber
  }
  return slot.roomRaw || 'Аудитория не указана'
}

export const numberLabel = (n: number, one: string, few: string, many: string) =>
  `${n} ${n % 100 >= 11 && n % 100 <= 14 ? many : n % 10 === 1 ? one : n % 10 >= 2 && n % 10 <= 4 ? few : many}`
export const lessonCount = (n: number) => numberLabel(n, 'пара', 'пары', 'пар')

export interface Gap { start: string; minutes: number; beforeId: string }
// Input is the sorted output of onDay. Parallel classes must not manufacture a gap.
export function daySummary(lessons: Slot[]) {
  let end = ''
  const gaps: Gap[] = []
  const buildings = new Set<string>()
  for (const slot of lessons) {
    for (const room of slot.rooms) buildings.add(room.split(' ')[0])
    const time = effective(slot)
    if (!knownTime(time)) continue
    const length = end ? minutes(time.start) - minutes(end) : 0
    if (length >= 20) gaps.push({ start: end, minutes: length, beforeId: slot.id })
    if (time.end > end) end = time.end
  }
  const longest = gaps.reduce<Gap | undefined>((max, gap) => !max || gap.minutes > max.minutes ? gap : max, undefined)
  const campuses = [...buildings]
  return {
    gaps, longest, end,
    label: lessons.length ? [lessonCount(lessons.length), end && `до ${end}`].filter(Boolean).join(', ') : 'Нет пар',
    campus: campuses.length ? `${numberLabel(campuses.length, 'корпус', 'корпуса', 'корпусов')}: ${campuses.join(', ')}` : '',
  }
}

export function followingLesson(current: Slot, lessons: Slot[]) {
  const { end } = effective(current)
  return lessons.find(s => {
    const time = effective(s)
    return end && knownTime(time) && time.start >= end
  })
}
export function handoff(current: Slot, lessons: Slot[]) {
  const next = followingLesson(current, lessons)
  if (!next) return 'Последняя пара сегодня'
  const time = effective(next).start
  const same = current.rooms.length === 1 && next.rooms.length === 1 && current.rooms[0] === next.rooms[0]
  if (same) return `Следующая пара в ${time} в той же аудитории.`
  if (current.rooms.length && next.rooms.length && current.building !== next.building) {
    return `К ${time} нужно перейти из ${current.building} в ${next.building}.`
  }
  return `Дальше в ${time} — ${subject(next.discipline)}${next.roomNumber ? `, ${roomLabel(next)}` : ''}.`
}

export function liveMetric(slots: Slot[], config: Semester, now: Clock, week: Week) {
  const accepts = (date: string) => week === 'all' || parity(date, config) === week
  const today = accepts(now.date) ? onDay(slots, now.date, config) : []
  const state = nowNext(today, config, now)
  if (state.status === 'active') {
    return { slot: state.slot, kind: 'live', progress: state.progress, value: `${state.remaining}м`,
      description: `Идёт пара, осталось ${state.remaining} мин` } as const
  }
  if (state.status === 'next') {
    const previousEnd = Math.max(...today.map(s => {
      const time = effective(s)
      return knownTime(time) && minutes(time.end) <= now.minute ? minutes(time.end) : -1
    }))
    if (previousEnd >= 0) {
      return { slot: state.slot, kind: 'break', progress: state.remaining / (now.minute - previousEnd + state.remaining),
        value: `${state.remaining}м`, description: `Перерыв, до пары ${state.remaining} мин` } as const
    }
    return { slot: state.slot, kind: 'next', progress: 0, value: effective(state.slot).start!,
      description: 'Следующая пара' } as const
  }
  const description = !inTerm(now.date, config) ? 'Сегодня вне семестра' : today.length ? 'Пары на сегодня закончились'
    : weekday(now.date) === 7 ? 'Сегодня выходной' : 'Сегодня без пар'
  for (let date = now.date < config.semesterStart ? config.semesterStart : addDays(now.date, 1);
    slots.length && date <= config.semesterEnd; date = addDays(date, 1)) {
    if (!accepts(date)) continue
    const slot = onDay(slots, date, config).find(s => knownTime(effective(s)))
    if (slot) return { slot, kind: 'next', progress: 0, value: effective(slot).start!, description, date } as const
  }
  return { slot: undefined, kind: 'next', progress: 0, value: '—', description } as const
}
