// @ts-expect-error Vite generates these validators from config/native-state.schema.json.
import * as validators from 'virtual:fpmi-schema'
import { roomLabel, widgetSubject } from './agenda'
import { normalizeHttpsUrl } from './endpoints'
import { facetKeys, matches, textKey, type Filters, type Profile } from './filters'
import type { MutableField, Schedule, Slot, Snapshot, Version } from './model'
import { cleanName, profileKey, validFilters, validProfiles, type Density } from './profiles'
import type { Appearance } from './themes'
import { byTime, validDate, weekday } from './time'

export interface NativeState {
  schemaVersion: 1
  revision: number
  timeZone: 'Europe/Minsk'
  snapshot: Snapshot
  active: Filters | null
  profiles: Profile[]
  homeKey: string
  density: Density
  tourDone: boolean
  appearance: Appearance
  notifications: { enabled: boolean; leadMinutes: 5 | 10 | 15 }
  selection: { id: string; title: string; room: string }[]
}

const schema: {
  state(value: unknown): value is NativeState
  snapshot(value: unknown): value is Snapshot
  version(value: unknown): value is Version
} = validators

export const byteLimits = { version: 16 * 1024, schedule: 2 * 1024 ** 2, diff: 4 * 1024 ** 2, state: 8 * 1024 ** 2 }
const encoder = new TextEncoder()
function bounded(text: string, limit: number) {
  if (text.length > limit || encoder.encode(text).length > limit) throw new Error('JSON byte limit exceeded')
  return text
}

// JSON.parse alone discards earlier values of duplicate keys. Scan containers
// before the reviver runs, respecting quoted delimiters and escaped key aliases.
export function parseStrictJson(input: string | Uint8Array, limit = byteLimits.state): unknown {
  if (typeof input !== 'string' && input.byteLength > limit) throw new Error('JSON byte limit exceeded')
  const text = typeof input === 'string' ? bounded(input, limit) : new TextDecoder('utf-8', { fatal: true }).decode(input)
  const stack: (Set<string> | null)[] = []
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '{' || c === '[') {
      if (stack.length === 32) throw new Error('JSON depth limit exceeded')
      stack.push(c === '{' ? new Set() : null)
    } else if (c === '}' || c === ']') stack.pop()
    else if (c === '"') {
      const start = i
      while (++i < text.length && text[i] !== '"') if (text[i] === '\\') i++
      const end = i + 1
      while (/\s/.test(text[i + 1] ?? '')) i++
      if (text[i + 1] === ':') {
        const keys = stack.at(-1), key: string = JSON.parse(text.slice(start, end))
        if (!keys || keys.has(key)) throw new Error('Invalid or duplicate JSON key')
        keys.add(key)
      }
    }
  }
  return JSON.parse(text, (_, value) => {
    if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Non-finite JSON number')
    return value
  })
}

// Python compares Unicode code points, not UTF-16 units or the device locale.
function compareText(a: string, b: string) {
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  return (a.codePointAt(i) ?? -1) - (b.codePointAt(i) ?? -1)
}

// Stringify members in order explicitly: JS otherwise reorders integer-like
// object keys (including bookIds) even when a replacer inserts them sorted.
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (!value || typeof value !== 'object') return JSON.stringify(value)
  const entries = Object.keys(value).sort(compareText).map(key =>
    `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`)
  return `{${entries.join(',')}}`
}

