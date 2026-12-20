import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { ChevronRight, ChevronUp, DoorOpen, Minus, Plus } from 'lucide-react'
import { formatRoom, numberLabel, subject, type Clock } from './lib/agenda'
import { buildings, campus, floors, isRoom, plans, roomAgenda, roomsOnFloor, roomSide, type Bay } from './lib/campusData'
import type { Filters } from './lib/filters'
import { kinds, phaseNames, type Bell, type Schedule, type Slot } from './lib/model'
import { roomProfile, teacherProfile } from './lib/profiles'
import { addDays, dayLabel, days, effective, inTerm, knownTime, longDays, monday, parity, timeLabel, validDate, weekday } from './lib/time'
import { freeRooms } from './lib/windows'
import { GroupLinks } from './Lookup'
import { DatePicker } from './ui'
import './campus-map.css'

const indices = (length: number) => Array.from({ length }, (_, i) => i)
function activate(e: KeyboardEvent<SVGGElement>, action: () => void) {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); action() }
}

function Facade({ floor }: { floor: number }) {
  const pitch = 6.78, edge = 39 + 35 * pitch
  return <svg className="map-facade" viewBox="0 0 318 46" role="img" aria-label={`Фасад со стороны площади, выделен ${floor} этаж`}>
    <g fill="none" stroke="currentColor" strokeWidth=".92">
      <path d={`M.7 42V1.5H37V6H${edge}V3.5H317V42M0 42H318M.8 4h36.4v38M37 8H${edge}M${edge} 42V6H317M2 44h314`} />
      <path d={`M${39 + 20 * pitch + .4} 42v-5.9q6.5-3.7 12.9 0V42M281 42v-7h31v7`} />
    </g>
    {floors.map(n => {
      const y = 10.8 + (5 - n) * 6.7
      return <g key={n} fill={n === floor ? 'var(--ink-primary)' : 'currentColor'}>
        {indices(5).map(i => <rect key={i} x={4.5 + i * 6.55} y={y - 3.6} width="3" height="5" />)}
        {indices(35).map(i => {
          const arch = i === 20 || i === 21
          return arch && n === 1 ? null : <rect key={i} x={39 + pitch * (i + .275) + (arch ? .32 : 0)}
            y={y - (arch ? .5 : 0)} width="3.12" height={(n === 5 ? 3.1 : 4.3) + (arch ? .5 : 0)} opacity={i < 22 ? 1 : .5} />
        })}
      </g>
    })}
    <g fill="currentColor">
      {indices(6).map(i => <rect key={i} x={282 + i * 5.02} y="9" width="2.64" height="24" />)}
      {indices(5).map(i => <rect key={i} x={283.6 + i * 5.6} y="37" width="3.9" height="4" />)}
    </g>
  </svg>
}

type Period = { day: string; pair: number }
function PlanClock({ data, now, day, pair, change }: Period & { data: Schedule; now: Clock; change: (p: Period) => void }) {
  const strip = useRef<HTMLDivElement>(null)
  const config = data.semesterConfig
  const start = monday(day)
  function chooseDay(date: string) {
    if (!validDate(date) || !inTerm(date, config)) return
    const active = data.bells.find(b => b.end > now.time)
    change({ day: date, pair: pair || active?.pair || 1 })
  }
  useLayoutEffect(() => {
    const row = strip.current!, button = row.querySelector<HTMLButtonElement>('[aria-pressed=true]')
    if (!button) return
    const x = button.offsetLeft - row.scrollLeft
    if (x < 0 || x + button.offsetWidth > row.clientWidth) row.scrollLeft = button.offsetLeft - (row.clientWidth - button.offsetWidth) / 2
  }, [pair])
  return <>
    <div className="map-date">
      <DatePicker label="Дата на плане" day={day} today={now.date} caption={dayLabel(day)} config={config} change={chooseDay} />
      <small>{phaseNames[parity(day, config)]}</small>
    </div>
    <div className="segments map-days" role="group" aria-label="День недели">
      {days.slice(0, 6).map((name, i) => {
        const date = addDays(start, i)
        return <button key={name} disabled={!inTerm(date, config)} aria-pressed={date === day}
          onClick={() => chooseDay(date)}>{name}</button>
      })}
    </div>
    <div className="map-bells" ref={strip} role="group" aria-label="Время и номер пары">
      <button aria-pressed={!pair} disabled={!inTerm(now.date, config)} onClick={() => change({ day: now.date, pair: 0 })}>
        Сейчас<small>{days[weekday(now.date) - 1]} {now.time}</small>
      </button>
      {data.bells.map(b => <button key={b.pair} aria-label={`${b.pair}-я пара, ${timeLabel(b)}`} aria-pressed={pair === b.pair}
        onClick={() => change({ day, pair: b.pair })}>{b.pair}<small>{b.start}</small></button>)}
    </div>
  </>
}

