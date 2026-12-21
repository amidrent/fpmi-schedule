// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CardOrnament, subjectOrnament } from '../src/CardOrnament'
import { Widgets } from '../src/Widgets'
import { widgetSubject } from '../src/lib/agenda'
import { minskNow, onDay } from '../src/lib/time'
import { data, live, mondaySlot } from './data'

const examples = {
  optimization: ['МО', 'Методы оптимизации', 'ИСО', 'Исследование операций'],
  graphs: ['ДМиМЛ', 'ТГ', 'Теория графов', 'Дискретная математика и математическая логика'],
  diffeq: ['ДУ', 'Дифференциальные уравнения', 'ЧМ', 'ЧиФР', 'МВ', 'Численные методы', 'Методы вычислений'],
  analysis: ['МА', 'МА - АГ', 'Математический анализ', 'ФА', 'ФАиИУ', 'ТФКП', 'Интегральные уравнения', 'Числовые и функциональные ряды'],
  algebra: ['АГ', 'АиТЧ', 'ОВА 16.12', 'ВМА', 'ПА', 'Линейная алгебра', 'ОВА - МА'],
  probability: ['ТВиМС', 'Теория вероятностей и математическая статистика', 'Случайные процессы', 'Эконометрика', 'Актуарная математика'],
  ml: ['ИИ', 'Искуственный интеллект', 'Искусственный интеллект', 'МОМО', 'Методы оптимизации в машинном обучении',
    'ОИАД', 'АОБД', 'ПМОиНС', 'Нейронные сети', 'Анализ данных', 'Компьютерное зрение'],
  modeling: ['МатМод', 'ЧММФ', 'ММС', 'Математическое моделирование систем', 'Численные методы математической физики', 'Физика'],
  code: ['ОиМП', 'ПП', 'ТП', 'АиСД', 'Промышленное програмирование', 'Технологии программирования', 'Архитектура ЭВМ', 'Компиляторы'],
  systems: ['ОС', 'КС', 'Компьютерные сети', 'Операционные системы'],
  security: ['БИС', 'КМ', 'Криптографические методы', 'Безопасность информационных систем', 'Арифметические и алгебраические основы криптографии'],
  databases: ['МДиСУБД', 'ОТИ', 'Базы данных', 'СУБД', 'Основы теоретической информатики'],
  graphics: ['ПКГ 16.12', 'КГ c 08.10', 'СГК', 'WEB', 'Web-программирование', 'ПЧМИ', 'Программирование компьютерной графики',
    'Проектирование человеко-машинных интерфейсов'],
  language: ['Англ. Яз. 15.12', 'Англ.Яз', 'Бел.яз', 'Русский язык', 'Иностранный язык'],
  humanities: ['ИБГ', 'История белорусской государственности', 'СПЭ 12.12', 'БЖЧ', 'ОУИС', 'Современная политэкономия', 'Право', 'Философия', 'Управление'],
  advisory: ['Инф.час/Кур.час', 'Инф.час/Кур.час 11.25', 'Кур. час'],
  default: ['Без названия', 'ДП-2 18.12', '', '  ', '🧭', '__proto__', 'constructor', 'Мастерская'],
}
const departments = {
  БМИ: 'dept_bmi', ВчМ: 'dept_vchm', ДМА: 'dept_dma', ИСУ: 'dept_isu', КТС: 'dept_kts', ММАД: 'dept_mmad',
  МОУ: 'dept_mou', МСС: 'dept_mss', ТВиМС: 'dept_tvims', ТП: 'dept_tp', ФМиИС: 'dept_fmiis',
} as const

describe('subject artwork', () => {
  it.each(Object.entries(examples))('recognises %s including aliases and schedule annotations', (family, names) => {
    for (const name of names) expect(subjectOrnament(name), name).toBe(family)
  })

  it.each(Object.entries(departments))('uses %s for both profile subjects only', (code, variant) => {
    expect(subjectOrnament('ДП-1', code)).toBe(variant)
    expect(subjectOrnament('ДП-2', code)).toBe(variant)
    expect(subjectOrnament(' дп–2 18.12', ` ${code.toUpperCase()} `)).toBe(variant)
    expect(subjectOrnament('ТП', code)).toBe('code')
    expect(subjectOrnament('ТВиМС', code)).toBe('probability')
    expect(subjectOrnament('ДП-12', code)).toBe('default')
    expect(subjectOrnament(null, code)).toBe('default')
  })

  it('does not guess a department from a missing or unknown code', () => {
    for (const code of [undefined, null, '', 'constructor', 'неизвестно']) expect(subjectOrnament('ДП-1', code)).toBe('default')
    expect(subjectOrnament()).toBe('default')
  })

  it('covers every named slot in public/data/schedule.json, including expanded widget labels', () => {
    const families = new Set<string>()
    const missed: string[] = []
    for (const { discipline: name, groups } of live.slots) {
      const code = groups[0]?.department
      const family = subjectOrnament(name, code)
      families.add(family)
      if (name !== 'Без названия' && family === 'default') missed.push(`${name} ${code ?? ''}`)
      if (name.startsWith('ДП-')) expect(family, name).toMatch(/^dept_/)
      expect(subjectOrnament(widgetSubject(name), code), name).toBe(family)
      expect(subjectOrnament(`  ${name.toUpperCase()} `, code), name).toBe(family)
    }
    expect(missed).toEqual([])
    expect(families).toEqual(new Set([...Object.keys(examples), ...Object.values(departments)]))
  })
})

