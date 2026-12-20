import { useEffect, useMemo, useState } from 'react'
import { ChevronRight, Plus, X } from 'lucide-react'
import { textKey, type Filters } from './lib/filters'
import type { Bell, Schedule, Slot, Week } from './lib/model'
import { addDays, dayLabel, days, inTerm, longDays, monday, parity, timeLabel, weekday } from './lib/time'
import { freeRooms, freeWindows, groupTarget, targetLabel, targets, teacherTarget, type Period, type Target } from './lib/windows'
import { Choice, SearchField, Segments, Sheet, weekOptions } from './ui'
import { backHandler, haptic } from './lib/telegram'

const modes = [['regular', 'Регулярно'], ['date', 'На дату'], ['week', 'На неделю']] as const
type Mode = typeof modes[number][0]
type RoomChoice = { period: Period; bell: Bell }

export function suggestedTargets(data: Schedule, f: Filters, lesson?: Slot): Target[] {
  if (lesson) return [...lesson.groupKeys.slice(0, 1).map(groupTarget), ...lesson.teachers.slice(0, 1).map(teacherTarget)]
  const available = targets(data)
  const initial = new Set<Target>(f.t.map(teacherTarget))
  for (const course of f.c) for (const group of f.g) for (const sub of f.sg.length ? f.sg : ['']) {
    const key = groupTarget(`${course}-${group}${sub ? `-${sub}` : ''}`)
    if (available.includes(key)) initial.add(key)
  }
  if (!initial.size) return []
  if (initial.size === 1) {
    const first = [...initial][0]
    const sibling = groupTarget(first.slice(2).replace(/-[АБ]$/, first.endsWith('А') ? '-Б' : '-А'))
    if (first.startsWith('g:') && available.includes(sibling)) initial.add(sibling)
  }
  return [...initial]
}

function periodLabel(period: Period) {
  if ('date' in period) return `${days[weekday(period.date) - 1]}, ${dayLabel(period.date)}`
  return longDays[period.weekday - 1]
}
function Rooms({ data, choice, close }: { data: Schedule; choice: RoomChoice; close: () => void }) {
  const { period, bell } = choice
  const rooms = freeRooms(data, period, bell)
  return <Sheet title="Свободные аудитории" close={close}>
    <h3>{periodLabel(period)} · {bell.pair}-я пара</h3>
    <p className="mono muted">{timeLabel(bell)}</p>
    {Object.entries(rooms).map(([building, values]) => <section key={building}>
      <h3>{building}</h3><div className="room-grid mono">{values.map(v => <span key={v}>{v}</span>)}</div>
    </section>)}
    {!Object.keys(rooms).length && <p className="py-4">Все известные аудитории заняты.</p>}
    <p className="note">По расписанию всех четырёх курсов. Не учитываются бронирования вне расписания и занятия без указанного кабинета.</p>
  </Sheet>
}

export function Windows({ data, selected, setSelected, date, back, blocked }: {
  data: Schedule; selected: Target[]; setSelected: (v: Target[]) => void; date: string; back: () => void; blocked: boolean
}) {
  const [mode, setMode] = useState<Mode>('regular')
  const [week, setWeek] = useState<Week>('all')
  const [day, setDay] = useState(date)
  const [choice, setChoice] = useState<RoomChoice>()
  const [picker, setPicker] = useState(false)
  const [query, setQuery] = useState('')
  const available = useMemo(() => targets(data), [data])
  const config = data.semesterConfig
  const periods = useMemo<Period[]>(() => {
    if (mode === 'regular') return days.slice(0, 6).map((_, i) => ({ weekday: i + 1, week }))
    if (!day || !inTerm(day, config)) return []
    if (mode === 'date') return [{ date: day }]
    return days.slice(0, 6).map((_, i) => ({ date: addDays(monday(day), i) })).filter(p => inTerm(p.date, config))
  }, [config, mode, day, week])
  const free = useMemo(() => periods.map(period => ({ period, bells: freeWindows(data, selected, period) })), [periods, data, selected])
  function finishPicker() { setPicker(false); setQuery('') }
  function toggle(t: Target) {
    haptic()
    setSelected(selected.includes(t) ? selected.filter(v => v !== t) : [...selected, t])
  }
  useEffect(() => {
    if (!blocked) return backHandler(picker ? finishPicker : choice ? () => setChoice(undefined) : back)
  }, [picker, choice, back, blocked])
  return <section className="windows agenda">
    <h1>Общие окна</h1>
    <p className="muted">Укажите группы или преподавателей</p>
    <div className="target-list flex flex-wrap gap-2">
      {selected.map(t => <button key={t} className="raised flex items-center gap-2" onClick={() => toggle(t)}>
        {targetLabel(t)}<X size={16} aria-label="Убрать" /></button>)}
      <button className="link flex items-center gap-1" aria-label="Добавить" onClick={() => setPicker(true)}>
        <Plus size={18} />{selected.length < 2 && 'Добавить'}</button>
    </div>
    <Segments label="Период" options={modes} value={mode} onChange={setMode} />
    {mode === 'regular' ? <>
      <Segments label="Недели для окон" options={weekOptions} value={week} onChange={setWeek} />
      <p className="note">{week === 'all' ? 'Свободно и в чётную, и в нечётную неделю.' : 'Проверяем все занятия выбранной недели.'}</p>
    </> : <>
      <label className="field">{mode === 'date' ? 'Дата' : 'Любой день недели'}
        <input className="well" type="date" value={day} min={config.semesterStart} max={config.semesterEnd} onChange={e => setDay(e.target.value)} />
      </label>
      <p className="note">{periods.length ? `${parity(day, config) === 'even' ? 'Чётная' : 'Нечётная'} неделя · только занятия в выбранные даты.` : 'Выберите дату в пределах семестра.'}</p>
    </>}
    {selected.length < 2 ? <div className="empty"><p>Для поиска нужно не менее двух участников.</p>
      <button className="raised" onClick={() => setPicker(true)}>Выбрать участников</button></div> :
      free.map(({ period, bells }) => <section className="window-day" key={periodLabel(period)}>
        <h3>{periodLabel(period)}</h3>
        {!bells.length && <p className="muted pb-3">Нет общих окон</p>}
        <div className="window-bells">{bells.map(b => <button className="raised" key={b.pair} onClick={() => setChoice({ period, bell: b })}>
          <span className="flex items-center justify-between gap-1">{b.pair}-я пара<ChevronRight size={14} /></span><small className="mono">{timeLabel(b)}</small>
        </button>)}</div>
      </section>)}
    {choice && <Rooms data={data} choice={choice} close={() => setChoice(undefined)} />}
    {picker && <Sheet title="Участники" close={finishPicker}
      footer={<button className="primary w-full" onClick={finishPicker}>Готово · {selected.length}</button>}>
      <SearchField label="Группа или преподаватель" value={query} change={setQuery} />
      <div className="mt-2">{available.filter(t => textKey(targetLabel(t)).includes(textKey(query)) || textKey(t.slice(2)).includes(textKey(query)))
        .map(t => <Choice key={t} selected={selected.includes(t)} select={() => toggle(t)}>{targetLabel(t)}</Choice>)}</div>
    </Sheet>}
  </section>
}
