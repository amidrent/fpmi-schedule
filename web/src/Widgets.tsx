import { useMemo } from 'react'
import { CardOrnament, subjectOrnament } from './CardOrnament'
import { buildingSuffix, daySummary, followingLesson, lessonCount, lessonMeta, liveMetric, roomLabel, widgetSubject, thisMinute, type Clock } from './lib/agenda'
import type { Schedule, Slot, Week } from './lib/model'
import { dayLabel, effective, inTerm, timeLabel } from './lib/time'
import { freeRooms } from './lib/windows'
import type { Panel } from './Settings'

function Ring({ value, progress }: { value: string; progress: number }) {
  return <span className="dial" data-wide={value.length > 3}>
    <svg width="68" height="68" viewBox="0 0 68 68" fill="none" aria-hidden="true">
      <circle cx="34" cy="34" r="31" stroke="var(--ring-track)" strokeWidth="5" />
      <circle cx="34" cy="34" r="31" stroke="var(--ring-ink)" strokeWidth="5" strokeLinecap="round"
        transform="rotate(-90 34 34)" pathLength="1" strokeDasharray={`${progress} 1`} />
    </svg>
    <span>{value}</span>
  </span>
}

function Compass({ count }: { count: number }) {
  return <span className="dial compass">
    <svg width="68" height="68" viewBox="0 0 68 68" aria-hidden="true">
      {Array.from({ length: 24 }, (_, i) => <line key={i} x1="34" y1="2" x2="34" y2={i % 3 === 0 ? 10 : 7}
        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" opacity={i < count * 3 ? 1 : .32}
        transform={`rotate(${i * 15} 34 34)`} />)}
    </svg>
    <span>{lessonCount(count)}</span>
  </span>
}

function trackOrnaments(carousel: HTMLElement | null) {
  if (!carousel || typeof ResizeObserver === 'undefined') return
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const cards = [...carousel.querySelectorAll<HTMLElement>('.widget')].map(el => ({ el, rest: 0, width: 1 }))
  let frame: number | undefined
  const schedule = () => {
    frame ??= requestAnimationFrame(() => {
      frame = undefined
      const left = carousel.scrollLeft
      for (const { el, rest, width } of cards) {
        const offset = Math.max(-1, Math.min(1, (left - rest) / width))
        el.style.setProperty('--orn-shift', `${offset * 8}px`)
      }
    })
  }
  const resize = new ResizeObserver(() => {
    // Snap starts share the first card's inset. The last one stops at the end of the scroll range.
    const start = cards[0].el.offsetLeft
    const end = carousel.scrollWidth - carousel.clientWidth
    for (const card of cards) {
      card.rest = Math.min(card.el.offsetLeft - start, end)
      card.width = Math.max(1, card.el.offsetWidth)
    }
    schedule()
  })
  const stop = () => {
    carousel.removeEventListener('scroll', schedule)
    resize.disconnect()
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
  }
  const syncMotion = () => {
    if (reduced.matches) {
      stop()
      for (const { el } of cards) el.style.setProperty('--orn-shift', '0px')
    } else {
      resize.observe(carousel)
      for (const { el } of cards) resize.observe(el)
      carousel.addEventListener('scroll', schedule, { passive: true })
    }
  }
  syncMotion()
  reduced.addEventListener('change', syncMotion)
  return () => {
    reduced.removeEventListener('change', syncMotion)
    stop()
  }
}

export function Widgets({ data, slots, lessons, date, week, now, open, details }: {
  data: Schedule; slots: Slot[]; lessons: Slot[]; date: string; week: Week; now: Clock
  open: (panel: Panel) => void; details: (slot: Slot, day: string) => void
}) {
  const live = useMemo(() => liveMetric(slots, data.semesterConfig, now, week), [slots, data, now, week])
  const { slot } = live
  // Breaks and days without classes may still preview a later slot.
  const ornament = live.kind === 'break' || 'date' in live ? 'default'
    : subjectOrnament(slot?.discipline, slot?.groups[0]?.department)
  const { longest, campus, end } = daySummary(lessons)
  const next = live.kind === 'live' && date === now.date ? followingLesson(live.slot, lessons) : undefined
  const rooms = useMemo(() => inTerm(now.date, data.semesterConfig)
    ? freeRooms(data, { date: now.date }, thisMinute(now)) : undefined, [now, data])
  const count = rooms && Object.values(rooms).flat().length
  const preview = rooms && Object.entries(rooms).sort((a, b) => b[1].length - a[1].length)[0]
  return <section ref={trackOrnaments} className="carousel" aria-label="Сводка">
    <button className={`widget surface primary-widget ${live.kind}`}
      onClick={() => slot ? details(slot, 'date' in live && live.date ? live.date : now.date) : open('week')}>
      <CardOrnament key={ornament} variant={ornament} />
      <span className="widget-top">
        <span className="sr-only">{live.description}</span>
        <Ring value={live.value} progress={live.progress} />
        <span className="metric-pill">{slot ? roomLabel(slot) : 'Неделя'}</span>
      </span>
      <span className="widget-copy">
        {'date' in live && live.date && <small>{live.description}. Ближайшая пара {dayLabel(live.date)}</small>}
        <strong>{slot ? widgetSubject(slot.discipline) : live.description}</strong>
        {slot && <span className="widget-subtitle">{lessonMeta(slot)}<span>{timeLabel(effective(slot))}</span></span>}
      </span>
    </button>
    <button className="widget surface" onClick={() => open('windows')}>
      <CardOrnament variant="topography" />
      <span className="widget-top">
        <Compass count={lessons.length} />
        <span className="metric-pill">{end ? `до ${end}` : dayLabel(date, 'short')}</span>
      </span>
      <span className="widget-copy">
        <strong>{longest ? `Окно ${longest.minutes} мин в ${longest.start}` : lessons.length ? 'Без больших окон' : 'Свободный день'}</strong>
        <span className="widget-subtitle">{campus || 'Найти общие окна'}</span>
        {next && <small>Дальше в {effective(next).start} — {widgetSubject(next.discipline)}</small>}
      </span>
    </button>
    <button className="widget surface availability" onClick={() => open('rooms')}>
      <CardOrnament variant="blueprint" />
      <span className="widget-top">
        <Ring value={count?.toString() ?? '—'} progress={(count ?? 0) / (data.facets.rooms.length || 1)} />
        <span className="metric-pill">Свободно</span>
      </span>
      <span className="widget-copy">
        <strong>Свободные аудитории</strong>
        <span className="widget-subtitle">{preview ? `${preview[1].slice(0, 3).join(', ')}${buildingSuffix(preview[0]) ? ` ${preview[0]}` : ''}${(count ?? 0) > 3 ? '…' : ''}`
          : rooms ? 'Все известные аудитории заняты' : 'Сегодня вне семестра'}</span>
      </span>
    </button>
  </section>
}
