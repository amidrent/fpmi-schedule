import { Fragment, useMemo, useRef, useState, type PointerEvent } from 'react'
import { Bookmark, Check, ChevronDown, ChevronLeft, ChevronRight, Clock3, DoorOpen, Search, Settings, SlidersHorizontal, UsersRound } from 'lucide-react'
import { buildingSuffix, daySummary, groupSummary, lessonCount, lessonMeta, liveMetric, roomLabel, widgetSubject, type Clock } from './lib/agenda'
import { clampDate } from './lib/calendar'
import { matches, type Filters } from './lib/filters'
import type { Schedule, Semester, Slot, Week } from './lib/model'
import { profileLabel } from './lib/profiles'
import { haptic } from './lib/telegram'
import { addDays, dayLabel, days, effective, focusDate, inTerm, knownTime, longDays, monday, onDay, parity, validDate, weekday } from './lib/time'
import type { Panel } from './Settings'
import { DatePicker, Sheet } from './ui'
import { Widgets } from './Widgets'

interface AgendaProps {
  data: Schedule; slots: Slot[]; date: string; week: Week; now: Clock
  select: (date: string) => void; details: (slot: Slot, day?: string) => void
}

function useDays(data: Schedule, slots: Slot[], date: string) {
  const start = monday(date)
  return useMemo(() => days.slice(0, 6).map((name, i) => {
    const day = addDays(start, i)
    return { day, name, lessons: onDay(slots, day, data.semesterConfig) }
  }), [data, slots, start])
}

function DayStrip({ strip, date, today, config, go }: {
  strip: ReturnType<typeof useDays>; date: string; today: string; config: Semester; go: (day: string) => void
}) {
  return <div className="day-strip surface" role="group" aria-label="Дни недели">
    {strip.map(({ day, name, lessons }, i) => <button key={day} aria-current={day === today ? 'date' : undefined}
      aria-pressed={day === date} aria-label={`${name}, ${dayLabel(day)}, ${lessonCount(lessons.length)}`}
      disabled={!inTerm(day, config)} onClick={() => go(day)}>
      <span>{name}</span><strong className={day === today || i === 5 ? 'date-accent' : ''}>{Number(day.slice(-2))}</strong>
      <span className="ticks" aria-hidden="true">{lessons.slice(0, 6).map(s => <i key={s.id} />)}</span>
    </button>)}
  </div>
}

function Lesson({ slot, time, details, preview }: { slot: Slot; time?: string; details: (slot: Slot) => void; preview?: Filters }) {
  const { start, end } = effective(slot)
  const active = time && start && end && start <= time && time < end
  const simple = slot.rooms.length === 1 && slot.roomNumber
  const external = slot.rooms.length <= 1 && (slot.building === 'Другое' || (!simple && (slot.roomRaw?.length ?? 0) > 10))
  const duplicate = external && slot.roomRaw?.trim().toLowerCase() === slot.discipline.trim().toLowerCase()
  const address = external && !duplicate && slot.roomRaw ? slot.roomRaw : undefined
  return <button className="lesson" onClick={() => details(slot)} aria-current={active ? 'time' : undefined}>
    <span className="times">
      <strong>{start ?? '—'}</strong><small>{end ?? '—'}</small>
      {active && <span className="live-dot" role="img" aria-label="Идёт сейчас" />}
    </span>
    <span className={`subject ${slot.kind}`}>
      <strong>{widgetSubject(slot.discipline)}</strong>
      <small>{lessonMeta(slot, preview?.t[0])}</small>
      {preview && !preview.g.length && <small>{groupSummary(slot)}</small>}
      {slot.phase === 'conflict' && <small>Уточнить неделю</small>}
    </span>
    <span className="room" role="img" aria-label={roomLabel(slot)}>
      {simple ? <><strong>{slot.roomNumber}</strong>{buildingSuffix(slot.building) && <small>{slot.building}</small>}</>
        : address ? null : <small>{slot.rooms.length > 1 ? `${slot.rooms.length} ауд.` : external ? '—' : slot.roomRaw || '—'}</small>}
    </span>
    {address && <small className="lesson-address">{address}</small>}
  </button>
}

function Lessons({ lessons, details, time, preview }: { lessons: Slot[]; details: (s: Slot) => void; time?: string; preview?: Filters }) {
  const [expanded, setExpanded] = useState(false)
  const { gaps } = daySummary(lessons)
  const earlier = time ? lessons.filter(s => {
    const interval = effective(s)
    return knownTime(interval) && interval.end <= time
  }) : []
  const collapse = earlier.length > 0 && earlier.length < lessons.length
  const visible = collapse && !expanded ? lessons.filter(s => !earlier.includes(s)) : lessons
  return <div className="lessons">
    {collapse && <button className="earlier" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      Ранее сегодня ({earlier.length})<ChevronDown size={18} />
    </button>}
    {visible.map((slot, i) => {
      const gap = gaps.find(g => g.beforeId === slot.id)
      return <Fragment key={slot.id}>
        {gap && (i > 0 || (time && time >= gap.start && time < (effective(slot).start ?? ''))) &&
          <div className="break-band">Перерыв {gap.minutes} мин</div>}
        <Lesson slot={slot} details={details} time={time} preview={preview} />
      </Fragment>
    })}
  </div>
}