// 10 drawing units per metre. The first 20 axes run to the courtyard arch, the last two span it.
const width = 159, height = 779, bay = height / 22, exterior = 5.2, roomWidth = 63.6 - exterior
const wingEnd = (floor: number) => floor === 1 ? 20 * bay : height
function Exterior({ right, end }: { right: boolean; end: number }) {
  let last = 0
  const openings = indices(22).map(i => {
    if (right && (i === 0 || i === 21)) return null
    const arch = !right && i >= 20
    const mid = (i + .5) * bay + (arch ? 1.35 : 0), length = bay * (arch ? .53 : .46)
    const top = mid - length / 2, bottom = mid + length / 2
    if (bottom > end) return null
    const pier = last
    last = bottom
    return <g key={i}>
      <rect y={pier} width={exterior} height={top - pier} className="cad-cut" />
      <path className="cad-thin" d={`M0 ${top}h5.2M0 ${bottom}h5.2M1.45 ${top}v${length}M3.75 ${top}v${length}M.8 ${mid}h3.6`} />
    </g>
  })
  return <g pointerEvents="none" transform={right ? `translate(${width} 0) scale(-1 1)` : undefined}>
    {openings}<rect y={last} width={exterior} height={end - last} className="cad-cut" />
  </g>
}

function Service({ id }: { id: Bay[1] }) {
  if (id === 'deanery') return <g className="cad-service" role="img" aria-label="431 Деканат">
    <text y="-1" fontSize="16">431</text><text y="15">Деканат</text>
  </g>
  if (id === 'wc') return <g transform="translate(-23 -26)" className="cad-service">
    <g className="cad-thin">
      <path d="M0 18V0H47V18M15.7 0V18M31.4 0V18M0 17h3m10 0h5m11 0h5m10 0h3M3 17l6-5M19 17l6-5M35 17l6-5M41 34h6v17H8M41 43h6M41 34v17" />
      {indices(3).map(i => <rect key={i} x={5 + i * 15.7} y="3" width="5.6" height="6.3" rx="2.5" />)}
    </g><text x="19" y="39">WC</text>
  </g>
  if (id === 'stairs') return <g transform="translate(-24 -25)" role="img" aria-label="Лестница">
    <rect x="1" y="1" width="35.2" height="20" fill="url(#cad-treads)" />
    <rect x="1" y="29" width="35.2" height="20" fill="url(#cad-treads)" />
    <g className="cad-thin">
      <path d="M0 0H48V50H0ZM0 21H36V29H0M0 24H33M0 26H33M36 0V21M36 29V50" />
      <path d="M13 0 22 21h5L18 0Z" fill="var(--paper)" />
    </g>
  </g>
  return null
}

function Landmarks({ gate }: { gate: boolean }) {
  return <g className="cad-annotations" pointerEvents="none">
    <path className="cad-thin" d="M70-5h19M70 784h19" />
    <text x="79.5" y="-11">ГК</text><text x="79.5" y="801">ФизФ</text>
    {gate && <text x="79.5" y="748">Арка во двор</text>}
  </g>
}

