// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from '../src/App'
import { LessonNotes, LessonSheet } from '../src/Lookup'
import { clockFor, formatRoom } from '../src/lib/agenda'
import type { Profile } from '../src/lib/filters'
import { groupFromKey, profileKey, profileLabel, roomProfile, streamProfile, teacherProfile } from '../src/lib/profiles'
import { DatePicker, Sheet } from '../src/ui'
import { config, data, initialProfile, mondaySlot, sample, snapshot } from './data'

const foreign = data.slots.find(s => s.course !== 1 && s.groupKeys.length)!
const schedule = { ...data, slots: [mondaySlot, foreign, ...data.slots.filter(s => s.weekday === 1 && s.groupKeys.includes('1-12'))] }
vi.mock('../src/useSchedule', () => ({
  useSchedule: () => ({ snapshot: { ...snapshot, schedule } }), useAppUpdate: () => false,
}))

let root: Root
const dialogs = () => [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')]
const top = () => dialogs().at(-1)!
const button = (label: string) => [...top().querySelectorAll('button')].find(b => (b.ariaLabel || b.textContent) === label)!
const click = (el: HTMLElement) => act(() => el.click())
const cancel = () => act(() => { top().dispatchEvent(new Event('cancel', { cancelable: true })) })

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  // jsdom does not implement the native top layer. Chromium tests cover real Escape and focus return.
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  document.body.replaceChildren(document.createElement('div'))
  root = createRoot(document.body.firstElementChild!)
})
afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('temporary schedules', { timeout: 20_000 }, () => {
  for (const [kind, query, label, profile] of [
    ['room', sample.rooms[0], formatRoom(sample.rooms[0]), roomProfile(sample.rooms[0])],
    ['teacher', sample.teachers[0], sample.teachers[0], teacherProfile(sample.teachers[0])],
    ['group', foreign.groupKeys[0], profileLabel(groupFromKey(foreign.groupKeys[0])), groupFromKey(foreign.groupKeys[0])],
    ['stream', data.facets.streams[0], data.facets.streams[0], streamProfile(data.facets.streams[0])],
  ] as const) {
    it(`opens, navigates and bookmarks a ${kind} without switching the dashboard`, () => {
      const home = profileKey(initialProfile.filters)
      history.replaceState(null, '', '?demo=class')
      localStorage.setItem('fpmi:homeKey', JSON.stringify(home))
      localStorage.setItem('fpmi:active', JSON.stringify(initialProfile.filters))
      localStorage.setItem('fpmi:profiles', JSON.stringify([initialProfile]))
      act(() => root.render(<App />))
      const url = location.href, dashboard = document.querySelector('.dashboard')!.innerHTML
      function unchanged() {
        expect(location.href).toBe(url)
        expect(document.querySelector('.dashboard')!.getAttribute('aria-description')).toBe(initialProfile.name)
        expect(document.querySelector('.dashboard')!.innerHTML).toBe(dashboard)
        expect(JSON.parse(localStorage.getItem('fpmi:active')!)).toEqual(initialProfile.filters)
        expect(JSON.parse(localStorage.getItem('fpmi:homeKey')!)).toBe(home)
      }
      const searchTrigger = document.querySelector<HTMLButtonElement>('.masthead > .search-trigger')!
      expect(searchTrigger.textContent).toBe('Поиск по расписанию')
      expect(document.querySelectorAll('.masthead button')).toHaveLength(2)
      click(searchTrigger)
      const search = top().querySelector('input')!
      act(() => {
        search.setRangeText(query)
        search.dispatchEvent(new Event('input', { bubbles: true }))
      })
      click(button(label))
      expect(top().ariaLabel).toBe(profileLabel(profile))
      unchanged()
      click(top().querySelectorAll<HTMLButtonElement>('.day-strip button')[1])
      click(button('Сохранить'))
      expect(button('Сохранено').getAttribute('aria-disabled')).toBe('true')
      click(button('Сохранено'))
      const items: Profile[] = JSON.parse(localStorage.getItem('fpmi:profiles')!)
      expect(items.map(p => p.filters)).toEqual([profile, initialProfile.filters])
      unchanged()
      click(button('Назад'))
      expect(top().ariaLabel).toBe('Поиск')
      expect(top().querySelector('input')!.value).toBe(query)
      cancel()
      expect(dialogs()).toHaveLength(0)
      unchanged()
    })
  }
})

