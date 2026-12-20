import { useRef } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Info, MapPin } from 'lucide-react'
import { blank, type Filters } from './lib/filters'
import { kinds, phaseNames, type Schedule, type Slot, type Week } from './lib/model'
import { addDays, dayLabel, days, effective, inTerm, longDays, minskNow, monday, nowNext, onDay, parity, timeLabel, weekday } from './lib/time'
import { groupLabel } from './lib/windows'
import { haptic } from './lib/telegram'
import { lessonCount, Row, Segments, Sheet, weekShort } from './ui'

type Clock = ReturnType<typeof minskNow>
const pairOf = (slot: Slot, data: Schedule) => data.bells.find(b => b.start === effective(slot).start)?.pair

export function Live({ data, slots, now, jump }: { data: Schedule; slots: Slot[]; now: Clock; jump: () => void }) {
  const state = nowNext(slots, data.semesterConfig, now)
  const pair = state.slot && pairOf(state.slot, data)
  const status = !inTerm(now.date, data.semesterConfig) ? 'Сегодня вне семестра'
    : state.status === 'active' ? `Идёт ${pair ? `${pair}-я пара` : 'занятие'} · осталось ${state.remaining} мин`
    : state.status === 'next' ? `Следующая пара через ${state.remaining} мин`
    : onDay(slots, now.date, data.semesterConfig).length ? 'На сегодня пары закончились' : `Сегодня, ${dayLabel(now.date)} · пар нет`
  return <button className={`live ${state.status}`} onClick={jump}>
    <span className="flex items-center gap-2"><span className="led" />{status}</span>
    {state.slot && <small>{state.slot.discipline} · {timeLabel(effective(state.slot))}</small>}
    {state.status === 'active' && <progress aria-label="Ход пары" max="1" value={state.progress} />}
  </button>
}

function Lesson({ slot, active, open }: { slot: Slot; active: boolean; open: () => void }) {
  const { start, end } = effective(slot)
  const room = slot.roomRaw && !/^\d+н-\d+п$/i.test(slot.roomRaw) ? slot.roomRaw : null
  const simple = room && slot.rooms.length === 1 && slot.roomNumber && room.length <= 10
  return <button className={`lesson ${active ? 'raised current' : ''}`} onClick={open}>
    <span className="times mono">{start ?? '—'}<small>{end ?? '—'}</small></span>
    <span className={`rule ${slot.kind}`} />
    <span className="subject"><strong>{slot.discipline}</strong>
      <small>{slot.teachers.join(', ')}</small>
      {slot.phase !== 'every' && <small className="accent">{phaseNames[slot.phase]}</small>}
      {slot.kind !== 'other' && <small>{kinds[slot.kind]}</small>}
      {room && !simple && <small>{room}</small>}
    </span>
    <span className="room mono">{simple ? <>{slot.roomNumber}<small>{slot.building}</small></> :
      <small aria-label="Аудитория не указана">{!room && '—'}</small>}</span>
  </button>
}

export function Today({ data, slots, date, select, week, setWeek, now, open, filters }: {
  data: Schedule; slots: Slot[]; date: string; select: (date: string) => void; week: Week; setWeek: (p: Week) => void
  now: Clock; open: (slot: Slot) => void; filters: () => void
}) {
  const config = data.semesterConfig, start = monday(date)
  const strip = Array.from({ length: 6 }, (_, i) => {
    const day = addDays(start, i)
    return { day, lessons: onDay(slots, day, config) }
  })
  const list = strip[weekday(date) - 1]?.lessons ?? []
  const touch = useRef<[number, number] | null>(null)
  const step = week === 'all' ? 7 : 14
  function go(to: string) {
    if (inTerm(to, config)) { haptic(); select(to) }
  }
  function swipe(direction: number) {
    const n = weekday(date)
    const delta = n === 1 && direction < 0 ? 5 - step : n === 6 && direction > 0 ? step - 5 : direction
    go(addDays(date, delta))
  }
  const previous = addDays(start, -step), next = addDays(start, step)
  const current = nowNext(slots, config, now)
  return <section className="agenda" aria-label="Расписание">
    <div className="date-head flex items-center justify-between gap-2">
      <div><h1>{dayLabel(date)}</h1><p>{date === now.date ? 'Сегодня · ' : ''}{longDays[weekday(date) - 1]}</p></div>
      <div className="flex items-center">
        <button className="icon" aria-label="Предыдущая неделя" disabled={addDays(previous, 5) < config.semesterStart}
          onClick={() => go(addDays(date, -step) < config.semesterStart ? config.semesterStart : addDays(date, -step))}><ChevronLeft /></button>
        <label className="icon date-picker"><CalendarDays size={21} />
          <input type="date" aria-label="Перейти к дате" value={date} min={config.semesterStart} max={config.semesterEnd}
            onClick={e => {
              try { e.currentTarget.showPicker?.() } catch { /* Native tap fallback in embedded browsers. */ }
            }} onChange={e => { if (e.target.value) select(e.target.value) }} />
        </label>
        <button className="icon" aria-label="Следующая неделя" disabled={next > config.semesterEnd}
          onClick={() => go(addDays(date, step) > config.semesterEnd ? config.semesterEnd : addDays(date, step))}><ChevronRight /></button>
      </div>
    </div>
    <div className="day-strip" onTouchStart={e => { touch.current = [e.touches[0].clientX, e.touches[0].clientY] }}
      onTouchEnd={e => {
        if (!touch.current) return
        const dx = e.changedTouches[0].clientX - touch.current[0], dy = e.changedTouches[0].clientY - touch.current[1]
        if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.4) swipe(dx < 0 ? 1 : -1)
        touch.current = null
      }}>
      {strip.map(({ day, lessons }, i) => <button key={day} aria-current={day === now.date ? 'date' : undefined}
        aria-pressed={day === date} aria-label={`${days[i]}, ${dayLabel(day)}, ${lessonCount(lessons.length)}`}
        disabled={!inTerm(day, config)} onClick={() => go(day)}>
        <span>{days[i]}</span><strong>{Number(day.slice(-2))}</strong>
        <span className="day-count">{lessons.length ? lessonCount(lessons.length) : '–'}</span>
      </button>)}
    </div>
    <div className="parity flex items-center justify-between gap-2">
      <span>{phaseNames[parity(date, config)]}</span>
      <Segments small label="Выбор недели" options={weekShort} value={week} onChange={setWeek} />
    </div>
    <div key={date} className="lessons">
      {list.map(slot => <Lesson key={slot.id} slot={slot} open={() => open(slot)}
        active={now.date === date && current.status === 'active' && current.slot.id === slot.id} />)}
      {!list.length && <div className="empty"><h2>Занятий нет</h2><p>На этот день по вашему выбору пар нет.</p>
        <button className="raised" onClick={filters}>Изменить фильтры</button></div>}
    </div>
  </section>
}