function Drawing({ floor, room, free, select }: { floor: number; room?: string; free: string[]; select: (id: string) => void }) {
  const end = wingEnd(floor)
  return <>
    <rect width={width} height={end} fill="var(--paper)" />
    <rect x="66" width="27" height={end} fill="var(--surface-elevated)" opacity=".44" />
    {plans[floor].map((row, side) => {
      const right = side === 1, x = right ? 95.4 : exterior, w = roomWidth
      const wall = right ? 93 : 63.6, hinge = right ? 93 : 66, leaf = 11.5, delta = right ? -leaf : leaf
      let axis = 0
      return <g key={side}>
        {row.map(([modules, id]) => {
          const start = axis * bay
          axis += modules
          if (id === 'gate') return null
          const bottom = axis * bay, last = bottom >= end - .01
          const y = start ? start + 1.1 : exterior, h = bottom - y - (last ? exterior : 1.1)
          const cx = x + w / 2, cy = y + h / 2, door = right ? y + h - 19 : y + 7.5
          return <g key={axis}>
            {isRoom(id) ? <g className="cad-room" data-room={id} data-free={free.includes(id)} role="button" tabIndex={0}
              aria-label={`Аудитория ${id}, ${roomSide(id)}, ${free.includes(id) ? 'свободна' : 'занята'}`}
              aria-pressed={id === room} onClick={() => select(id)} onKeyDown={e => activate(e, () => select(id))}>
              <rect x={x} y={y} width={w} height={h} />
              {/* Extend small targets out through the facade, never over a neighbouring room. */}
              <rect className="cad-hit" fill="transparent" transform={`translate(${right ? x + w : x} ${cy}) scale(${right ? 1 : -1} 1)`} />
              <text x={cx} y={cy + 6.5}>{id}</text>
              {id === room && <rect className="cad-selection" x={x + 1.6} y={y + 1.6} width={w - 3.2} height={h - 3.2} />}
            </g> : id ? <g transform={`translate(${cx} ${cy})`}><Service id={id} /></g>
              : <rect x={x} y={y} width={w} height={h} fill="url(#cad-hatch)" opacity=".43" />}
            <g className="cad-cut">
              {!start && <rect x={x} width={w + 1} height={exterior} />}
              <rect x={x} y={bottom - (last ? exterior : 1.1)} width={w} height={last ? exterior : 2.2} />
              <rect x={wall} y={start} width="2.4" height={door - start} />
              <rect x={wall} y={door + leaf} width="2.4" height={bottom - door - leaf} />
            </g>
            <path d={`M${hinge} ${door}h${delta}`} stroke="var(--wall)" strokeWidth="1.12" />
            <path className="cad-thin" d={`M${hinge + delta} ${door}A${leaf} ${leaf} 0 0 ${right ? 0 : 1} ${hinge} ${door + leaf}`} />
          </g>
        })}
        <Exterior right={right} end={end} />
      </g>
    })}
    <Landmarks gate={floor === 1} />
  </>
}

type Point = { x: number; y: number }
const center = { x: width / 2, y: height / 2 }
const fit = { x: 0, y: 0, scale: 1 }
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))
function localPoint(svg: SVGSVGElement, event: MouseEvent | PointerEvent | Touch) {
  return new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM()!.inverse())
}
function gesture(a: Point, b: Point) {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)) }
}

