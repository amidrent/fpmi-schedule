import { Component, lazy, Suspense, useMemo, useState, type ReactNode } from 'react'
import { ChevronRight, Plus, X } from 'lucide-react'
import { formatRoom, numberLabel, thisMinute, type Clock } from './lib/agenda'
import { textKey, type Filters } from './lib/filters'
import type { Bell, Schedule, Slot, Week } from './lib/model'
import { roomProfile } from './lib/profiles'
import { haptic } from './lib/telegram'
import { addDays, dayLabel, days, focusDate, inTerm, longDays, monday, parity, timeLabel, validDate, weekday } from './lib/time'
import { freeRooms, freeWindows, groupTarget, lessonPeriod, targetLabel, targets, teacherTarget, type Period, type Target } from './lib/windows'
import { Choice, DatePicker, SearchField, Segments, Sheet, weekOptions } from './ui'

const modes = [['regular', 'Регулярно'], ['date', 'На дату'], ['week', 'На неделю']] as const
type Mode = typeof modes[number][0]
type RoomChoice = { period: Period; bell: Bell }
const roomViews = [['list', 'Список'], ['floor', 'План этажа'], ['campus', 'Кампус']] as const
type RoomView = typeof roomViews[number][0]
const CampusMap = lazy(() => import('./CampusMap'))

class MapBoundary extends Component<{ children: ReactNode; back: () => void }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return <div role="alert"><p className="note">Не удалось открыть карту. Список аудиторий доступен.</p>
      <button className="primary" onClick={this.props.back}>Вернуться к списку</button></div>
  }
}