const issues: Record<string, string> = {
  'phase-conflict': 'Уточнить неделю', 'phase-unknown': 'Неделя не отмечена в книге',
  'kind-unknown': 'Тип занятия не указан', 'kind-conflict': 'Указано несколько типов занятия',
  'time-unknown': 'Время не распознано', 'dates-ambiguous': 'Даты требуют уточнения',
  'bounds-ambiguous': 'Период занятий требует уточнения',
}
export function LessonSheet({ slot, data, close, choose, windows }: {
  slot: Slot; data: Schedule; close: () => void; choose: (f: Filters) => void; windows: () => void
}) {
  const pair = pairOf(slot, data), { from, to } = slot.bounds
  const streams = [...new Set(slot.groups.map(g => g.stream).filter(Boolean))]
  const departments = [...new Set(slot.groups.map(g => g.department).filter(Boolean))]
  return <Sheet title={pair ? `${pair}-я пара` : 'Занятие'} close={close}
    footer={<button className="primary w-full" onClick={windows}>Найти окно</button>}>
    <h2 className="mt-2">{slot.discipline}</h2>
    <p className="note">{kinds[slot.kind]} · {phaseNames[slot.phase]}{slot.phaseInferred && ' (по умолчанию)'}</p>
    <p className="detail-time flex items-center gap-2"><Clock3 size={18} />{longDays[slot.weekday - 1]}, <span className="mono">{timeLabel(effective(slot))}</span></p>
    {slot.altTime && <p className="note">Время в сетке: {timeLabel(slot)}</p>}
    <h3>Преподаватели</h3>
    {slot.teachers.map(t => <Row key={t} click={() => choose({ ...blank(), t: [t] })}>{t}</Row>)}
    <h3>Аудитория</h3>
    {slot.rooms.map(r => <Row key={r} click={() => choose({ ...blank(), r: [r] })}><MapPin size={18} />{r}</Row>)}
    {slot.rooms.length > 1 && <p className="note">В книге: {slot.roomRaw}</p>}
    {!slot.rooms.length && (slot.roomRaw ? <Row click={() => choose({ ...blank(), r: [slot.roomRaw!] })}>
      <MapPin size={18} />{slot.roomRaw} · {slot.building}</Row> : <p>Не указана</p>)}
    <h3>Группы и поток</h3>
    <p>{slot.groupKeys.map(groupLabel).join(', ')}</p>
    {streams.map(s => <p className="muted" key={s}>{s}</p>)}
    {!!departments.length && <p>Кафедра: {departments.join(', ')}</p>}
    <h3>Период</h3>
    <p>{from ?? data.semesterConfig.semesterStart} — {to ?? data.semesterConfig.semesterEnd}</p>
    {!!slot.explicitDates.length && <p>Только: {slot.explicitDates.map(d => dayLabel(d)).join(', ')}</p>}
    {!!slot.ambiguities.length && <details className="ambiguities"><summary><Info size={17} /> Примечания к разбору ({slot.ambiguities.length})</summary>
      {slot.ambiguities.map(code => <p key={code}>{issues[code] || code}<small>{code}</small></p>)}
    </details>}
  </Sheet>
}
