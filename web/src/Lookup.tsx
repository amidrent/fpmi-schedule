import { useMemo, useState } from 'react'
import { ChevronRight, Clock3, DoorOpen, Info, Users } from 'lucide-react'
import { formatRoom, groupSummary, lessonMeta, numberLabel, roomLabel, subject } from './lib/agenda'
import { blank, matches, roomOptions, textKey, type Filters } from './lib/filters'
import { kinds, phaseNames, type Schedule, type Slot } from './lib/model'
import { teacherProfile } from './lib/profiles'
import { byTime, dayLabel, days, effective, limits, longDays, timeLabel } from './lib/time'
import { Row, SearchField, Sheet } from './ui'

export function SearchSheet({ data, details, choose, close }: {
  data: Schedule; details: (s: Slot) => void; choose: (f: Filters) => void; close: () => void
}) {
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(40)
  const key = textKey(query)
  const results = useMemo(() => {
    if (!key) return []
    const f = { ...blank(), q: key }
    return data.slots.filter(s => matches(s, f) || textKey(subject(s.discipline)).includes(key) || textKey(roomLabel(s)).includes(key))
      .sort((a, b) => a.weekday - b.weekday || byTime(a, b))
  }, [key, data])
  const teachers = data.facets.teachers.filter(t => textKey(t).includes(key))
  const rooms = data.facets.rooms.filter(r => textKey(r).includes(key) || textKey(r.split(' ').reverse().join(' ')).includes(key))
  return <Sheet title="Поиск" close={close} tall toolbar={
    <SearchField focus label="Поиск по предмету, группе, преподавателю или аудитории" placeholder="Поиск по расписанию"
      value={query} change={q => { setLimit(40); setQuery(q) }} />
  }>
    <p className="note" role="status">{key ? (results.length ? `Найдено: ${results.length}` : 'Ничего не найдено. Измените запрос.')
      : `Поиск по всем курсам: ${numberLabel(data.slots.length, 'занятие', 'занятия', 'занятий')}`}</p>
    {key && <>
      {teachers.slice(0, 3).map(t => <Row key={t} icon={Users} click={() => choose(teacherProfile(t))}>{t}</Row>)}
      {rooms.slice(0, 3).map(r => <Row key={r} icon={DoorOpen} click={() => choose({ ...blank(), r: [r] })}>{formatRoom(r)}</Row>)}
      {results.slice(0, limit).map(s => <button key={s.id} className="row result" onClick={() => details(s)}>
        <span><strong>{subject(s.discipline)}</strong>
          <small>{days[s.weekday - 1]}, {timeLabel(effective(s))}, {roomLabel(s)}</small>
          <small>{lessonMeta(s)}</small><small>{groupSummary(s)}</small>
        </span><ChevronRight size={18} />
      </button>)}
      {results.length > limit && <button className="primary" onClick={() => setLimit(limit + 40)}>Показать ещё</button>}
    </>}
  </Sheet>
}

const issues: Record<string, string> = {
  'phase-conflict': 'Уточнить неделю', 'phase-unknown': 'Неделя не отмечена в книге',
  'kind-unknown': 'Тип занятия не указан', 'kind-conflict': 'Указано несколько типов занятия',
  'time-unknown': 'Время не распознано', 'dates-ambiguous': 'Даты требуют уточнения',
  'bounds-ambiguous': 'Период занятий требует уточнения',
}

export function LessonSheet({ slot, data, close, choose, windows, plan, hint }: {
  slot: Slot; data: Schedule; close: () => void; choose: (f: Filters) => void; windows: () => void; plan: () => void; hint?: string
}) {
  const pair = data.bells.find(b => b.start === effective(slot).start)?.pair
  const { from, to } = limits(slot, data.semesterConfig)
  const streams = [...new Set(slot.groups.map(g => g.stream).filter(Boolean))]
  const departments = [...new Set(slot.groups.map(g => g.department).filter(Boolean))]
  return <Sheet title={pair ? `${pair}-я пара` : 'Занятие'} close={close}
    footer={<button className="primary" onClick={windows}>Найти окно</button>}>
    <h2>{subject(slot.discipline)}</h2>
    {subject(slot.discipline) !== slot.discipline && <small>В расписании: {slot.discipline}</small>}
    <p className="note">{slot.kind !== 'other' && `${kinds[slot.kind]}. `}{phaseNames[slot.phase]}{slot.phaseInferred && ' (по умолчанию)'}</p>
    <p className="detail-time"><Clock3 size={18} />{longDays[slot.weekday - 1]}, {timeLabel(effective(slot))}</p>
    {hint && <p className="note">{hint}</p>}
    {slot.altTime && <p className="note">Время в сетке: {timeLabel(slot)}</p>}
    <h3>Преподаватели</h3>
    {slot.teachers.map(t => <Row key={t} click={() => choose(teacherProfile(t))}>{t}</Row>)}
    {!slot.teachers.length && <p>Не указаны</p>}
    <h3>Аудитория</h3>
    {roomOptions(slot).map(r => <Row key={r} icon={DoorOpen} click={() => choose({ ...blank(), r: [r] })}>{formatRoom(r)}</Row>)}
    {slot.building === 'ГК' && slot.rooms.length === 1 && slot.roomNumber &&
      <button className="pill" onClick={plan}><DoorOpen size={18} />Показать на плане</button>}
    {slot.rooms.length > 1 && <p className="note">В книге: {slot.roomRaw}</p>}
    {!slot.rooms.length && !slot.roomRaw && <p>Не указана</p>}
    <h3>Группы и поток</h3>
    <p>{groupSummary(slot)}</p>
    {streams.map(s => <p className="note" key={s}>{s}</p>)}
    {!!departments.length && <p>Кафедра: {departments.join(', ')}</p>}
    <h3>Период</h3>
    <p>{dayLabel(from)} — {dayLabel(to)}</p>
    {!!slot.explicitDates.length && <p>Только: {slot.explicitDates.map(d => dayLabel(d)).join(', ')}</p>}
    {!!slot.ambiguities.length && <details><summary><Info size={18} /> Примечания ({slot.ambiguities.length})</summary>
      {slot.ambiguities.map(code => <p className="note" key={code}>{issues[code] || code}</p>)}
    </details>}
  </Sheet>
}