export function suggestedTargets(data: Schedule, f: Filters): Target[] {
  const available = targets(data)
  const initial = new Set<Target>(f.t.map(teacherTarget))
  for (const course of f.c) for (const group of f.g) for (const sub of f.sg.length ? f.sg : ['']) {
    const key = groupTarget(`${course}-${group}${sub ? `-${sub}` : ''}`)
    if (available.includes(key)) initial.add(key)
    else if (available.includes(groupTarget(`${course}-${group}`))) initial.add(groupTarget(`${course}-${group}`))
  }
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
function DateField({ label, data, day, today, change }: { label: string; data: Schedule; day: string; today: string; change: (v: string) => void }) {
  return <div className="field">{label}<DatePicker config={data.semesterConfig} {...{ day, today, label, change }} /></div>
}

type Preview = (filters: Filters, day: string) => void

export function Rooms({ data, date, now, choice, focus, preview, close }: {
  data: Schedule; date: string; now: Clock; choice?: RoomChoice; focus?: Slot; preview: Preview; close: () => void
}) {
  const [view, setView] = useState<RoomView>(focus && !choice ? 'floor' : 'list')
  const config = data.semesterConfig
  const canCheckNow = inTerm(now.date, config)
  const [when, setWhen] = useState(() => focus && lessonPeriod(data, date, focus))
  // The availability widget opens the live list; the plan also respects a different dashboard date.
  const startLive = canCheckNow && (view === 'list' || date === now.date)
  const pair = when?.pair ?? (startLive ? 0 : 1)
  const live = !pair && canCheckNow
  const day = live ? now.date : when?.day ?? date
  const bell = choice?.bell ?? (live ? thisMinute(now) : data.bells.find(b => b.pair === pair) ?? data.bells[0])
  const picked = bell.pair
  const period = choice?.period ?? { date: day }
  const valid = !('date' in period) || (validDate(period.date) && inTerm(period.date, config))
  const switcher = !choice && <div className="mb-4">
    <Segments label="Вид аудиторий" options={roomViews} value={view} onChange={setView} />
  </div>
  if (view !== 'list') return <Sheet title="Аудитории" close={close}>
    {switcher}
    <MapBoundary back={() => setView('list')}>
      <Suspense fallback={<p role="status" className="note">Загружаем карту…</p>}>
        <CampusMap {...{ data, now, view, bell }} day={valid ? day : date} focus={focus?.roomNumber}
          change={setWhen} preview={filters => preview(filters, day)} openFloor={() => setView('floor')} />
      </Suspense>
    </MapBoundary>
  </Sheet>
  const rooms = valid ? freeRooms(data, period, bell) : {}
  function openRoom(room: string) {
    if ('date' in period) return preview(roomProfile(room), period.date)
    let target = addDays(monday(date), period.weekday - 1)
    if (!inTerm(target, config)) target = addDays(target, target < config.semesterStart ? 7 : -7)
    preview(roomProfile(room), focusDate(target, config, period.week))
  }
  const count = Object.values(rooms).flat().length
  return <Sheet title="Свободные аудитории" close={close}>
    {switcher}
    {!choice && <>
      {canCheckNow && <button className="pill" aria-pressed={!picked} onClick={() => setWhen({ day: now.date, pair: 0 })}>Сейчас, {now.time}</button>}
      <DateField label="Дата" data={data} day={day} today={now.date} change={v => setWhen({ day: v, pair: picked || 1 })} />
      <div className="window-bells">{data.bells.map(b => <button key={b.pair} aria-pressed={b.pair === picked}
        onClick={() => setWhen({ day, pair: b.pair })}>{b.pair}-я пара<small>{timeLabel(b)}</small></button>)}</div>
    </>}
    {valid ? <>
      <h3>{periodLabel(period)}, {picked ? `${bell.pair}-я пара` : now.time}</h3>
      <p className="note" role="status">{picked ? `${timeLabel(bell)}, ` : ''}{numberLabel(count, 'аудитория', 'аудитории', 'аудиторий')}</p>
      {Object.entries(rooms).map(([building, values]) => <section key={building} className="room-group">
        <h3>{building}</h3><div className="room-grid">{values.map(v => {
          const room = `${building} ${v}`
          return <button key={v} aria-label={formatRoom(room)} onClick={() => openRoom(room)}>{v}</button>
        })}</div>
      </section>)}
      {!count && <p>Все известные аудитории заняты.</p>}
    </> : <p className="note">Выберите дату в пределах семестра.</p>}
    <p className="note">По расписанию всех курсов. Занятия без указанной аудитории не учитываются.</p>
  </Sheet>
}

export function Windows({ data, selected, setSelected, date, now, preview, close }: {
  data: Schedule; selected: Target[]; setSelected: (v: Target[]) => void; date: string; now: Clock; preview: Preview; close: () => void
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
    if (!validDate(day) || !inTerm(day, config)) return []
    if (mode === 'date') return [{ date: day }]
    return days.slice(0, 6).map((_, i) => ({ date: addDays(monday(day), i) })).filter(p => inTerm(p.date, config))
  }, [config, mode, day, week])
  const free = useMemo(() => periods.map(period => ({ period, bells: freeWindows(data, selected, period) })), [periods, data, selected])
  function finishPicker() { setPicker(false); setQuery('') }
  function toggle(t: Target) {
    haptic()
    setSelected(selected.includes(t) ? selected.filter(v => v !== t) : [...selected, t])
  }
  return <Sheet title="Общие окна" close={close}>
    <p className="note">Добавьте двух или больше участников: группы или преподавателей.</p>
    <div className="pills target-list">
      {selected.map(t => <button key={t} className="pill" onClick={() => toggle(t)}>
        {targetLabel(t)}<X size={16} aria-label="Убрать" /></button>)}
      <button className="pill" onClick={() => setPicker(true)}><Plus size={18} />Добавить</button>
    </div>
    <Segments label="Период" options={modes} value={mode} onChange={setMode} />
    {mode === 'regular' ? <>
      <Segments label="Недели для окон" options={weekOptions} value={week} onChange={setWeek} />
      <p className="note">{week === 'all' ? 'Свободно и в чётную, и в нечётную неделю.' : 'Проверяем все занятия выбранной недели.'}</p>
    </> : <>
      <DateField label={mode === 'date' ? 'Дата' : 'Любой день недели'} data={data} day={day} today={now.date} change={setDay} />
      <p className="note">{periods.length ? `${parity(day, config) === 'even' ? 'Чётная' : 'Нечётная'} неделя. Только занятия в выбранные даты.` : 'Выберите дату в пределах семестра.'}</p>
    </>}
    {selected.length >= 2 && free.map(({ period, bells }) => <section className="window-day" key={periodLabel(period)}>
      <h3>{periodLabel(period)}</h3>
      {!bells.length && <p className="note">Нет общих окон</p>}
      <div className="window-bells">{bells.map(b => <button key={b.pair} onClick={() => setChoice({ period, bell: b })}>
        <span>{b.pair}-я пара<ChevronRight size={14} /></span><small>{timeLabel(b)}</small>
      </button>)}</div>
    </section>)}
    {choice && <Rooms data={data} date={day} now={now} choice={choice} preview={preview} close={() => setChoice(undefined)} />}
    {picker && <Sheet title="Участники" close={finishPicker}
      footer={<button className="primary" onClick={finishPicker}>Готово ({selected.length})</button>}>
      <SearchField label="Группа или преподаватель" value={query} change={setQuery} />
      <div className="choice-list">{available.filter(t => textKey(targetLabel(t)).includes(textKey(query)) || textKey(t.slice(2)).includes(textKey(query)))
        .map(t => <Choice key={t} selected={selected.includes(t)} select={() => toggle(t)}>{targetLabel(t)}</Choice>)}</div>
    </Sheet>}
  </Sheet>
}
