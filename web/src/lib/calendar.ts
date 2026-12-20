import type { Semester } from './model'
import { addDays, monday, weekday } from './time'

export function clampDate(day: string, { semesterStart, semesterEnd }: Semester) {
  return day < semesterStart ? semesterStart : day > semesterEnd ? semesterEnd : day
}

const firstDay = (day: string) => `${day.slice(0, 7)}-01`
const monthEnd = (day: string) => addDays(firstDay(addDays(firstDay(day), 32)), -1)

export function monthDays(day: string) {
  const start = monday(firstDay(day))
  const last = addDays(monday(monthEnd(day)), 6)
  const cells: string[] = []
  for (let date = start; date <= last; date = addDays(date, 1)) cells.push(date)
  return cells
}

export function shiftMonth(day: string, step: -1 | 1, config: Semester) {
  const start = firstDay(addDays(firstDay(day), step === 1 ? 32 : -1))
  const end = monthEnd(start)
  const target = start.slice(0, 8) + day.slice(-2)
  return clampDate(target > end ? end : target, config)
}

export function moveDay(day: string, key: string, config: Semester) {
  const steps: Record<string, number> = {
    ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: 1 - weekday(day), End: 7 - weekday(day),
  }
  if (Object.hasOwn(steps, key)) return clampDate(addDays(day, steps[key]), config)
}