function DayHeading({ date, current, lessons }: { date: string; current: string; lessons: Slot[] }) {
  return <span className="day-heading">
    <span><small className={date === current || weekday(date) === 6 ? 'date-accent' : ''}>{dayLabel(date)}</small>
      <strong>{longDays[weekday(date) - 1]}</strong></span>
    <span className="day-summary">{daySummary(lessons).label}</span>
  </span>
}

function useDaySwipe(move: (direction: number) => void) {
  const start = useRef<{ x: number; y: number } | null>(null)
  const dragged = useRef(false)
  function reset(event: PointerEvent<HTMLElement>) {
    event.currentTarget.removeAttribute('data-drag')
    event.currentTarget.style.removeProperty('--shift')
    start.current = null
  }
  return {
    onPointerDown(e: PointerEvent) {
      dragged.current = false
      start.current = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY } : null
    },
    onPointerMove(e: PointerEvent<HTMLElement>) {
      if (!start.current) return
      const dx = e.clientX - start.current.x
      if (!dragged.current && (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(e.clientY - start.current.y) * 1.4)) return
      if (!dragged.current) e.currentTarget.setPointerCapture(e.pointerId)
      dragged.current = true
      e.currentTarget.dataset.drag = 'true'
      e.currentTarget.style.setProperty('--shift', `${Math.sign(dx) * Math.min(Math.abs(dx), 64)}px`)
    },
    onPointerUp(e: PointerEvent<HTMLElement>) {
      if (!start.current) return
      const dx = e.clientX - start.current.x
      if (dragged.current && Math.abs(dx) > 45) move(dx < 0 ? 1 : -1)
      reset(e)
    },
    onPointerCancel: reset,
    onClickCapture(e: React.MouseEvent) { if (dragged.current && e.detail) e.stopPropagation() },
  }
}

export function Today({ data, slots, date, week, now, select, details, open, settings, profile, count }: AgendaProps & {
  open: (panel: Panel) => void; settings: () => void; profile: string; count: number
}) {
  const strip = useDays(data, slots, date)
  const lessons = strip[weekday(date) - 1]?.lessons ?? []
  const config = data.semesterConfig
  function go(day: string) {
    if (inTerm(day, config)) { haptic(); select(day) }
  }
  const swipe = useDaySwipe(direction => {
    const n = weekday(date), step = week === 'all' ? 7 : 14
    const delta = n === 1 && direction < 0 ? 5 - step : n === 6 && direction > 0 ? step - 5 : direction
    go(addDays(date, delta))
  })
  return <>
    <header className="masthead">
      <button className="circle icon" aria-label="Настройки" onClick={settings}><Settings size={23} /></button>
      <div className="profile-bar">
        <button onClick={() => open('profile')}><span>{profile}</span></button>
        <button className="icon" aria-label="Поиск" onClick={() => open('search')}><Search size={22} /></button>
      </div>
    </header>
    <main aria-label="Сегодня" className="dashboard">
      <Widgets {...{ data, slots, lessons, date, week, now, open, details }} />
      <DayStrip {...{ strip, date, config, go }} today={now.date} />
      <section className="agenda surface" aria-label="Расписание" {...swipe}>
        <div className="day-content">
          <h1 aria-live="polite"><DayHeading date={date} current={now.date} lessons={lessons} /></h1>
          {lessons.length ? <Lessons key={date} lessons={lessons} details={details} time={date === now.date ? now.time : undefined} />
            : <div className="empty"><h2>Занятий нет</h2><p>На этот день в расписании нет пар по вашему выбору.</p>
              <button className="pill" onClick={() => open('filters')}>Изменить фильтры</button></div>}
        </div>
        <button className="primary week-action" onClick={() => open('week')}>Вся неделя <ChevronRight size={18} /></button>
      </section>
      <div className="actions">
        <button className="surface" onClick={() => open('rooms')}><DoorOpen size={26} />Аудитории</button>
        <button className="surface" onClick={() => open('windows')}>
          <span className="window-icon"><Clock3 size={22} /><UsersRound size={17} /></span>Общие окна
        </button>
        <button className="surface" onClick={() => open('filters')}><SlidersHorizontal size={26} />Фильтры
          {count > 0 && <span className="badge" aria-label={`Активных фильтров: ${count}`}>{count}</span>}
        </button>
      </div>
    </main>
  </>
}