/** Python json.dumps(sort_keys=True, separators=(',', ':'), ensure_ascii=True). */
export async function contentHash({ semesterConfig, books, slots }: Schedule) {
  const payload = canonical({ semesterConfig, books, slots })
    .replace(/[\x7f-\uffff]/g, ch => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`)
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(payload))
  return [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, '0')).join('')
}

const inconsistent = () => new Error('Inconsistent schedule snapshot')
const civil = (date: string) => !date.startsWith('0000-') && validDate(date)

export function verifyVersion(value: unknown): Version {
  if (!schema.version(value) || !civil(value.generatedAt.slice(0, 10))
    || !Number.isSafeInteger(value.slotCount) || !Number.isSafeInteger(value.diffCount)) throw inconsistent()
  return value
}

export function freshness(next: Version, current: Version) {
  if (next.contentHash === current.contentHash) {
    if (next.slotCount !== current.slotCount) throw inconsistent()
    return 'unchanged'
  }
  // Both stamps are validated UTC. Compare the full fraction, not just the
  // milliseconds retained by Date.parse; .1Z and .100Z are the same instant.
  const key = (stamp: string) => stamp.slice(0, 19) + stamp.slice(20, -1).replace(/0+$/, '')
  const a = key(next.generatedAt), b = key(current.generatedAt)
  if (a === b) throw inconsistent()
  return a > b ? 'newer' : 'stale'
}

function verifyFacets({ slots, facets }: Schedule) {
  const groups = slots.flatMap(s => s.groups)
  if (groups.some(g => !/^\d+$/.test(g.group))) throw inconsistent()
  const sorted = (items: string[]) => [...new Set(items)].sort(compareText)
  const expected: Schedule['facets'] = {
    courses: [...new Set(slots.map(s => s.course))].sort((a, b) => a - b),
    groups: [...new Set(groups.map(g => g.group))].sort((a, b) => Number(a) - Number(b)),
    subgroups: sorted(groups.flatMap(g => g.subgroup || [])), streams: sorted(groups.flatMap(g => g.stream || [])),
    departments: sorted(groups.flatMap(g => g.department || [])), teachers: sorted(slots.flatMap(s => s.teachers)),
    disciplines: sorted(slots.map(s => s.discipline)), kinds: [...new Set(slots.map(s => s.kind))].sort(),
    buildings: sorted(slots.map(s => s.building)), rooms: sorted(slots.flatMap(s => s.rooms)),
  }
  for (const key of Object.keys(expected) as (keyof typeof expected)[]) {
    if (expected[key].length !== facets[key].length || expected[key].some((v, i) => facets[key][i] !== v)) throw inconsistent()
  }
}

function validDates(slot: Slot) {
  const { from, to } = slot.bounds
  return (!from || civil(from)) && (!to || civil(to)) && slot.explicitDates.every(civil)
}

const mutable: MutableField[] = ['start', 'end', 'altTime', 'roomRaw', 'building', 'teachers']
function verifyDiff({ schedule, diff, version }: Snapshot) {
  const slots = new Map(schedule.slots.map(s => [s.id, s]))
  const ids = [...diff.added, ...diff.removed, ...diff.changed].map(s => s.id)
  if (slots.size !== schedule.slots.length || ids.length !== version.diffCount || new Set(ids).size !== ids.length) throw inconsistent()
  const published = (s: Slot) => slots.has(s.id) && canonical(slots.get(s.id)) === canonical(s)
  if (diff.added.some(s => !published(s)) || diff.removed.some(s => slots.has(s.id) || !validDates(s))) throw inconsistent()
  for (const { id, before, after, fields } of diff.changed) {
    if (before.id !== id || after.id !== id || !validDates(before) || !published(after)
      || mutable.some(f => fields.includes(f) !== (canonical(before[f]) !== canonical(after[f])))) throw inconsistent()
  }
}

async function verifyPublication(snapshot: Snapshot) {
  const { version, schedule, diff } = snapshot
  for (const key of ['version', 'schedule', 'diff'] as const) bounded(JSON.stringify(snapshot[key]), byteLimits[key])
  const { semesterConfig: term, bells, slots } = schedule
  if (!civil(version.generatedAt.slice(0, 10)) || schedule.generatedAt !== version.generatedAt || diff.generatedAt !== version.generatedAt
    || schedule.contentHash !== version.contentHash || diff.currentHash !== version.contentHash || slots.length !== version.slotCount
    || ![term.semesterStart, term.semesterEnd, term.evenWeekStart].every(civil) || term.semesterStart > term.semesterEnd
    || weekday(term.evenWeekStart) !== 1 || !slots.every(validDates)
    || bells.some(({ pair, start, end }, i) => pair !== i + 1 || start >= end || (i > 0 && bells[i - 1].end > start))) throw inconsistent()
  normalizeHttpsUrl(term.folderUrl)
  verifyFacets(schedule)
  verifyDiff(snapshot)
  if (await contentHash(schedule) !== version.contentHash) throw inconsistent()
  return snapshot
}

export async function verifySnapshot(value: unknown): Promise<Snapshot> {
  if (!schema.snapshot(value)) throw inconsistent()
  return verifyPublication(value)
}

export function initialNativeState(snapshot: Snapshot): NativeState {
  return {
    schemaVersion: 1, revision: 1, timeZone: 'Europe/Minsk', snapshot,
    active: null, profiles: [], homeKey: '', density: 'standard', tourDone: false,
    appearance: { palette: 'graphite', mode: 'system' },
    notifications: { enabled: false, leadMinutes: 5 }, selection: [],
  }
}

export function buildSelection(slots: Slot[], active: Filters | null): NativeState['selection'] {
  if (!active) return []
  return slots.filter(s => matches(s, active)).sort(byTime)
    .map(s => ({ id: s.id, title: widgetSubject(s.discipline), room: roomLabel(s) }))
}

export type NativePreferences = Pick<NativeState, 'active' | 'profiles' | 'homeKey' | 'density' | 'tourDone' | 'appearance' | 'notifications'>
export type NativeEdit = (current: NativePreferences) => Partial<NativePreferences> & { snapshot?: Snapshot }

// A week toggle alone does not narrow the audience. Changing to a faculty-wide
// home/profile must not silently widen a previously granted reminder selection.
export const facultyScope = (active: Filters) => !textKey(active.q) && facetKeys.every(key => !active[key].length)

/** Re-run the intent against the latest confirmed record, not a captured copy of it. */
export function nextNativeState(current: NativeState, edit: NativeEdit): NativeState {
  const { snapshot: publication, ...preferences } = edit(current)
  const snapshot = publication && freshness(publication.version, current.snapshot.version) === 'newer'
    ? publication : current.snapshot
  const changed = (Object.keys(preferences) as (keyof NativePreferences)[])
    .filter(key => canonical(preferences[key]) !== canonical(current[key]))
  if (!changed.length && snapshot === current.snapshot) return current
  const next = { ...current, ...preferences, snapshot, revision: current.revision + 1 }
  if (!next.active || (facultyScope(next.active) && (!current.active || !facultyScope(current.active)))) {
    next.notifications = { ...next.notifications, enabled: false }
  }
  if (changed.includes('active') || snapshot !== current.snapshot) next.selection = buildSelection(snapshot.schedule.slots, next.active)
  return next
}

// The bookmark editor emits a list. Preserve any unrelated pins or home change
// committed by a competing writer, including on a retry after a failed save.
export function bookmarkEdit(before: Profile[], after: Profile[], home: string, nextHome: string): NativeEdit {
  const key = (p: Profile) => profileKey(p.filters)
  const original = new Map(before.map(p => [key(p), p.name]))
  const remaining = new Set(after.map(key))
  const removed = new Set([...original.keys()].filter(k => !remaining.has(k)))
  const added = after.filter(p => original.get(key(p)) !== p.name)
  const replaced = new Set(added.map(key))
  return current => {
    const profiles = [...added, ...current.profiles.filter(p => !removed.has(key(p)) && !replaced.has(key(p)))]
    const chosen = home === nextHome || (removed.has(home) && !nextHome) ? current.homeKey : nextHome
    return { profiles, homeKey: profiles.some(p => key(p) === chosen) ? chosen : '' }
  }
}

async function checkedState(value: unknown, rebuildSelection = false) {
  if (!schema.state(value)) throw new Error('Invalid native state')
  // Capture the same generation that we validate before yielding to Web Crypto.
  let state = value
  let encoded = bounded(JSON.stringify(value), byteLimits.state)
  const { active, profiles, homeKey, snapshot, selection } = value
  if ((active && !validFilters(active)) || !validProfiles(profiles)) throw new Error('Invalid filters')
  const keys = new Set(profiles.map(p => profileKey(p.filters)))
  if (keys.size !== profiles.length || (homeKey && !keys.has(homeKey))
    || profiles.some(p => cleanName(p.name) !== p.name)) throw new Error('Invalid saved profiles')
  // Exact positional equality with the projection of unique, verified slots
  // checks membership, completeness, uniqueness, order and both display strings.
  const expected = buildSelection(snapshot.schedule.slots, active)
  if (selection.length !== expected.length || expected.some(({ id, title, room }, i) =>
    selection[i].id !== id || selection[i].title !== title || selection[i].room !== room)) {
    // Only hydration may rederive a stale index. Never relax validation of a
    // commit or trust display strings supplied in place of the projection.
    if (!rebuildSelection) throw new Error('Invalid selection')
    state = { ...value, selection: expected }
    encoded = bounded(JSON.stringify(state), byteLimits.state)
  }
  await verifyPublication(snapshot)
  return { state, encoded }
}

export async function validateNativeState(value: unknown): Promise<NativeState> {
  return (await checkedState(value)).state
}

export async function serializeNativeState(state: NativeState) {
  return (await checkedState(state)).encoded
}

export async function deserializeNativeState(input: string | Uint8Array, { rebuildSelection = false } = {}) {
  return (await checkedState(parseStrictJson(input), rebuildSelection)).state
}
