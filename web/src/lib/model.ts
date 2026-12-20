export interface Semester {
  year: string
  term: 'autumn' | 'spring'
  semesterStart: string
  semesterEnd: string
  evenWeekStart: string
  folderUrl: string
  bookIds?: Record<string, string>
}

export type Parity = 'even' | 'odd'
export type Phase = Parity | 'every' | 'conflict'
export type Week = Parity | 'all'
export const kinds = {
  lecture: 'Лекция', practice: 'Практика', lab: 'Лабораторная', ksr: 'КСР', other: 'Другое',
}
export type Kind = keyof typeof kinds
export const phaseNames: Record<Phase, string> = {
  even: 'Чётная неделя', odd: 'Нечётная неделя', every: 'Каждую неделю', conflict: 'Уточнить неделю',
}
export interface Group {
  group: string
  subgroup: string | null
  stream: string | null
  department?: string
}
export interface Interval {
  start: string | null
  end: string | null
}
export interface Bell {
  pair: number
  start: string
  end: string
}
export interface Slot extends Interval {
  id: string
  course: number
  weekday: number // ISO weekday: 1 = Monday
  discipline: string
  kind: Kind
  phase: Phase
  phaseInferred: boolean
  ambiguities: string[]
  groupKeys: string[]
  groups: Group[]
  teachers: string[]
  roomRaw: string | null
  building: string
  roomNumber: string | null
  rooms: string[]
  bounds: { from: string | null; to: string | null }
  explicitDates: string[]
  altTime: Interval | null
}
export interface Schedule {
  schemaVersion: 1
  generatedAt: string
  contentHash: string
  semesterConfig: Semester
  slots: Slot[]
  books: { id: string; name: string; course: number; semester: number }[]
  syncWarnings: string[]
  facets: {
    courses: number[]; groups: string[]; subgroups: string[]; streams: string[]; departments: string[]
    teachers: string[]; disciplines: string[]; kinds: Kind[]; buildings: string[]; rooms: string[]
  }
  bells: Bell[]
}
export type MutableField = 'start' | 'end' | 'altTime' | 'roomRaw' | 'building' | 'teachers'
export interface Diff {
  generatedAt: string
  previousHash: string | null
  currentHash: string
  added: Slot[]
  removed: Slot[]
  changed: { id: string; before: Slot; after: Slot; fields: MutableField[] }[]
}
export interface Version {
  schemaVersion: 1
  generatedAt: string
  slotCount: number
  contentHash: string
  diffCount: number
}
export interface Snapshot { schedule: Schedule; diff: Diff; version: Version }
