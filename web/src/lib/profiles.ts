import { widgetSubject } from './agenda'
import { blank, countFilters, decode, encode, facetKeys, filterTitle, matches, type Filters, type Profile } from './filters'
import type { Schedule } from './model'

export const subgroups = [['', 'Все'], ['А', 'А'], ['Б', 'Б']] as const
export const weeks = [['all', 'Авто'], ['odd', 'Нечётная'], ['even', 'Чётная']] as const
export const densities = [['standard', 'Стандарт'], ['compact', 'Компактно']] as const
export type Density = typeof densities[number][0]

export function validFilters(value: unknown): value is Filters {
  const f = value as Filters | null
  return !!f && typeof f.q === 'string' && ['all', 'even', 'odd'].includes(f.p)
    && facetKeys.every(key => Array.isArray(f[key]) && f[key].every(v => typeof v === 'string'))
}
export function validProfiles(value: unknown): value is Profile[] {
  return Array.isArray(value) && value.every(p => typeof p?.name === 'string' && validFilters(p.filters))
}

export function initialFilters(search: string, profiles: Profile[], home: string, active: unknown) {
  const shared = decode(search)
  if (new URLSearchParams(search).has('day') || encode(shared)) return shared
  const saved = profiles.find(p => profileKey(p.filters) === home)
  if (saved) return saved.filters
  if (validFilters(active)) return active
  // A stale home key still belongs to a returning user. Only a fresh launch needs a choice.
  return home ? blank() : undefined
}

export function groupProfile(course: string, group: string, subgroup: string): Filters {
  return { ...blank(), c: [course], g: [group], sg: subgroup ? [subgroup] : [] }
}
export function groupFromKey(key: string) {
  const [course, group, subgroup = ''] = key.split('-')
  return groupProfile(course, group, subgroup)
}
export const teacherProfile = (teacher: string): Filters => ({ ...blank(), t: [teacher] })
export const roomProfile = (room: string): Filters => ({ ...blank(), r: [room] })
export const streamProfile = (stream: string, course?: number): Filters => ({ ...blank(), s: [stream], c: course ? [String(course)] : [] })

// Normalize names from profiles stored by the previous UI.
export const cleanName = (name: string) => name.replace(/\s*[\u00b7\u2192]\s*/g, ', ')

export function profileLabel(f: Filters, long = false) {
  if (f.t.length === 1) return f.t[0]
  if (f.c.length === 1 && f.g.length === 1) return `${f.c[0]} курс, ${long ? 'группа ' : ''}${f.g[0]}${f.sg.join('/')}`
  return cleanName(filterTitle(f))
}
export function monogram(f: Filters) {
  if (f.t.length === 1) return f.t[0].split(/[\s.]+/).slice(0, 2).map(part => part[0]).join('')
  if (f.g.length === 1) return `${f.g[0]}${f.sg.join('')}`
  return f.r.length === 1 ? f.r[0].split(' ').at(-1) : 'БГУ'
}
// Prefix even the empty query (the faculty profile); an empty home key means last used.
export function profileKey(filters: Filters) {
  const normalized = { ...filters }
  for (const key of facetKeys) normalized[key] = [...filters[key]].sort()
  return `?${encode(normalized)}`
}
export function pin(profiles: Profile[], filters: Filters, name = profileLabel(filters)) {
  const key = profileKey(filters)
  return [{ name: cleanName(name), filters }, ...profiles.filter(p => profileKey(p.filters) !== key)]
}
export function baseProfile(f: Filters): Filters {
  const { c, g, sg, t, p } = f
  return { ...blank(), c, g, sg, t, p }
}
export function subjectsFor(data: Schedule, filters: Filters) {
  const base = baseProfile(filters)
  return [...new Set(data.slots.filter(s => matches(s, base)).map(s => s.discipline))].sort((a, b) => a.localeCompare(b, 'ru'))
}
// A lecture and its practice may use different spellings in the source books.
// Keep the original values in shared URLs, but present one switch per subject.
export function subjectChoices(subjects: string[]) {
  const choices = new Map<string, string[]>()
  for (const name of subjects) {
    const label = widgetSubject(name)
    choices.set(label, [...(choices.get(label) ?? []), name])
  }
  return [...choices].sort(([a], [b]) => a.localeCompare(b, 'ru'))
}
export function filterStats(f: Filters, subjects: string[]) {
  const hidden = f.a.length ? subjectChoices(subjects).filter(([, names]) => !names.some(v => f.a.includes(v))).length : 0
  const extras = countFilters({ ...f, a: [], p: 'all' }) - countFilters({ ...baseProfile(f), p: 'all' })
  return { hidden, count: hidden + extras + Number(!!f.q) }
}
