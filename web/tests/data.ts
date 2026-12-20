import { readFileSync } from 'node:fs'
import type { Semester, Slot, Snapshot } from '../src/lib/model'
import { groupProfile } from '../src/lib/profiles'

const read = (name: string) => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8'))
export const snapshot: Snapshot = { schedule: read('schedule'), diff: read('diff'), version: read('version') }
export const { schedule: live } = snapshot
export const initialProfile = { name: '1 курс, 12А', filters: groupProfile('1', '12', 'А') }

// Anchor arithmetic to the published v1.1 example, not to this morning's mutable assignments.
export const config: Semester = {
  ...live.semesterConfig, year: '2026-2027', term: 'autumn', evenWeekStart: '2026-09-07',
  semesterStart: '2026-09-01', semesterEnd: '2026-12-31',
}
export const data = { ...live, semesterConfig: config }
export function teachingSample(slots: Slot[]) {
  const slot = slots.find(s => s.teachers.length > 0 && s.rooms.length === 1 && s.groups.length === 1 && s.groups[0].subgroup)
  if (!slot) throw new Error('Expected at least one taught subgroup with a known room in the faculty dataset')
  return slot
}
export const sample = teachingSample(live.slots)
export const mondaySlot: Slot = {
  ...sample, weekday: 1, start: data.bells[0].start, end: data.bells[0].end, altTime: null,
  phase: 'every', bounds: { from: null, to: null }, explicitDates: [], ambiguities: [],
}