function PlanCanvas({ floor, children }: { floor: number; children: ReactNode }) {
  const svg = useRef<SVGSVGElement>(null)
  const drawing = useRef<SVGGElement>(null)
  const camera = useRef(fit)
  const frame = useRef(0)
  const drag = useRef<{ id: number; point: Point } | null>(null)
  const moved = useRef(false)
  const [zoomed, setZoomed] = useState(false)
  const plus = useRef<HTMLButtonElement>(null)

  function paint(animate: boolean) {
    frame.current = 0
    const { x, y, scale } = camera.current
    const g = drawing.current!
    g.toggleAttribute('data-animate', animate)
    g.setAttribute('transform', `translate(${x} ${y}) scale(${scale})`)
  }
  function zoom(factor: number, from = center, to = from, animate = false) {
    const el = svg.current!, box = el.viewBox.baseVal, g = drawing.current!
    const previous = camera.current
    // Only the first sample of a gesture can interrupt a button transition.
    let c = previous
    if (!animate && !frame.current && g.hasAttribute('data-animate') && g.getAnimations().length) {
      const matrix = new DOMMatrix(getComputedStyle(g).transform)
      c = { x: matrix.e, y: matrix.f, scale: matrix.a }
    }
    const scale = clamp(c.scale * factor, 1, 4)
    function pan(axis: keyof Point, span: number) {
      const offset = to[axis] - (from[axis] - c[axis]) * scale / c.scale
      // At either limit the scaled viewBox edge meets the original edge.
      return clamp(offset, (box[axis] + span) * (1 - scale), box[axis] * (1 - scale))
    }
    camera.current = scale === 1 ? fit : { scale, x: pan('x', box.width), y: pan('y', box.height) }
    if (scale !== previous.scale) {
      el.dataset.zoom = String(scale)
      if ((scale === 4) !== (previous.scale === 4)) plus.current!.disabled = scale === 4
      if ((scale === 1) !== (previous.scale === 1)) setZoomed(scale > 1)
    }
    if (animate) {
      cancelAnimationFrame(frame.current)
      paint(true)
    } else if (!frame.current) frame.current = requestAnimationFrame(() => paint(false))
  }
  useLayoutEffect(() => {
    const el = svg.current!
    const resize = new ResizeObserver(() => {
      const tap = 44 / el.getScreenCTM()!.a
      el.style.setProperty('--tap', `${tap}px`)
      el.style.setProperty('--tap-pad', `${Math.max(0, tap - roomWidth)}px`)
    })
    resize.observe(el)
    let pinch: ReturnType<typeof gesture> | null = null
    function touch(e: TouchEvent) {
      if (e.touches.length < 2) { pinch = null; return }
      if (e.cancelable) e.preventDefault()
      drag.current = null
      moved.current = true
      const next = gesture(localPoint(el, e.touches[0]), localPoint(el, e.touches[1]))
      if (pinch && e.type === 'touchmove') zoom(next.distance / pinch.distance, pinch, next)
      pinch = next
    }
    function wheel(e: WheelEvent) {
      const point = localPoint(el, e)
      if (camera.current.scale === 1 && (point.x < 0 || point.x > width || point.y < 0 || point.y > wingEnd(floor))) return
      e.preventDefault()
      const delta = e.deltaY * (e.deltaMode === 1 ? 16 : 1)
      zoom(Math.exp(-clamp(delta, -180, 180) * .0028), point)
    }
    const events = ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const
    events.forEach(type => el.addEventListener(type, touch, { passive: false }))
    el.addEventListener('wheel', wheel, { passive: false })
    return () => {
      resize.disconnect()
      cancelAnimationFrame(frame.current)
      events.forEach(type => el.removeEventListener(type, touch))
      el.removeEventListener('wheel', wheel)
    }
  }, [floor])
  function down(e: PointerEvent<SVGSVGElement>) {
    if (e.button !== 0 || !e.isPrimary) return
    moved.current = false
    if (camera.current.scale === 1) return
    drag.current = { id: e.pointerId, point: localPoint(e.currentTarget, e) }
    // Capture on the original shape so an unmoved press still clicks the room.
    ;(e.target as Element).setPointerCapture(e.pointerId)
  }
  function move(e: PointerEvent<SVGSVGElement>) {
    if (drag.current?.id !== e.pointerId || camera.current.scale === 1) return
    const before = drag.current.point, point = localPoint(e.currentTarget, e)
    if (!moved.current && Math.hypot(before.x - point.x, before.y - point.y) < 5) return
    moved.current = true
    drag.current.point = point
    zoom(1, before, point)
  }
  function end(e: PointerEvent) { if (drag.current?.id === e.pointerId) drag.current = null }
  function step(factor: number) { zoom(factor, center, center, true) }
  return <div className="cad-board" data-zoomed={zoomed}>
    <svg className="cad-plan" ref={svg} viewBox="-12 -28 183 835" role="group" aria-label="План крыла ФПМИ" data-zoom="1"
      onPointerDown={down} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onClickCapture={e => { if (e.detail && moved.current) e.stopPropagation() }}>
      <defs>
        <pattern id="cad-hatch" width="6" height="6" patternUnits="userSpaceOnUse">
          <path d="M-1 1l2-2M0 6l6-6M5 7l2-2" stroke="var(--ink-muted)" strokeWidth=".8" />
        </pattern>
        <pattern id="cad-treads" width="4.4" height="20" patternUnits="userSpaceOnUse">
          <path d="M0 0V20" stroke="var(--wall)" strokeWidth="1.5" />
        </pattern>
      </defs>
      <g ref={drawing}>{children}</g>
    </svg>
    <div className="cad-zoom" role="group" aria-label="Масштаб плана">
      <div>
        <button aria-label="Увеличить" ref={plus} onClick={() => step(1.42)}><Plus size={21} /></button>
        <button aria-label="Уменьшить" onClick={() => step(1 / 1.42)} disabled={!zoomed}><Minus size={21} /></button>
      </div>
      <button onClick={() => step(0)}>Весь этаж</button>
    </div>
  </div>
}

