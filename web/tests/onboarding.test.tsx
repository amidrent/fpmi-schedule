// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { App } from '../src/App'
import { blank } from '../src/lib/filters'
import { data, initialProfile, snapshot } from './data'

const schedule = { ...data, slots: data.slots.filter(s => s.groupKeys.includes('1-12')) }
vi.mock('../src/useSchedule', () => ({
  useSchedule: () => ({ snapshot: { ...snapshot, schedule } }), useAppUpdate: () => false,
}))

let root: Root
const dialogs = () => [...document.querySelectorAll<HTMLDialogElement>('dialog[open]')]
const top = () => dialogs().at(-1)!
const done = () => localStorage.getItem('fpmi:tourDone')
function button(label: string) {
  return [...(top() ?? document.body).querySelectorAll('button')].find(b =>
    (b.ariaLabel || b.querySelector('.row-label')?.textContent || b.textContent) === label)!
}
const click = (label: string) => act(() => button(label).click())
function launch(query = '?demo=class') {
  history.replaceState(null, '', query)
  act(() => root.render(<App />))
}
function expectStep(step: number) {
  expect(dialogs()).toHaveLength(1)
  expect(top().ariaLabel).toBe('Обучение')
  expect(top().getAttribute('aria-modal')).toBe('true')
  const description = document.getElementById(top().getAttribute('aria-describedby')!)
  expect(description?.querySelector('small')?.textContent).toBe(`${step} из 5`)
  expect(!!button('Назад')).toBe(step > 1)
  expect(button(step === 5 ? 'Готово' : 'Далее')).toBeDefined()
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('scrollTo', vi.fn())
  vi.stubGlobal('scrollBy', vi.fn())
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  HTMLElement.prototype.scrollIntoView = vi.fn()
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

it('starts once after the first group choice, navigates both ways, and saves a skip', () => {
  launch()
  expect(top().ariaLabel).toBe('Выберите профиль')
  click('А'); click('12А')
  expectStep(1)
  expect(top().querySelector('h2')?.textContent).toBe('Поиск по расписанию')
  expect(vi.mocked(HTMLElement.prototype.scrollIntoView).mock.contexts.includes(document.querySelector('.search-trigger'))).toBe(true)
  expect(document.activeElement).toBe(button('Далее'))
  expect(JSON.parse(localStorage.getItem('fpmi:active')!)).toEqual(initialProfile.filters)
  click('Далее'); expectStep(2)
  button('Назад').focus(); click('Назад'); expectStep(1)
  expect(document.activeElement).toBe(button('Далее'))
  expect(done()).toBeNull()
  click('Пропустить')
  expect(done()).toBe('true')
  expect(dialogs()).toHaveLength(0)
  expect(document.activeElement).toBe(button('Настройки'))
  click('Настройки'); click('Сменить'); click('Весь факультет')
  expect(dialogs()).toHaveLength(0)
})

it.each(['Весь факультет', 'Закрыть'])('tours the faculty dashboard after «%s» and persists completion', choice => {
  launch(); click(choice)
  expect(JSON.parse(localStorage.getItem('fpmi:active')!)).toEqual(blank())
  for (let step = 1; step <= 5; step++) {
    expectStep(step)
    expect(done()).toBeNull()
    click(step === 5 ? 'Готово' : 'Далее')
  }
  expect(done()).toBe('true')
  expect(dialogs()).toHaveLength(0)
})

it('treats native Escape / system Back cancellation after a teacher choice as a skip', () => {
  launch(); click('Преподаватель'); click(data.facets.teachers[0])
  expectStep(1)
  const escape = new Event('cancel', { cancelable: true })
  act(() => { top().dispatchEvent(escape) })
  expect(escape.defaultPrevented).toBe(true)
  expect(dialogs()).toHaveLength(0)
  expect(done()).toBe('true')
})

it.each([
  ['profiles', [initialProfile]], ['profiles', []], ['tourDone', true],
] as const)('does not auto-start with stored %s but no active profile (case %#)', (key, value) => {
  localStorage.setItem(`fpmi:${key}`, JSON.stringify(value))
  launch(); click('Закрыть')
  expect(dialogs()).toHaveLength(0)
})

it('leaves returning users and shared links alone, including later profile changes', () => {
  localStorage.setItem('fpmi:active', JSON.stringify(initialProfile.filters))
  launch()
  expect(dialogs()).toHaveLength(0)
  click('Настройки'); click('Сменить'); click('Закрыть'); click('Назад')
  expect(dialogs()).toHaveLength(0)
  expect(done()).toBeNull()
  act(() => root.render(null))
  localStorage.clear()
  launch('?demo=class&c=1&g=12&sg=А')
  expect(dialogs()).toHaveLength(0)
  click('Настройки'); click('Сменить'); click('Весь факультет')
  expect(dialogs()).toHaveLength(0)
})

it('replays from About without leaving either settings dialog under the tour', () => {
  localStorage.setItem('fpmi:active', JSON.stringify(initialProfile.filters))
  localStorage.setItem('fpmi:tourDone', 'true')
  launch(); click('Настройки'); click('О приложении')
  expect(dialogs()).toHaveLength(2)
  click('Пройти обучение заново'); expectStep(1)
  click('Далее'); click('Пропустить')
  expect(dialogs()).toHaveLength(0)
  expect(document.activeElement).toBe(button('Настройки'))
  expect(done()).toBe('true')
})
