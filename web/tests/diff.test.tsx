import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { DiffSheet } from '../src/Extras'
import { blank } from '../src/lib/filters'
import type { Diff } from '../src/lib/model'
import { sample, snapshot } from './data'

it('keeps a moved lesson in the old and new profiles and shows both sets of mutable attributes', () => {
  const before = { ...sample, roomRaw: '440', rooms: ['ГК 440'], start: '08:15' }
  const teachers = snapshot.schedule.facets.teachers.filter(t => !before.teachers.includes(t)).slice(0, 1)
  const after = { ...before, roomRaw: '438', rooms: ['ГК 438'], start: '09:50', teachers }
  const diff: Diff = { ...snapshot.diff, added: [], removed: [], changed: [
    { id: before.id, before, after, fields: ['roomRaw', 'start', 'teachers'] },
  ] }
  const render = (room: string) => renderToStaticMarkup(
    <DiffSheet snapshot={{ ...snapshot, diff }} filters={{ ...blank(), r: [room] }} close={() => {}} />,
  )
  for (const room of [before.rooms[0], after.rooms[0]]) {
    const html = render(room)
    for (const value of ['440', '438', '08:15', '09:50', before.teachers[0], teachers[0] ?? '—']) expect(html).toContain(value)
    expect(html.match(/class="before-after /g)).toHaveLength(3)
  }
  expect(render('ГК 126')).not.toContain('class="before-after ')
})
