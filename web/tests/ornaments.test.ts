// @vitest-environment jsdom
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { CardOrnament, subjectOrnament } from '../src/CardOrnament'
import { Widgets } from '../src/Widgets'
import { widgetSubject } from '../src/lib/agenda'
import { minskNow, onDay } from '../src/lib/time'
import { data, mondaySlot } from './data'

const examples = {
  analysis: ['МА', 'МА - АГ', 'ФАиИУ', 'ДУ', 'ЧиФР', 'ЧМ', 'МВ', 'ТФКП', 'Интегральные уравнения'],
  algebra: ['АГ', 'АиТЧ', 'ДМиМЛ', 'ОВА 16.12', 'ВМА', 'ПА', 'ТГ', 'МО', 'Линейная алгебра', 'Методы оптимизации'],
  probability: ['ТВиМС', 'Теория вероятностей и математическая статистика', 'Случайные процессы', 'Эконометрика', 'Актуарная математика'],
  code: ['ОиМП', 'АиСД', 'WEB', 'МДиСУБД', 'ОС', 'КС', 'БИС', 'ПКГ 16.12', 'Промышленное програмирование',
    'Арифметические и алгебраические основы криптографии', 'Базы данных', 'Архитектура ЭВМ', 'Компиляторы'],
  ml: ['МатМод', 'ИИ', 'Искуственный интеллект', 'МОМО', 'Методы оптимизации в машинном обучении',
    'Нейронные сети', 'Анализ данных', 'Компьютерное зрение', 'Физика'],
  language: ['Англ. Яз. 15.12', 'Англ.Яз', 'Бел.яз', 'Русский язык', 'Иностранный язык'],
  humanities: ['ИБГ', 'История белорусской государственности', 'СПЭ 12.12', 'Экономика', 'Право', 'Философия', 'Управление'],
  default: ['Без названия', 'ДП-2 18.12', 'Инф.час/Кур.час', '', '  ', '🧭', '__proto__', 'constructor', 'Мастерская'],
}

describe('subject artwork', () => {
  it.each(Object.entries(examples))('recognises %s including aliases and schedule annotations', (family, names) => {
    for (const name of names) expect(subjectOrnament(name), name).toBe(family)
  })

  it('classifies every published discipline consistently before and after widget abbreviation expansion', () => {
    const names = new Set(data.slots.map(slot => slot.discipline))
    const families = new Set<string>()
    for (const name of names) {
      const family = subjectOrnament(name)
      families.add(family)
      expect(subjectOrnament(widgetSubject(name)), name).toBe(family)
      expect(subjectOrnament(`  ${name.toUpperCase()} `), name).toBe(family)
    }
    expect(families).toEqual(new Set(Object.keys(examples)))
    expect(subjectOrnament(null)).toBe('default')
    expect(subjectOrnament()).toBe('default')
  })
})

it('keeps the other two cards fixed and never borrows a subject during a break or free day', () => {
  const monday = [
    { ...mondaySlot, id: 'one', start: '08:15', end: '09:40', discipline: 'МА' },
    { ...mondaySlot, id: 'two', start: '09:50', end: '11:15', discipline: 'АиСД' },
  ]
  function variants(instant: string, slots = monday) {
    const now = minskNow(new Date(`${instant}:00+03:00`))
    const lessons = onDay(slots, now.date, data.semesterConfig)
    const root = document.createElement('div')
    root.innerHTML = renderToStaticMarkup(createElement(Widgets, {
      data, slots, lessons, date: now.date, week: 'all', now, open: vi.fn(), details: vi.fn(),
    }))
    return [...root.querySelectorAll<SVGElement>('.widget > .card-ornament')].map(svg => svg.dataset.ornament)
  }
  const fixed = ['topography', 'blueprint']
  expect(variants('2026-12-21T07:00')).toEqual(['analysis', ...fixed])
  expect(variants('2026-12-21T09:40')).toEqual(['default', ...fixed])
  expect(variants('2026-12-21T09:50')).toEqual(['code', ...fixed])
  expect(variants('2026-12-20T09:50')).toEqual(['default', ...fixed])
  expect(variants('2026-12-21T09:50', [])).toEqual(['default', ...fixed])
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

it('renders ten distinct, decorative inline SVGs with valid paths and no React key warnings', () => {
  const variants = [...Object.values(examples).map(([name]) => subjectOrnament(name)), 'topography', 'blueprint'] as const
  const container = document.createElement('div')
  const root = createRoot(container)
  const error = vi.spyOn(console, 'error')
  try {
    flushSync(() => root.render(variants.map(variant => createElement(CardOrnament, { key: variant, variant }))))
    const svgs = [...container.querySelectorAll('svg[aria-hidden="true"][focusable="false"][stroke-linecap="round"]')]
    expect(new Set(svgs.map(svg => svg.innerHTML)).size).toBe(10)
    for (const svg of svgs) {
      expect(svg.querySelector('path')).not.toBeNull()
      for (const path of svg.querySelectorAll('path')) checkPath(path.getAttribute('d') ?? '')
    }
    expect(error).not.toHaveBeenCalled()
  } finally {
    root.unmount()
    error.mockRestore()
  }
})