function WeekNav({ day, today, config, week = 'all', change }: {
  day: string; today: string; config: Semester; week?: Week; change: (day: string, picked?: boolean) => void
}) {
  const first = monday(day), last = addDays(first, 5)
  const range = first.slice(0, 7) === last.slice(0, 7) ? `${Number(first.slice(-2))}–${dayLabel(last)}`
    : `${dayLabel(first, 'short')} – ${dayLabel(last, 'short')}`
  const step = week === 'all' ? 7 : 14
  return <div className="week-nav">
    <button className="icon circle" aria-label="Предыдущая неделя" disabled={addDays(last, -step) < config.semesterStart}
      onClick={() => change(addDays(day, -step))}><ChevronLeft /></button>
    <div className="week-range">{parity(day, config) === 'even' ? 'Чётная' : 'Нечётная'} неделя
      <DatePicker label="Перейти к дате" caption={range} {...{ day, today, config }} change={date => change(date, true)} />
    </div>
    <button className="icon circle" aria-label="Следующая неделя" disabled={addDays(first, step) > config.semesterEnd}
      onClick={() => change(addDays(day, step))}><ChevronRight /></button>
  </div>
}

export function PreviewSheet({ filters, day, data, now, details, saved, save, close }: {
  filters: Filters; day: string; data: Schedule; now: Clock; details: AgendaProps['details']; saved: boolean; save: () => void; close: () => void
}) {
  const config = data.semesterConfig
  const [date, setDate] = useState(() => clampDate(day, config))
  const slots = useMemo(() => data.slots.filter(s => matches(s, filters)), [data, filters])
  const strip = useDays(data, slots, date)
  const lessons = strip[weekday(date) - 1]?.lessons ?? onDay(slots, date, config)
  const live = useMemo(() => liveMetric(slots, config, now, 'all'), [slots, config, now])
  const title = profileLabel(filters)
  const status = live.kind === 'live' || !live.slot ? live.description
    : `Следующая пара ${'date' in live && live.date ? dayLabel(live.date) : 'сегодня'} в ${effective(live.slot).start}`
  function change(to: string) { setDate(clampDate(to, config)) }
  return <Sheet title={title} close={close} tall header={<>
    <button className="pill" onClick={close}><ChevronLeft size={18} />Назад</button>
    <button className="pill" aria-live="polite" aria-disabled={saved} onClick={saved ? undefined : save}>
      {saved ? <><Check size={18} />Сохранено</> : <><Bookmark size={18} />Сохранить</>}
    </button>
  </>}>
    <div className="preview">
      <h2>{filters.r.length > 0 && <DoorOpen size={23} />}{title}</h2>
      <p className="note">{status}</p>
      <WeekNav day={date} today={now.date} {...{ config, change }} />
      <DayStrip {...{ strip, date, config }} today={now.date} go={change} />
      <div className="week-list">
        <div aria-live="polite"><DayHeading date={date} current={now.date} lessons={lessons} /></div>
        {lessons.length ? <Lessons key={date} lessons={lessons} details={slot => details(slot, date)}
          time={date === now.date ? now.time : undefined} preview={filters} />
          : <p className="note">На этот день занятий нет. Выберите другой день.</p>}
      </div>
    </div>
  </Sheet>
}

export function WeekSheet({ data, slots, date, select, now, week, details, close }: AgendaProps & { close: () => void }) {
  const [day, setDay] = useState(date)
  const [expanded, setExpanded] = useState<string[]>([])
  const config = data.semesterConfig
  const strip = useDays(data, slots, day)
  function change(to: string, picked = false) {
    if (!validDate(to)) return
    const next = focusDate(to, config, week)
    setDay(next); setExpanded(picked ? [next] : [])
  }
  function toggle(target: string) {
    setExpanded(prev => prev.includes(target) ? prev.filter(d => d !== target) : [...prev, target])
  }
  function jump(to: string) { select(to); close() }
  return <Sheet title="Вся неделя" close={close} footer={<button className="primary" onClick={() => jump(now.date)}>Сегодня</button>}>
    <WeekNav {...{ day, config, week, change }} today={now.date} />
    <div className="week-list">
      {strip.map(({ day, lessons }) => <section key={day}>
        <button className="week-day" aria-expanded={expanded.includes(day)} disabled={!inTerm(day, config)}
          onClick={() => toggle(day)}>
          <DayHeading date={day} current={now.date} lessons={lessons} /><ChevronDown size={18} />
        </button>
        {expanded.includes(day) && <>
          <Lessons lessons={lessons} details={slot => details(slot, day)} time={day === now.date ? now.time : undefined} />
          <button className="primary" onClick={() => jump(day)}>Открыть {dayLabel(day)}</button>
        </>}
      </section>)}
    </div>
  </Sheet>
}
