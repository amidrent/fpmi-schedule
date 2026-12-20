import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Clock3, DoorOpen, Info, Users } from 'lucide-react'
import { formatRoom, groupSummary, lessonMeta, numberLabel, roomLabel, subject, type Clock } from './lib/agenda'
import { blank, matches, roomOptions, textKey, type Filters } from './lib/filters'
import { kinds, phaseNames, type Schedule, type Slot } from './lib/model'
import { groupFromKey, roomProfile, streamProfile, teacherProfile } from './lib/profiles'
import { byTime, dayLabel, days, effective, limits, longDays, timeLabel } from './lib/time'
import { groupKeys, groupLabel, groupTarget, teacherTarget, type Target } from './lib/windows'
import { Row, SearchField, Sheet } from './ui'
import { Rooms, Windows } from './Windows'

// Keep the course separator: group 12А must not also match course 1, group 2А.
const groupTerm = (value: string) => value.toLowerCase().replace(/группа|[\s,]/gu, '').replace(/-([аб])$/u, '$1')

export function SearchSheet({ data, details, preview, close }: {
  data: Schedule; details: (s: Slot) => void; preview: (f: Filters) => void; close: () => void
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
  const teachers = data.facets.teachers.filter(t => textKey(t).includes(key)).slice(0, 3)
  const rooms = data.facets.rooms.filter(r => textKey(r).includes(key) || textKey(r.split(' ').reverse().join(' ')).includes(key)).slice(0, 3)
  const keys = useMemo(() => groupKeys(data), [data])
  const groupQuery = groupTerm(query)
  const groups = keys.filter(g => [g, groupLabel(g), g.split('-').slice(1).join('')].some(v => groupTerm(v) === groupQuery))
  const streams = data.facets.streams.filter(s => key.length >= 3 && textKey(s).includes(key))
  const found = results.length + teachers.length + rooms.length + groups.length + streams.length
  return <Sheet title="Поиск" close={close} tall scrollKey={query} toolbar={
    <SearchField focus label="Поиск по предмету, группе, преподавателю или аудитории" placeholder="Поиск по расписанию"
      value={query} change={q => { setLimit(40); setQuery(q) }} />
  }>
    <p className="note" role="status">{key ? (found ? `Найдено: ${found}` : 'Ничего не найдено. Измените запрос.')
      : `Поиск по всем курсам: ${numberLabel(data.slots.length, 'занятие', 'занятия', 'занятий')}`}</p>
    {key && <>
      {teachers.map(t => <Row key={t} icon={Users} click={() => preview(teacherProfile(t))}>{t}</Row>)}
      {rooms.map(r => <Row key={r} icon={DoorOpen} click={() => preview(roomProfile(r))}>{formatRoom(r)}</Row>)}
      {groups.map(g => <Row key={g} icon={Users} click={() => preview(groupFromKey(g))}>{groupLabel(g)}</Row>)}
      {streams.map(s => <Row key={s} icon={Users} click={() => preview(streamProfile(s))}>{s}</Row>)}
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

export function GroupLinks({ slot, preview }: { slot: Slot; preview: (filters: Filters) => void }) {
  return <div className="lesson-groups pills">
    <span>{slot.course} курс</span>
    {slot.groupKeys.map(g => <button key={g} className="pill" aria-label={groupLabel(g)}
      onClick={() => preview(groupFromKey(g))}>{g.split('-').slice(1).join('')}</button>)}
  </div>
}

const issues: Record<string, string> = {
  'phase-conflict': 'Уточнить неделю', 'kind-conflict': 'Указано несколько типов занятия',
  'time-unknown': 'Время не распознано', 'dates-ambiguous': 'Даты требуют уточнения',
  'bounds-ambiguous': 'Период занятий требует уточнения',
}

export function LessonNotes({ slot }: { slot: Slot }) {
  const warnings = slot.ambiguities.filter(code => code !== 'kind-unknown' && code !== 'phase-unknown')
  const dates = slot.explicitDates.length > 0 && <p>Только: {slot.explicitDates.map(d => dayLabel(d)).join(', ')}</p>
  // An explicit list is useful on its own, but not a warning.
  if (!warnings.length) return dates ? <section aria-label="Примечания">{dates}</section> : null
  return <details open>
    <summary><Info size={18} />Примечания<ChevronDown size={18} /></summary>
    {dates}
    {warnings.map(code => <p className="note" key={code}>{issues[code] || code}</p>)}
  </details>
}

export function LessonSheet({ slot, data, day, now, close, preview, hint }: {
  slot: Slot; data: Schedule; day: string; now: Clock; close: () => void; preview: (f: Filters, day: string) => void; hint?: string
}) {
  const [plan, setPlan] = useState(false)
  const [participants, setParticipants] = useState<Target[]>()
  const pair = data.bells.find(b => b.start === effective(slot).start)?.pair
  const weekly = !slot.explicitDates.length && !slot.ambiguities.includes('dates-ambiguous')
  const meta = [slot.kind !== 'other' && kinds[slot.kind], weekly && phaseNames[slot.phase]].filter(Boolean).join('. ')
  const { from, to } = limits(slot, data.semesterConfig)
  const streams = [...new Set(slot.groups.map(g => g.stream).filter(Boolean))]
  const departments = [...new Set(slot.groups.map(g => g.department).filter(Boolean))]
  function windows() {
    setParticipants([...slot.groupKeys.slice(0, 1).map(groupTarget), ...slot.teachers.slice(0, 1).map(teacherTarget)])
  }
  return <Sheet title={pair ? `${pair}-я пара` : 'Занятие'} close={close}
    footer={<button className="primary" onClick={windows}>Найти окно</button>}>
    <h2>{subject(slot.discipline)}</h2>
    {subject(slot.discipline) !== slot.discipline && <small>В расписании: {slot.discipline}</small>}
    {meta && <p className="note">{meta}</p>}
    <p className="detail-time"><Clock3 size={18} />{longDays[slot.weekday - 1]}, {timeLabel(effective(slot))}</p>
    {hint && <p className="note">{hint}</p>}
    {slot.altTime && <p className="note">Время в сетке: {timeLabel(slot)}</p>}
    <h3>Преподаватели</h3>
    {slot.teachers.map(t => <Row key={t} click={() => preview(teacherProfile(t), day)}>{t}</Row>)}
    {!slot.teachers.length && <p>Не указаны</p>}
    <h3>Аудитория</h3>
    {roomOptions(slot).map(r => <Row key={r} icon={DoorOpen} click={() => preview(roomProfile(r), day)}>{formatRoom(r)}</Row>)}
    {slot.building === 'ГК' && slot.rooms.length === 1 && slot.roomNumber &&
      <button className="pill" onClick={() => setPlan(true)}><DoorOpen size={18} />Показать на плане</button>}
    {slot.rooms.length > 1 && <p className="note">В книге: {slot.roomRaw}</p>}
    {!slot.rooms.length && !slot.roomRaw && <p>Не указана</p>}
    <h3>Группы и поток</h3>
    <GroupLinks slot={slot} preview={f => preview(f, day)} />
    {streams.map(s => s && <Row key={s} click={() => preview(streamProfile(s, slot.course), day)}>{s}</Row>)}
    {!!departments.length && <p>Кафедра: {departments.join(', ')}</p>}
    <h3>Период</h3>
    <p>{dayLabel(from)} — {dayLabel(to)}</p>
    <LessonNotes slot={slot} />
    {plan && <Rooms {...{ data, now, preview }} date={day} focus={slot} close={() => setPlan(false)} />}
    {participants && <Windows {...{ data, now, preview }} date={day} selected={participants}
      setSelected={setParticipants} close={() => setParticipants(undefined)} />}
  </Sheet>
}
