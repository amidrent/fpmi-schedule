import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { CalendarDays, Check, ChevronRight, Search, X, type LucideIcon } from 'lucide-react'
import type { Semester } from './lib/model'
import { haptic } from './lib/telegram'
import { dayLabel, validDate } from './lib/time'

export function trackViewport() {
  const viewport = window.visualViewport
  const style = document.documentElement.style
  function sync() {
    // Some keyboards resize the layout too; only lift sheets by the remaining occluded area.
    const top = Math.max(0, viewport?.offsetTop ?? 0)
    const height = Math.min(window.innerHeight, viewport?.height ?? window.innerHeight)
    style.setProperty('--vv-top', `${top}px`)
    style.setProperty('--vvh', `${height}px`)
    style.setProperty('--kb', `${Math.max(0, window.innerHeight - height - top)}px`)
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

export function Modal({ title, children, close, className, dismissOnBackdrop = true }: {
  title: string; children: ReactNode; close: () => void; className: string; dismissOnBackdrop?: boolean
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    dialog.querySelector<HTMLInputElement>('[data-focus]')?.focus({ preventScroll: true })
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} aria-label={title} className={className}
    onCancel={e => { e.preventDefault(); e.stopPropagation(); close() }}
    onClick={e => { if (dismissOnBackdrop && e.target === ref.current) close() }}>
    {children}
  </dialog>
}

export function Sheet({ title, children, close, toolbar, footer, tall }: {
  title: string; children: ReactNode; close: () => void; toolbar?: ReactNode; footer?: ReactNode; tall?: boolean
}) {
  return <Modal title={title} close={close} className={tall ? 'sheet-dialog sheet-tall' : 'sheet-dialog'}>
    <div className="sheet">
      <div className="sheet-head">
        <h2>{title}</h2><button className="icon" aria-label="Закрыть" onClick={close}><X size={20} /></button>
      </div>
      {toolbar}
      <div className="sheet-body">{children}</div>
      {footer && <div className="sheet-footer">{footer}</div>}
    </div>
  </Modal>
}

export function Segments<T extends string>({ label, options, value, onChange }: {
  label: string; options: ReadonlyArray<readonly [T, string]>; value: T; onChange: (v: T) => void
}) {
  return <div className="segments" role="group" aria-label={label}>
    {options.map(([id, name]) => <button key={id} aria-pressed={value === id}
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

export function DatePicker({ label, day, change, config, caption }: {
  label: string; day: string; change: (v: string) => void; config: Semester; caption?: string
}) {
  return <span className="date-picker">
    <span aria-hidden="true">{caption || (validDate(day) ? `${dayLabel(day)} ${day.slice(0, 4)}` : 'Выберите дату')}<CalendarDays size={18} /></span>
    <input type="date" name="date" value={day} aria-label={label} min={config.semesterStart} max={config.semesterEnd}
      onClick={e => {
        try { e.currentTarget.showPicker?.() } catch { /* Embedded browsers may only allow a native tap. */ }
      }} onChange={e => change(e.target.value)} />
  </span>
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
