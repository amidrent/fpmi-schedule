import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { CalendarDays, Check, ChevronLeft, ChevronRight, Search, X, type LucideIcon } from 'lucide-react'
import { clampDate, monthDays, moveDay, shiftMonth } from './lib/calendar'
import type { Semester } from './lib/model'
import { haptic } from './lib/telegram'
import { dayLabel, days, inTerm, validDate } from './lib/time'

export function viewportInsets(innerHeight: number, viewport?: Pick<VisualViewport, 'height' | 'offsetTop'> | null) {
  const top = Math.max(0, viewport?.offsetTop ?? 0)
  const height = Math.min(innerHeight, viewport?.height ?? innerHeight)
  // adjustResize already subtracts some or all of the keyboard from the layout viewport.
  return { top, height, keyboard: Math.max(0, innerHeight - height - top) }
}

export function trackViewport() {
  const viewport = window.visualViewport
  const style = document.documentElement.style
  function sync() {
    const { top, height, keyboard } = viewportInsets(window.innerHeight, viewport)
    style.setProperty('--vv-top', `${top}px`)
    style.setProperty('--vvh', `${height}px`)
    style.setProperty('--kb', `${keyboard}px`)
  }
  sync()
  viewport?.addEventListener('resize', sync)
  viewport?.addEventListener('scroll', sync)
  window.addEventListener('resize', sync)
  return () => {
    viewport?.removeEventListener('resize', sync)
    viewport?.removeEventListener('scroll', sync)
    window.removeEventListener('resize', sync)
  }
}

export function Modal({ title, children, close, className, describedBy, dismissOnBackdrop = true }: {
  title: string; children: ReactNode; close: () => void; className: string; describedBy?: string; dismissOnBackdrop?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-focus]')?.focus({ preventScroll: true })
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} role="dialog" aria-modal="true" aria-label={title} aria-describedby={describedBy} className={className}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); close() }}
    onClick={e => { if (dismissOnBackdrop && e.target === ref.current) close() }}>
    {children}
  </dialog>
}

export function Sheet({ title, children, close, header, toolbar, footer, tall, scrollKey }: {
  title: string; children: ReactNode; close: () => void; header?: ReactNode; toolbar?: ReactNode; footer?: ReactNode; tall?: boolean; scrollKey?: string
}) {
  const body = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { if (scrollKey !== undefined) body.current!.scrollTop = 0 }, [scrollKey])
  return <Modal title={title} close={close} className={tall ? 'sheet-dialog sheet-tall' : 'sheet-dialog'}>
    <div className="sheet">
      <div className="sheet-head">
        {header ?? <><h2>{title}</h2><button className="icon" aria-label="Закрыть" onClick={close}><X size={20} /></button></>}
      </div>
      {toolbar}
      <div ref={body} className="sheet-body">{children}</div>
      {footer && <div className="sheet-footer">{footer}</div>}
    </div>
  </Modal>
}

export function Segments<T extends string>({ label, options, value, onChange, focus }: {
  label: string; options: ReadonlyArray<readonly [T, string]>; value: T; onChange: (v: T) => void; focus?: boolean
}) {
  return <div className="segments" role="group" aria-label={label}>
    {options.map(([id, name]) => <button key={id} aria-pressed={value === id} data-focus={(focus && value === id) || undefined}
      onClick={() => { haptic(); onChange(id) }}>{name}</button>)}
  </div>
}

