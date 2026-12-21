import type { Schedule, Slot, Week } from './model'
import { isCapacitor, saveCalendar } from './native'
import { addDays, effective, knownTime, limits, matchesPhase, parity, weekday } from './time'

const CRLF = '\r\n'
const encoder = new TextEncoder()

/** The continuation space counts toward the 75-octet limit (RFC 5545 §3.1). */
export function fold(line: string): string {
  let result = '', width = 0
  for (const char of line) {
    const size = encoder.encode(char).byteLength
    if (width + size > 75) {
      result += CRLF + ' '
      width = 1
    }
    width += size
    result += char
  }
  return result
}
const text = (s: string) => s.replaceAll('\\', '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/([,;])/g, '\\$1')
const compact = (date: string) => date.replaceAll('-', '')
const local = (date: string, clock: string) => `${compact(date)}T${clock.replace(':', '')}00`

export function calendar(data: Schedule, slots: Slot[], week: Week = 'all') {
  const config = data.semesterConfig
  const stamp = new Date(data.generatedAt).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//FPMI Schedule//BSU Timetable 1//RU', 'CALSCALE:GREGORIAN',
    'BEGIN:VTIMEZONE', 'TZID:Europe/Minsk', 'BEGIN:STANDARD', 'DTSTART:19700101T000000',
    'TZOFFSETFROM:+0300', 'TZOFFSETTO:+0300', 'TZNAME:+03', 'END:STANDARD', 'END:VTIMEZONE',
  ]
  let skipped = 0, events = 0
  for (const slot of slots) {
    if (!matchesPhase(slot.phase, week)) continue
    const { from, to } = limits(slot, config)
    if (from > to) continue
    const time = effective(slot)
    if (!knownTime(time) || slot.phase === 'conflict' || slot.ambiguities.some(c =>
      c === 'bounds-ambiguous' || c === 'dates-ambiguous')) {
      skipped++
      continue
    }
    const { start, end } = time
    const phase = slot.phase === 'every' ? week : slot.phase
    const fits = (date: string) => phase === 'all' || phase === parity(date, config)
    const emit = (date: string, recurring: boolean) => {
      const suffix = recurring ? '' : `-${compact(date)}`
      const description = [slot.teachers.join(', '), `Группы: ${slot.groupKeys.join(', ')}`].join('\n')
      lines.push('BEGIN:VEVENT', `UID:${config.year}-${config.term}-${slot.id}${suffix}@fpmi-schedule`,
        `DTSTAMP:${stamp}`, `DTSTART;TZID=Europe/Minsk:${local(date, start)}`,
        `DTEND;TZID=Europe/Minsk:${local(date, end)}`, `SUMMARY:${text(slot.discipline)}`,
        `DESCRIPTION:${text(description)}`, `LOCATION:${text(slot.roomRaw ?? '')}`)
      if (recurring) lines.push(`RRULE:FREQ=WEEKLY;INTERVAL=${phase === 'all' ? 1 : 2};UNTIL=${compact(to)}T235959Z`)
      lines.push('END:VEVENT')
      events++
    }
    if (slot.explicitDates.length) {
      for (const date of slot.explicitDates) if (date >= from && date <= to && fits(date)) emit(date, false)
    } else {
      let first = addDays(from, (slot.weekday - weekday(from) + 7) % 7)
      if (!fits(first)) first = addDays(first, 7)
      if (first <= to) emit(first, true)
    }
  }
  lines.push('END:VCALENDAR')
  return { ics: lines.map(fold).join(CRLF) + CRLF, skipped, events }
}

export async function downloadCalendar(ics: string) {
  if (isCapacitor()) return saveCalendar(ics)
  const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'fpmi.ics'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}