const monday = [
  { ...mondaySlot, id: 'one', start: '08:15', end: '09:40', discipline: 'МА' },
  { ...mondaySlot, id: 'two', start: '09:50', end: '11:15', discipline: 'АиСД' },
]
function widgets(instant: string, slots = monday) {
  const now = minskNow(new Date(`${instant}:00+03:00`))
  const lessons = onDay(slots, now.date, data.semesterConfig)
  return createElement(Widgets, { data, slots, lessons, date: now.date, week: 'all', now, open: vi.fn(), details: vi.fn() })
}

it('keeps the other two cards fixed and never borrows a subject during a break or free day', () => {
  function variants(instant: string, slots = monday) {
    const root = document.createElement('div')
    root.innerHTML = renderToStaticMarkup(widgets(instant, slots))
    return [...root.querySelectorAll<SVGElement>('.widget > .card-ornament')].map(svg => svg.dataset.ornament)
  }
  const fixed = ['topography', 'blueprint']
  expect(variants('2026-12-21T07:00')).toEqual(['analysis', ...fixed])
  expect(variants('2026-12-21T09:40')).toEqual(['default', ...fixed])
  expect(variants('2026-12-21T09:50')).toEqual(['code', ...fixed])
  expect(variants('2026-12-20T09:50')).toEqual(['default', ...fixed])
  expect(variants('2026-12-21T09:50', [])).toEqual(['default', ...fixed])
})

it('remounts only the changed artwork on a department switch, never on a clock tick', () => {
  const container = document.createElement('div')
  const root = createRoot(container)
  function render(department: string, time: string) {
    const groups = [{ ...mondaySlot.groups[0], department }]
    flushSync(() => root.render(widgets(`2026-12-21T${time}`, [{ ...monday[0], discipline: 'ДП-1', groups }])))
    return [...container.querySelectorAll<SVGElement>('.card-ornament')]
  }
  try {
    const initial = render('БМИ', '08:20')
    expect(initial[0].dataset.ornament).toBe('dept_bmi')
    expect(render('БМИ', '08:21')[0]).toBe(initial[0])
    const changed = render('ТП', '08:21')
    expect(changed[0].dataset.ornament).toBe('dept_tp')
    expect(changed[0]).not.toBe(initial[0])
    expect(changed[1]).toBe(initial[1])
    expect(changed[2]).toBe(initial[2])
  } finally {
    root.unmount()
  }
})

it('batches scrolls, remeasures on resize and stops on reduced motion or unmount', () => {
  const media = Object.assign(new EventTarget(), { matches: false })
  vi.stubGlobal('matchMedia', () => media)
  let resize!: () => void
  const disconnect = vi.fn()
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { resize = callback }
    observe() {}
    disconnect = disconnect
  })
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] })
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    flushSync(() => root.render(widgets('2026-12-21T08:20')))
    const carousel = container.querySelector<HTMLElement>('.carousel')!
    const card = container.querySelector<HTMLElement>('.widget')!
    let width = 300
    Object.defineProperty(card, 'offsetWidth', { get: () => width })
    const scroll = (left: number) => {
      carousel.scrollLeft = left
      carousel.dispatchEvent(new Event('scroll'))
    }
    resize()
    scroll(75); scroll(150)
    expect(vi.getTimerCount()).toBe(1)
    vi.advanceTimersToNextFrame()
    expect(card.style.getPropertyValue('--orn-shift')).toBe('4px')
    expect(vi.getTimerCount()).toBe(0)
    width = 240
    resize()
    vi.advanceTimersToNextFrame()
    expect(card.style.getPropertyValue('--orn-shift')).toBe('5px')
    scroll(200)
    media.matches = true
    media.dispatchEvent(new Event('change'))
    scroll(100)
    expect(card.style.getPropertyValue('--orn-shift')).toBe('0px')
    expect(vi.getTimerCount()).toBe(0)
    media.matches = false
    media.dispatchEvent(new Event('change'))
    scroll(150)
    expect(vi.getTimerCount()).toBe(1)
    flushSync(() => root.render(null))
    expect(disconnect).toHaveBeenCalledTimes(2)
    scroll(100)
    expect(vi.getTimerCount()).toBe(0)
  } finally {
    root.unmount()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
})