export function SearchField({ value, change, label, placeholder, focus }: {
  value: string; change: (v: string) => void; label: string; placeholder?: string; focus?: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  return <div className="search">
    <Search size={19} aria-hidden="true" />
    <input ref={input} type="search" name="search" enterKeyHint="search" autoComplete="off" data-focus={focus || undefined}
      value={value} aria-label={label} placeholder={placeholder ?? `${label}…`} onChange={e => change(e.target.value)} />
    {value && <button className="icon" aria-label="Очистить поиск" onClick={() => { change(''); input.current?.focus() }}><X size={18} /></button>}
  </div>
}

interface DateProps {
  label: string; day: string; today: string; change: (v: string) => void; config: Semester; caption?: string
}
const fullDate = (day: string) => `${dayLabel(day)} ${day.slice(0, 4)}`
const monthName = new Intl.DateTimeFormat('ru-RU', { month: 'long', timeZone: 'UTC' })

function Calendar({ label, day, today, change, config, close }: DateProps & { close: () => void }) {
  const [cursor, setCursor] = useState(() => clampDate(validDate(day) ? day : today, config))
  const focused = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => { focused.current?.focus() }, [cursor])
  const month = cursor.slice(0, 7)
  const name = monthName.format(new Date(cursor))
  function pick(date: string) { change(date); close() }
  return <Modal className="calendar-dialog" title={label} close={close}>
    <div className="calendar">
      <div className="month-head">
        <button type="button" className="circle icon" aria-label="Предыдущий месяц" disabled={month <= config.semesterStart.slice(0, 7)}
          onClick={() => setCursor(shiftMonth(cursor, -1, config))}><ChevronLeft size={20} /></button>
        <h2 aria-live="polite">{name[0].toUpperCase() + name.slice(1)} {cursor.slice(0, 4)}</h2>
        <button type="button" className="circle icon" aria-label="Следующий месяц" disabled={month >= config.semesterEnd.slice(0, 7)}
          onClick={() => setCursor(shiftMonth(cursor, 1, config))}><ChevronRight size={20} /></button>
      </div>
      <div className="month-grid" role="group" aria-label="Дни месяца">
        {days.map(name => <span key={name} aria-hidden="true">{name}</span>)}
        {monthDays(cursor).map(date => <button type="button" key={date} ref={date === cursor ? focused : undefined}
          tabIndex={date === cursor ? 0 : -1} aria-label={fullDate(date)} disabled={!inTerm(date, config)}
          aria-pressed={date === day} aria-current={date === today && inTerm(today, config) ? 'date' : undefined}
          data-adjacent={!date.startsWith(month) || undefined} onClick={() => pick(date)} onKeyDown={e => {
            const next = moveDay(date, e.key, config)
            if (next) { e.preventDefault(); setCursor(next) }
          }}>{Number(date.slice(-2))}</button>)}
      </div>
      <div className="month-footer">
        {inTerm(today, config) && <button type="button" className="pill" onClick={() => pick(today)}>Сегодня</button>}
        <button type="button" className="pill" onClick={close}>Закрыть</button>
      </div>
    </div>
  </Modal>
}

export function DatePicker(props: DateProps) {
  const [open, setOpen] = useState(false)
  const { label, day, caption } = props
  return <>
    <button type="button" className="date-picker" aria-label={label} aria-haspopup="dialog" aria-expanded={open}
      aria-description={validDate(day) ? fullDate(day) : undefined} value={day} onClick={e => {
        // Touch browsers need a focused trigger for native dialog focus restoration.
        e.currentTarget.focus({ preventScroll: true }); setOpen(true)
      }}>{caption || (validDate(day) ? fullDate(day) : 'Выберите дату')}<CalendarDays size={18} aria-hidden="true" /></button>
    {open && <Calendar {...props} close={() => setOpen(false)} />}
  </>
}

export function Choice({ selected, children, select }: {
  selected: boolean; children: ReactNode; select: () => void
}) {
  return <button className="choice row" aria-pressed={selected} onClick={select}>
    <span>{children}</span>{selected ? <Check size={18} /> : <span className="check-box" />}
  </button>
}

export function Row({ children, click, icon: Icon, value, trailing = <ChevronRight size={17} /> }: {
  children: ReactNode; click: () => void; icon?: LucideIcon; value?: string; trailing?: ReactNode
}) {
  return <button className="row" onClick={click}>
    {Icon && <span className="icon-well"><Icon size={20} /></span>}
    <span className="row-label">{children}</span>
    {value && <span className="row-value">{value}</span>}{trailing}
  </button>
}

export const weekOptions = [['all', 'Обе недели'], ['odd', 'Нечётная'], ['even', 'Чётная']] as const
export const syncDate = (iso: string) => new Date(iso).toLocaleDateString('ru-RU', {
  timeZone: 'Europe/Minsk', day: 'numeric', month: 'short',
}).replace(/\.$/, '')
