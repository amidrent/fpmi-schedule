import { formatRoom } from './agenda'
import { kinds, type Group, type Slot, type Week } from './model'
import { matchesPhase } from './time'

export const facetKeys = ['c', 's', 'g', 'sg', 'd', 't', 'a', 'k', 'b', 'r'] as const
export type Facet = typeof facetKeys[number]
export type Filters = Record<Facet, string[]> & { p: Week; q: string }
export interface Profile { name: string; filters: Filters }
export const blank = (): Filters => ({ c: [], s: [], g: [], sg: [], d: [], t: [], a: [], k: [], b: [], r: [], p: 'all', q: '' })
export const initialProfile: Profile = { name: '1 курс, 12А', filters: { ...blank(), c: ['1'], g: ['12'], sg: ['А'] } }
export const textKey = (s: string) => s.toLowerCase().replaceAll('ё', 'е').replace(/[.\s-]+/g, '')
export function encode(filters: Filters) {
  const params = new URLSearchParams()
  for (const key of facetKeys) for (const value of filters[key]) params.append(key, value)
  if (filters.p !== 'all') params.set('p', filters.p)
  if (filters.q) params.set('q', filters.q)
  return params.toString()
}
export function decode(query: string) {
  const params = new URLSearchParams(query), filters = blank()
  for (const key of facetKeys) filters[key] = [...new Set(params.getAll(key).filter(Boolean))]
  const p = params.get('p')
  if (p === 'odd' || p === 'even') filters.p = p
  filters.q = params.get('q') ?? ''
  return filters
}
export const countFilters = (f: Filters) => facetKeys.reduce((n, k) => n + f[k].length, Number(f.p !== 'all'))
export function toggle(f: Filters, key: Facet, value: string): Filters {
  return { ...f, [key]: f[key].includes(value) ? f[key].filter(v => v !== value) : [...f[key], value] }
}
const includes = (values: string[], value?: string | null) => !values.length || (!!value && values.includes(value))
const intersects = (values: string[], set: string[]) => !values.length || values.some(v => set.includes(v))
const groupMatch = (g: Group, f: Filters) => includes(f.g, g.group) && (!g.subgroup || includes(f.sg, g.subgroup))
  && includes(f.s, g.stream) && includes(f.d, g.department)

const index = new WeakMap<Slot, string>()
function searchText(s: Slot) {
  let text = index.get(s)
  if (!text) {
    text = textKey([s.discipline, ...s.teachers, s.roomRaw, s.building, ...s.rooms, kinds[s.kind],
      ...s.groupKeys, ...s.groups.flatMap(g => [g.stream, g.department, `группа ${g.group}${g.subgroup ?? ''}`]),
    ].join('|'))
    index.set(s, text)
  }
  return text
}
export const roomOptions = (s: Slot) => s.rooms.length ? s.rooms : s.roomRaw ? [s.roomRaw] : []
export function matches(s: Slot, f: Filters) {
  if (!includes(f.c, String(s.course)) || !matchesPhase(s.phase, f.p) || !includes(f.k, s.kind)
    || !includes(f.a, s.discipline) || !intersects(f.t, s.teachers)) return false
  if (!s.groups.some(g => groupMatch(g, f))) return false
  if (f.r.length && !roomOptions(s).some(r => f.r.includes(r) && includes(f.b, s.rooms.length ? r.split(' ')[0] : s.building))) return false
  if (f.b.length && !includes(f.b, s.building) && !s.rooms.some(r => includes(f.b, r.split(' ')[0]))) return false
  return !f.q.trim() || searchText(s).includes(textKey(f.q))
}
export function filterTitle(f: Filters) {
  if (f.q) return f.q
  if (f.t.length) return f.t.join(', ')
  if (f.r.length) return `Ауд. ${f.r.map(formatRoom).join(', ')}`
  if (f.a.length) return f.a.join(', ')
  const group = f.g.length ? `${f.g.join(', ')}${f.sg.join('/')}` : f.sg.length ? `Подгруппа ${f.sg.join('/')}` : ''
  const label = [f.c.length && `${f.c.join(', ')} курс`, group,
    ...f.s, ...f.d, ...f.b, ...f.k.map(k => kinds[k as keyof typeof kinds] ?? k)].filter(Boolean).join(', ')
  return label || 'Весь факультет'
}