type Preview = (filters: Filters) => void
function LessonInfo({ slot, preview }: { slot: Slot; preview: Preview }) {
  return <div>
    <strong>{subject(slot.discipline)}</strong>
    {slot.kind !== 'other' && <small>{kinds[slot.kind]}</small>}
    {slot.teachers.map(t => <button key={t} className="map-teacher" onClick={() => preview(teacherProfile(t))}>{t}<ChevronRight size={16} /></button>)}
    <GroupLinks {...{ slot, preview }} />
  </div>
}

function occupiedTime(slot: Slot) {
  const time = effective(slot)
  if (knownTime(time)) return `Занята ${timeLabel(time)}`
  return time.start ? `Занята с ${time.start}, окончание не указано` : 'Занята, время уточняется'
}

function RoomInfo({ data, room, day, bell, preview, back }: {
  data: Schedule; room: string; day: string; bell: Bell; preview: Preview; back: () => void
}) {
  const { current, upcoming, until } = roomAgenda(data, day, bell, room)
  return <>
    <header><h2><button className="map-room" onClick={() => preview(roomProfile(`ГК ${room}`))}>
      <DoorOpen size={23} />Аудитория {formatRoom(`ГК ${room}`)}<ChevronRight size={17} />
    </button></h2><small>{roomSide(room)}</small>
      <button className="icon" aria-label="Вернуться к плану" onClick={back}><ChevronUp size={20} /></button>
    </header>
    <small>{longDays[weekday(day) - 1]}, {dayLabel(day)}, {bell.pair ? `${bell.pair}-я пара` : bell.start}</small>
    {current.map(s => <section key={s.id}>
      <p className="map-status">{occupiedTime(s)}</p><LessonInfo slot={s} preview={preview} />
    </section>)}
    {!current.length && <p className="map-status map-free">Свободна {until ? `до ${until}` : `с ${bell.start} до конца дня`}</p>}
    {upcoming.length > 0 && <h3>Дальше в этот день</h3>}
    {upcoming.map(s => <div className="map-next" key={s.id}>
      <time className="times">{effective(s).start}<small>{effective(s).end}</small></time><LessonInfo slot={s} preview={preview} />
    </div>)}
    {!upcoming.length && current.length > 0 && <p className="note">Больше пар в этот день нет.</p>}
  </>
}

const roomCount = (n: number) => numberLabel(n, 'аудитория', 'аудитории', 'аудиторий')
function Campus({ data, openFloor }: { data: Schedule; openFloor: () => void }) {
  const { rooms } = data.facets
  return <>
    <section className="surface map-area">
      <svg viewBox={campus.viewBox} role="group" aria-label="Кампус БГУ, север сверху" className="map-osm">
        {(['lawns', 'streets', 'drives', 'walks', 'blocks', 'faculty', 'connector'] as const).map(key =>
          <path key={key} className={key} d={campus[key]} />)}
        <g className="map-streets">
          <text transform="translate(-128 -85) rotate(-47)">пр. Независимости</text>
          <text transform="translate(-70 118) rotate(19)">Бобруйская</text>
          <text transform="translate(183 17) rotate(-66)">Ленинградская</text>
        </g>
        <text x="-13" y="-66">ГК, ММФ</text><text x="-140" y="57">ФизФ</text>
        <text x="83" y="110">ФМО</text><text x="184" y="-105">ЮФ</text><text x="146" y="7">ХФ</text><text x="85" y="26">ГФ</text>
        <g className="map-wing" role="button" tabIndex={0} aria-label="Открыть план крыла ФПМИ" onClick={openFloor}
          onKeyDown={e => activate(e, openFloor)}>
          <path className="wing" d={campus.wing} /><path d={campus.arch} stroke="var(--map-base)" strokeWidth="2.2" />
          <path d="M-100 -28L-85 -13H-67" stroke="currentColor" strokeWidth="1.8" fill="none" />
          <rect x="-83" y="-49" width="82" height="76" fill="transparent" /><text x="-43" y="-7">ФПМИ</text>
        </g>
      </svg>
      <div className="map-credit"><span>50 м</span>
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>
      </div>
    </section>
    <section className="surface map-directory">
      <header><h2>Корпуса</h2><small>{roomCount(rooms.length)}</small></header>
      {buildings.map(([code, name, address]) => {
        const count = rooms.filter(r => r.startsWith(`${code} `)).length
        const content = <><span><strong>{name}</strong><small>{address}</small></span><small>{roomCount(count)}</small></>
        return code === 'ГК' ? <button className="row" key={code} aria-label={name} onClick={openFloor}>{content}</button>
          : <div className="row" key={code}>{content}</div>
      })}
    </section>
  </>
}