it('keeps draft keyboard movement and Escape cancellation inside the calendar', () => {
  const close = vi.fn(), change = vi.fn()
  act(() => root.render(<Sheet title="Вся неделя" close={close}>
    <DatePicker label="Дата" day="2026-12-01" today="2026-12-22" config={config} change={change} />
  </Sheet>))
  const parent = top(), trigger = button('Дата')
  click(trigger)
  expect(top().ariaLabel).toBe('Дата')
  expect(top().getAttribute('aria-modal')).toBe('true')
  expect(button('Следующий месяц').disabled).toBe(true)
  expect(button('1 января 2027').disabled).toBe(true)
  expect(button('1 декабря 2026').getAttribute('aria-pressed')).toBe('true')
  expect(button('22 декабря 2026').getAttribute('aria-current')).toBe('date')
  act(() => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true })) })
  expect(document.activeElement).toBe(button('30 ноября 2026'))
  expect(top().querySelector('h2')!.textContent).toBe('Ноябрь 2026')
  cancel() // Native dialog cancel event from Escape or system Back.
  expect(dialogs()).toEqual([parent]); expect(change).not.toHaveBeenCalled()
  click(trigger); click(button('22 декабря 2026'))
  expect(change).toHaveBeenCalledExactlyOnceWith('2026-12-22')
  expect(dialogs()).toEqual([parent]); expect(close).not.toHaveBeenCalled()
})

it('does not suggest today outside the semester and clamps an old selection on open', () => {
  const change = vi.fn()
  act(() => root.render(<DatePicker label="Дата" day="2026-08-28" today="2026-08-31" config={config} change={change} />))
  click(document.querySelector('.date-picker')!)
  expect(document.activeElement).toBe(button('1 сентября 2026'))
  expect(button('31 августа 2026').disabled).toBe(true)
  expect(button('Предыдущий месяц').disabled).toBe(true)
  expect(top().querySelector('[aria-current]')).toBeNull()
  expect(top().textContent).not.toContain('Сегодня')
  click(button('Закрыть'))
  expect(change).not.toHaveBeenCalled()
})

it('reserves warnings for actual anomalies across the entire published schedule', () => {
  const codes = ['dates-ambiguous', 'bounds-ambiguous', 'kind-conflict', 'phase-conflict', 'time-unknown']
  const anomalies = data.slots.filter(s => s.ambiguities.some(c => codes.includes(c)))
  const lists = data.slots.filter(s => s.explicitDates.length)
  const html = renderToStaticMarkup(<>{data.slots.map(slot => <LessonNotes key={slot.id} slot={slot} />)}</>)
  expect(html.match(/<details/g) ?? []).toHaveLength(anomalies.length)
  expect(html.match(/Только:/g) ?? []).toHaveLength(lists.length)
  expect(html).not.toMatch(/kind-unknown|phase-unknown|Тип занятия не указан|Неделя не отмечена/)
})

it('hides missing classification noise, keeps explicit dates and genuine conflicts visible', () => {
  function render(ambiguities: string[], explicitDates: string[] = []) {
    const slot = { ...mondaySlot, ambiguities: ['kind-unknown', 'phase-unknown', ...ambiguities], phaseInferred: true, explicitDates }
    act(() => root.render(<LessonSheet slot={slot} data={data} day="2026-12-21" now={clockFor('class', data)} close={vi.fn()} preview={vi.fn()} />))
    expect(top().textContent).not.toMatch(/Тип занятия не указан|Неделя не отмечена/)
    return top().querySelector('details[open]')?.textContent
  }
  expect(render([])).toBeUndefined()
  expect(top().textContent).not.toContain('Примечания')
  expect(render(['dates-ambiguous'], ['2026-12-07', '2026-12-21'])).toMatch(/Примечания.*7 декабря, 21 декабря.*Даты требуют уточнения/)
  expect(render(['bounds-ambiguous'])).toContain('Период занятий требует уточнения')
  expect(render(['phase-conflict', 'kind-conflict', 'time-unknown'])).toMatch(/Уточнить неделю.*несколько типов.*Время не распознано/)
  expect(render([], ['2026-12-21'])).toBeUndefined()
  expect(top().querySelector('section[aria-label="Примечания"]')?.textContent).toBe('Только: 21 декабря')
})
