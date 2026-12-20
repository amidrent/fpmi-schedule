// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { describe, expect, it, vi } from 'vitest'
import capability from '../../src-tauri/capabilities/default.json'
import { SessionSheet } from '../src/SessionSheet'
import session from '../src/data/session.json'
import { validDate } from '../src/lib/time'

const { periods, sources, events, peNote } = session
const sheets = [['RU-1', '1822285538'], ['RU-2', '1558323765'], ['EN-2', '291832291']] as const
const calendars = [sources['g1.pdf'], sources['g2.pdf'], sources['g3.pdf']]
const publication = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vTJxeoi1MIc6K4IIMNcLK-H6kGijd2cY9xOFUBVFMovFuDvp-heyTwbSCTrm8G7njkFTH_gWYaIiN24/pubhtml'

describe('winter session snapshot', () => {
  it('keeps the three winter windows separate from spring and from dated events', () => {
    expect(session).toMatchObject({ schemaVersion: 1, checkedAt: '2026-12-20', academicYear: '2026-2027', term: 'autumn', timeZone: 'Europe/Minsk' })
    expect(periods.map(p => [p.source, p.courses, p.from, p.to])).toEqual([
      ['g1.pdf', [1, 2, 3, 4], '2027-01-04', '2027-01-23'],
      ['g2.pdf', [1, 2], '2026-12-28', '2027-01-23'],
      ['g3.pdf', [2], '2027-01-04', '2027-01-16'],
    ])
    for (const p of periods) {
      expect(validDate(p.from) && validDate(p.to) && p.from <= p.to).toBe(true)
      expect(p.springNote).toContain(p.language === 'en' ? 'Сроки весенней сессии не указаны' : 'с 7 июня по 3 июля 2027')
    }
    expect(peNote).toMatchObject({ status: 'partial', course: 3, streams: [1, 3], date: '2026-12-28', start: '11:15', end: null, teachers: null })
  })

  it('allows only faculty calendars and the three linked sheets, including in the Tauri opener', () => {
    const urls = Object.values(sources)
    expect(urls).toHaveLength(7)
    expect(sources.timetable).toBe('https://fpmi.bsu.by/timetable')
    for (const url of urls) expect(['https://fpmi.bsu.by', 'https://docs.google.com']).toContain(new URL(url).origin)
    for (const [key, gid] of sheets) expect(sources[key]).toBe(`${publication}?gid=${gid}&single=true`)
    const pdf = ['общ. высш', 'угл. высш', 'угл. высш. англ']
    expect(calendars.map(decodeURIComponent)).toEqual(
      pdf.map(name => `https://fpmi.bsu.by/sites/default/files/docs/График ОП   2026-2027 ФПМИ_${name}.pdf`))
    expect(JSON.stringify(session)).not.toMatch(/813088926|2023-2024|2063947036|2005374350|1339764806|2020592307|2PACX-1vQm7tJiz/)
    const allowed = capability.permissions.find(p => p.identifier === 'opener:allow-open-url')!.allow.map(a => a.url)
    // The plugin uses glob::Pattern, where a bare question mark would match any character.
    expect(allowed.filter(url => /^https:\/\/(fpmi\.bsu\.by|docs\.google\.com)\//.test(url)).sort())
      .toEqual(urls.map(url => url.replace('?', '[?]')).sort())
  })

  it('contains only the nine explicit RU-1 cells in chronological order, never RU-2 subject suffixes', () => {
    expect(events.map(e => [e.cell, e.date, e.start, e.end, e.profile, e.roomRaw])).toEqual([
      ['S59', '2026-12-18', '18:10', '19:35', 'ИС', 'кафедра'],
      ['T10', '2026-12-21', '16:25', '17:50', 'ИС', 'кафедра'],
      ['T7', '2026-12-21', '19:45', '21:10', 'КАД', 'а. 138'],
      ['T23', '2026-12-22', '18:10', '19:35', 'ИС', 'кафедра'],
      ['T18', '2026-12-22', '19:45', '21:10', 'КАД', null],
      ['T32', '2026-12-23', '19:45', '21:10', 'КАД', 'кафедра'],
      ['T38', '2026-12-23', '19:45', '21:10', 'ИС', 'кафедра'],
      ['T42', '2026-12-24', '16:25', '17:50', 'КАД', 'кафедра'],
      ['T49', '2026-12-24', '18:10', '19:35', 'ИС', 'кафедра'],
    ])
    expect(events[0].subject).toBe('Нейроносетевая обработка данных') // Spelling in S59.
    expect(events[3].subject).toBe(events[4].subject)
    for (const event of events) {
      expect(event).toMatchObject({ type: 'credit', level: 'master', course: 1, language: 'ru', source: 'RU-1',
        status: 'confirmed', dateBasis: 'week-and-weekday', timeBasis: 'row', teachers: null })
      expect(validDate(event.date) && event.start < event.end).toBe(true)
      expect(event.subject.trim()).not.toBe('')
    }
    expect(JSON.stringify(events)).not.toMatch(/rrule|\(экз\)|\(зачет\)/i)
  })
})

it('switches the session, credits and safe sources together without retaining another level’s events', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  const host = document.createElement('div')
  const root = createRoot(host)
  try {
    act(() => root.render(createElement(SessionSheet, { close: vi.fn() })))
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('[aria-pressed]')]
    expect(buttons.map(b => b.textContent)).toEqual(['Бакалавриат', 'Магистратура RU', 'Магистратура EN'])
    const windows = ['4 — 23 января 2027', '28 декабря 2026 — 23 января 2027', '4 — 16 января 2027']
    for (const i of [0, 1, 2, 0]) {
      act(() => buttons[i].click())
      expect(host.querySelector('[aria-pressed=true]')).toBe(buttons[i])
      expect(host.textContent).toContain(windows[i])
      expect(host.textContent).toContain('Полное расписание экзаменов ещё не опубликовано')
      expect(host.textContent).toContain(periods[i].springNote)
      expect(host.textContent).toContain('Проверено 20 декабря 2026')
      expect(host.textContent).not.toMatch(/[·→]|лифт|брониров/iu)
      expect(host.textContent?.includes('Зачёт по физкультуре')).toBe(i === 0)
      if (i === 0) {
        expect(host.textContent).toContain('28 декабря 2026 в 11:15')
        expect(host.textContent).toContain('Время окончания и преподаватель не указаны')
      }
      const rows = host.querySelectorAll('li')
      expect(rows).toHaveLength(i === 1 ? 9 : 0)
      rows.forEach((row, n) => {
        const e = events[n]
        expect(row.querySelector('time')?.dateTime).toBe(e.date)
        for (const text of [e.subject, e.profile, `${e.start}–${e.end}`, e.roomRaw ?? 'место не указано']) expect(row.textContent).toContain(text)
      })
      const links = [...host.querySelectorAll('a')]
      const schedules = i === 0 ? [] : sheets.map(([key]) => sources[key])
      expect(links.map(a => a.href)).toEqual([...schedules, calendars[i], sources.timetable])
      expect(links.every(a => a.target === '_blank' && a.rel === 'noreferrer')).toBe(true)
    }
  } finally {
    act(() => root.unmount())
    vi.unstubAllGlobals()
  }
})
