import { useMemo, useState } from 'react'
import { ArrowRight, ExternalLink, RefreshCw, RotateCcw, Share2 } from 'lucide-react'
import { endpoints } from './lib/endpoints'
import { matches, type Filters } from './lib/filters'
import { calendar, downloadCalendar } from './lib/ics'
import type { Diff, MutableField, Schedule, Slot, Snapshot } from './lib/model'
import { isCapacitor } from './lib/native'
import { dayLabel, days, effective, timeLabel } from './lib/time'
import { groupSummary, numberLabel } from './lib/agenda'
import { cleanName, profileLabel, subjectChoices } from './lib/profiles'
import { Row, Segments, Sheet } from './ui'
import type { useAppUpdate } from './useSchedule'

export function AboutSheet({ data, url, close, replay, update }: {
  data: Schedule; url: string; close: () => void; replay: () => void; update: ReturnType<typeof useAppUpdate>
}) {
  const [status, setStatus] = useState('')
  const version = `Версия ${update.version}`
  const message = {
    idle: '', checking: 'Проверяем…', 'up-to-date': 'Последняя версия',
    available: update.apk ? `Версия ${update.apk.version}` : 'Готово, обновить',
    offline: 'Нет интернета', error: 'Не удалось проверить',
    staged: 'Готово — применится при следующем запуске', 'needs-apk': 'Нужен новый APK',
  }[update.status]
  async function share() {
    try {
      if (navigator.share) return await navigator.share({ title: 'Расписание ФПМИ БГУ', url })
      await navigator.clipboard.writeText(url)
      setStatus('Ссылка скопирована')
    } catch (e) {
      if (!(e instanceof DOMException && e.name === 'AbortError')) setStatus('Скопируйте ссылку вручную')
    }
  }
  return <Sheet title="О приложении" close={close}>
    <h2>Расписание ФПМИ БГУ</h2>
    <p className="note">Независимый клиент расписания факультета. Время Минска, UTC+3. Профили и расписание хранятся на этом устройстве.</p>
    <p>{numberLabel(data.slots.length, 'занятие', 'занятия', 'занятий')} за {data.semesterConfig.year} учебный год</p>
    <p className="note">Обновлено {new Date(data.generatedAt).toLocaleString('ru-RU', { timeZone: 'Europe/Minsk', dateStyle: 'long', timeStyle: 'short' })}</p>
    <span role="status" className="sr-only">{message || version}</span>
    {isCapacitor() ? <>
      {update.boot && <p className="note">APK {update.boot.versionName} ({update.boot.versionCode})<br />Веб-версия {update.boot.bundleVersion}</p>}
      <Row icon={RefreshCw} trailing={null} click={update.checkNow}>
        Проверить обновления<small>{message}</small>
      </Row>
      {update.status === 'needs-apk' && <a className="row" href={endpoints().releasesUrl} target="_blank" rel="noopener noreferrer">
        <span className="row-label">Открыть страницу выпусков</span><ExternalLink size={18} />
      </a>}
    </> : update.apk ? <a className="row" href={update.apk.apkUrl} target="_blank" rel="noreferrer">
      <span className="icon-well"><RefreshCw size={20} /></span>
      <span className="row-label">Скачать обновление<small>{message}</small></span>
      <span className="row-value">Сейчас {update.version}</span><ExternalLink size={17} />
    </a> : <Row icon={RefreshCw} value={version} trailing={null} click={update.ready ? update.applyUpdate : update.checkNow}>
      {update.ready ? 'Обновить сейчас' : 'Проверить обновления'}
      <small>{message}</small>
    </Row>}
    <a className="row" href={data.semesterConfig.folderUrl} target="_blank" rel="noreferrer">Открыть источник <ExternalLink size={18} /></a>
    <Row icon={RotateCcw} click={replay}>Пройти обучение заново</Row>
    <Row icon={Share2} click={share}>Поделиться расписанием</Row>
    <p role="status" className="note">{status}</p>
    {status && <input className="well" aria-label="Ссылка" value={url} readOnly onFocus={e => e.target.select()} />}
  </Sheet>
}

export function ExportSheet({ data, slots, filters, close }: { data: Schedule; slots: Slot[]; filters: Filters; close: () => void }) {
  const { ics, events, skipped } = useMemo(() => calendar(data, slots, filters.p), [data, slots, filters.p])
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState('')
  async function download() {
    setSaving(true); setStatus('')
    try {
      await downloadCalendar(ics)
      if (isCapacitor()) setStatus('Календарь сохранён')
    } catch (error) {
      if ((error as { code?: string } | null)?.code !== 'CANCELLED') setStatus('Не удалось сохранить календарь. Попробуйте ещё раз.')
    } finally { setSaving(false) }
  }
  return <Sheet title="Экспорт в календарь" close={close}>
    <h3>{profileLabel(filters)}</h3>
    {filters.a.length > 0 && <p className="note">Предметы: {subjectChoices(filters.a).map(([label]) => label).join(', ')}</p>}
    <p>{dayLabel(data.semesterConfig.semesterStart, 'long')} — {dayLabel(data.semesterConfig.semesterEnd, 'long')}</p>
    <p className="note">Событий и серий: {events}. Время Минска. Файл содержит занятия за семестр, соответствующие фильтрам.</p>
    {!!skipped && <p className="note">Пропущено занятий: {skipped}. Не удалось однозначно определить даты, неделю или время.</p>}
    <button className="primary w-full" disabled={!events || saving} onClick={download}>{isCapacitor() ? 'Сохранить .ics' : 'Скачать .ics'}</button>
    {status && <p className="note" role="status">{status}</p>}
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
    <strong>{after.discipline}</strong><small>{days[after.weekday - 1]}, {groupSummary(after)}</small>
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
  return <Sheet title="История изменений" close={close}>
    <Segments label="Область изменений" value={scope} onChange={setScope}
      options={[[ 'profile', 'Только мой профиль' ], ['all', 'Весь факультет']]} />
    {!changes.length && !added.length && !removed.length && <p className="note">
      {diff.previousHash ? 'Для этого выбора изменений нет.' : 'Это первая версия расписания. Изменений пока нет.'}
    </p>}
    {changes.map(c => <Changed key={c.id} change={c} />)}
    {[...added, ...removed].map(s => <article className="change" key={s.id}>
      <strong>{added.includes(s) ? 'Добавлено' : 'Убрано'}: {s.discipline}</strong>
      <small>{days[s.weekday - 1]}, {timeLabel(effective(s))}, {s.roomRaw ?? '—'}</small>
      <small>{groupSummary(s)}</small>
      <small>{s.teachers.join(', ')}</small>
    </article>)}
    <h3>Источники</h3><p className="muted">Синхронизация: {generated} по Минску</p>
    {schedule.books.map(book => <a key={book.id} className="row" target="_blank" rel="noreferrer"
      href={`https://drive.google.com/file/d/${encodeURIComponent(book.id)}/view`}>
      <span>{cleanName(book.name)}</span><ExternalLink size={17} /></a>)}
    <a className="row link" href={schedule.semesterConfig.folderUrl} target="_blank" rel="noreferrer">Папка ФПМИ БГУ <ExternalLink size={18} /></a>
  </Sheet>
}