interface Props {
  data: Schedule; now: Clock; day: string; bell: Bell; view: 'floor' | 'campus'; focus?: string | null
  change: (p: Period) => void; openFloor: () => void; preview: Preview
}
export default function CampusMap({ data, now, day, bell, view, focus, change, openFloor, preview }: Props) {
  const root = useRef<HTMLDivElement>(null)
  const [floor, setFloor] = useState(() => floors.find(n => roomsOnFloor(n).some(r => r === focus)) ?? 4)
  const [selected, setSelected] = useState<Record<number, string>>(() => ({ 4: '438', ...(focus && { [floor]: focus }) }))
  function showRoom() {
    const target = root.current?.querySelector<SVGGElement>('.cad-room[aria-pressed=true]')
    target?.focus({ preventScroll: true })
    root.current?.querySelector('.map-plan')?.scrollIntoView({ block: 'nearest' })
  }
  useLayoutEffect(() => {
    if (focus && view === 'floor') {
      // A cached plan mounts before the parent dialog's showModal() layout effect.
      const frame = requestAnimationFrame(showRoom)
      return () => cancelAnimationFrame(frame)
    }
    root.current?.closest('.sheet-body')?.scrollTo(0, 0)
  }, [view, focus])
  if (view === 'campus') return <div className="campus-map" ref={root}><Campus {...{ data, openFloor }} /></div>
  const free = freeRooms(data, { date: day }, bell)['ГК'] ?? []
  const rooms = roomsOnFloor(floor), room = selected[floor] ?? rooms[0]
  function select(id: string) {
    setSelected({ ...selected, [floor]: id })
    preview(roomProfile(`ГК ${id}`))
  }
  return <div className="campus-map" ref={root}>
    <section className="surface map-filters">
      <header><h2>Крыло ФПМИ</h2></header>
      <Facade floor={floor} />
      <PlanClock {...{ data, now, day, change }} pair={bell.pair} />
    </section>
    <section className="surface map-plan">
      <header><h2>{floor} этаж</h2><small>{rooms.length ? <><strong className="map-free">Свободно {rooms.filter(r => free.includes(r)).length}</strong> из {rooms.length}</> : 'Нет пар ФПМИ'}</small></header>
      <div className="segments cad-floors" role="group" aria-label="Этаж">
        {floors.map(n => <button key={n} aria-label={`${n} этаж`} aria-pressed={n === floor}
          onClick={() => setFloor(n)}>{n}</button>)}
      </div>
      <small className="cad-sides">Чётные — площадь, нечётные — дворик</small>
      <PlanCanvas key={floor} floor={floor}><Drawing {...{ floor, room, free, select }} /></PlanCanvas>
      {rooms.length > 0 && <div className="map-key"><span>Свободна</span><span>Занята</span><span>Выбрана</span></div>}
    </section>
    <article className="surface map-info" aria-live="polite">
      {room ? <RoomInfo {...{ data, room, day, bell, preview }} back={showRoom} /> : <h2>На этом этаже нет аудиторий ФПМИ в расписании</h2>}
    </article>
    <p className="note">Схема приблизительная. Учтены занятия всех курсов ФПМИ.</p>
  </div>
}
