import { useMemo, useState } from 'react'
import { ArrowRight, BookMarked, Check, Download, ExternalLink, History, Palette, Share2 } from 'lucide-react'
import { filterTitle, matches, type Filters } from './lib/filters'
import { calendar, downloadCalendar } from './lib/ics'
import type { Diff, MutableField, Schedule, Slot, Snapshot } from './lib/model'
import { themes, themeKeys, type Theme } from './lib/themes'
import { days, effective, timeLabel } from './lib/time'
import { groupLabel } from './lib/windows'
import { Row, Segments, Sheet } from './ui'

export type Extra = 'more' | 'themes' | 'profiles' | 'calendar' | 'diff'
export function More({ show, share, close, theme }: {
  show: (sheet: Extra) => void; share: () => void; close: () => void; theme: Theme
}) {
  return <Sheet title="Ещё" close={close}>
    <Row click={() => show('profiles')}><BookMarked size={20} />Мои профили</Row>
    <Row click={() => show('themes')}><Palette size={20} />Оформление · {themes[theme][0]}</Row>
    <Row click={share}><Share2 size={20} />Поделиться расписанием</Row>
    <Row click={() => show('calendar')}><Download size={20} />Экспорт в календарь</Row>
    <Row click={() => show('diff')}><History size={20} />Изменения и источники</Row>
    <p className="note">Время Минска, UTC+3. После первой загрузки расписание доступно без интернета.</p>
  </Sheet>
}

export function Themes({ value, change, close }: { value: Theme; change: (t: Theme) => void; close: () => void }) {
  return <Sheet title="Оформление" close={close}>
    {themeKeys.map(k => <button key={k} className="row" aria-pressed={k === value} onClick={() => change(k)}>
      <span className="flex items-center gap-3"><span className="swatch" style={{ backgroundColor: themes[k][1], color: themes[k][2] }} />{themes[k][0]}</span>
      {k === value && <Check size={20} />}
    </button>)}
  </Sheet>
}

export function ExportSheet({ data, slots, filters, close }: { data: Schedule; slots: Slot[]; filters: Filters; close: () => void }) {
  const { ics, events, skipped } = useMemo(() => calendar(data, slots, filters.p), [data, slots, filters.p])
  return <Sheet title="Экспорт в календарь" close={close}>
    <h3>{filterTitle(filters)}</h3>
    <p>{data.semesterConfig.semesterStart} — {data.semesterConfig.semesterEnd}</p>
    <p className="note">Событий и серий: {events}. Время Минска. Файл содержит занятия за семестр, соответствующие фильтрам.</p>
    {!!skipped && <p className="note">Пропущено занятий: {skipped}. Не удалось однозначно определить даты, неделю или время.</p>}
    <button className="primary w-full" disabled={!events} onClick={() => downloadCalendar(ics)}>Скачать .ics</button>
  </Sheet>
}

const captions: Record<MutableField, string> = {
  roomRaw: 'Аудитория', building: 'Корпус', teachers: 'Преподаватели', start: 'Начало', end: 'Окончание', altTime: 'Особое время',
}
function value(slot: Slot, field: MutableField) {
  if (field === 'teachers') return slot.teachers.join(', ') || '—'
  if (field === 'altTime') return slot.altTime ? timeLabel(slot.altTime) : '—'
  return slot[field] ?? '—'
}
function Changed({ change }: { change: Diff['changed'][number] }) {
  const { before, after, fields } = change
  return <article className="change">
    <strong>{after.discipline}</strong><small>{days[after.weekday - 1]} · {after.groupKeys.map(groupLabel).join(', ')}</small>
    {fields.map(f => <div key={f}><span className="muted">{captions[f]}</span>
      <div className="before-after flex items-center gap-2"><span>{value(before, f)}</span><ArrowRight size={17}/><span>{value(after, f)}</span></div>
    </div>)}
  </article>
}
export function DiffSheet({ snapshot, filters, close }: { snapshot: Snapshot; filters: Filters; close: () => void }) {
  const [scope, setScope] = useState<'profile' | 'all'>('profile')
  const { diff, schedule } = snapshot
  const show = (s: Slot) => scope === 'all' || matches(s, filters)
  const changes = diff.changed.filter(c => show(c.before) || show(c.after))
  const added = diff.added.filter(show), removed = diff.removed.filter(show)
  const generated = new Date(schedule.generatedAt).toLocaleString('ru-RU', {
    timeZone: 'Europe/Minsk', dateStyle: 'medium', timeStyle: 'short',
  })
  return <Sheet title="Изменения" close={close}>
    <Segments label="Область изменений" value={scope} onChange={setScope}
      options={[[ 'profile', 'Только мой профиль' ], ['all', 'Весь факультет']]} />
    {!changes.length && !added.length && !removed.length && <p className="note">
      {diff.previousHash ? 'Для этого выбора изменений нет.' : 'Это первая версия расписания. Изменений пока нет.'}
    </p>}
    {changes.map(c => <Changed key={c.id} change={c} />)}
    {[...added, ...removed].map(s => <article className="change" key={s.id}>
      <strong>{added.includes(s) ? 'Добавлено' : 'Убрано'} · {s.discipline}</strong>
      <small>{days[s.weekday - 1]}, {timeLabel(effective(s))} · {s.roomRaw ?? '—'} · {s.groupKeys.map(groupLabel).join(', ')}</small>
      <small>{s.teachers.join(', ')}</small>
    </article>)}
    <h3>Источники</h3><p className="muted">Синхронизация: {generated} · Минск</p>
    {schedule.syncWarnings.map(w => <p className="note" key={w}>{w}</p>)}
    {schedule.books.map(book => <a key={book.id} className="row" target="_blank" rel="noreferrer"
      href={`https://drive.google.com/file/d/${encodeURIComponent(book.id)}/view`}>
      <span>{book.name}</span><ExternalLink size={17} /></a>)}
    <a className="row link" href={schedule.semesterConfig.folderUrl} target="_blank" rel="noreferrer">Папка ФПМИ БГУ <ExternalLink size={18} /></a>
  </Sheet>
}