// jsdom has no SVG path parser. Check the explicit commands used by the drawings, including generated paths.
function checkPath(d: string) {
  const arity: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, A: 7, Z: 0 }
  expect(d).toMatch(/^M/)
  for (const part of d.split(/(?=[a-z])/i)) {
    const command = part[0].toUpperCase()
    const args = part.slice(1).trim().split(/\s+|(?=-)/).filter(Boolean).map(Number)
    expect(args, part).toHaveLength(arity[command])
    expect(args.every(Number.isFinite), part).toBe(true)
    if (command === 'A') expect(args.slice(3, 5).every(n => n === 0 || n === 1)).toBe(true)
  }
}

it('renders 30 distinct decorative drawings with valid geometry and staggered two-second assembly', () => {
  const variants = [...Object.values(examples).map(([name]) => subjectOrnament(name)), ...Object.values(departments), 'topography', 'blueprint'] as const
  const container = document.createElement('div')
  const root = createRoot(container)
  const error = vi.spyOn(console, 'error')
  try {
    flushSync(() => root.render(variants.map(variant => createElement(CardOrnament, { key: variant, variant }))))
    const svgs = [...container.querySelectorAll('svg[aria-hidden="true"][focusable="false"][stroke-linecap="round"]')]
    expect(new Set(svgs.map(svg => svg.innerHTML)).size).toBe(30)
    for (const svg of svgs) {
      expect(svg.getAttribute('viewBox')).toBe('0 0 304 263')
      const starts = new Set<number>()
      const ends = []
      for (const el of svg.querySelectorAll<SVGElement>('*:not(g)')) {
        if (el.tagName === 'path') checkPath(el.getAttribute('d') ?? '')
        const duration = parseFloat(el.style.getPropertyValue('--d'))
        const delay = parseFloat(el.style.getPropertyValue('--dl'))
        if (el.classList.contains('orn-node')) {
          expect(delay).toBeGreaterThanOrEqual(.45)
          expect(delay).toBeLessThanOrEqual(1.65)
        } else {
          expect(el.classList.contains('orn-line')).toBe(true)
          expect(el.getAttribute('pathLength')).toBe('1')
          expect(duration).toBeGreaterThanOrEqual(.95)
          expect(duration).toBeLessThanOrEqual(1.4)
          expect(delay).toBeGreaterThanOrEqual(0)
          expect(delay).toBeLessThanOrEqual(.75)
          starts.add(delay)
        }
        ends.push(delay + duration)
      }
      expect(starts.size).toBeGreaterThan(1)
      expect(Math.max(...ends)).toBe(2)
    }
    expect(error).not.toHaveBeenCalled()
  } finally {
    root.unmount()
    error.mockRestore()
  }
})

const sheet = new CSSStyleSheet()
sheet.replaceSync(readFileSync('src/dashboard.css', 'utf8'))
const rules = [...sheet.cssRules]

it('keeps the finite trace and pop animations without an ornament drift loop', () => {
  const names = rules.filter(rule => rule instanceof CSSKeyframesRule).map(rule => rule.name)
  expect(names).not.toContain('orn-drift')
  for (const [selector, name] of [['.orn-line', 'orn-trace'], ['.orn-node', 'orn-pop']]) {
    const rule = rules.find(rule => rule instanceof CSSStyleRule && rule.selectorText === selector) as CSSStyleRule
    expect(names).toContain(name)
    expect(rule.style.animation).toContain(name)
    expect(rule.style.animation).not.toContain('infinite')
  }
})

it('disables parallax and reveals complete strokes and nodes under reduced motion', () => {
  const reduced = rules.find(rule => rule instanceof CSSMediaRule && rule.conditionText === '(prefers-reduced-motion: reduce)') as CSSMediaRule
  // jsdom does not evaluate media queries. Apply the matching rules to the rendered SVG explicitly.
  const style = document.createElement('style')
  style.textContent = [...rules, ...reduced.cssRules].map(rule => rule.cssText).join('\n')
  const container = document.createElement('div')
  container.style.setProperty('--orn-shift', '8px')
  container.innerHTML = renderToStaticMarkup(createElement(CardOrnament, { variant: 'analysis' }))
  document.body.append(style, container)
  try {
    for (const selector of ['.orn-parallax', '.orn-line', '.orn-node']) {
      const computed = getComputedStyle(container.querySelector(selector)!)
      expect(computed.animation).toBe('none')
      expect(computed.transform).toBe('none')
      if (selector !== '.orn-parallax') {
        expect(computed.opacity).toBe('1')
        expect(parseFloat(computed.strokeDashoffset)).toBe(0)
      }
    }
  } finally {
    style.remove()
    container.remove()
  }
})
