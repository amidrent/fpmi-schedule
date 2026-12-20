import { useEffect, useRef, type ReactNode } from 'react'
import { Check, ChevronRight, Search, X } from 'lucide-react'
import { haptic } from './lib/telegram'

export function Sheet({ title, children, close, footer }: {
  title: string; children: ReactNode; close: () => void; footer?: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog ref={ref} aria-label={title} onCancel={e => { e.preventDefault(); close() }}
    onClick={e => { if (e.target === ref.current) close() }}>
    <div className="sheet">
      <div className="sheet-head flex items-center justify-between gap-2">
        <h2>{title}</h2><button className="icon" aria-label="Закрыть" onClick={close}><X /></button>
      </div>
      <div className="sheet-body">{children}</div>
      {footer && <div className="sheet-footer">{footer}</div>}
    </div>
  </dialog>
}

export function Segments<T extends string>({ label, options, value, onChange, small = false }: {
  label: string; options: ReadonlyArray<readonly [T, string]>; value: T; onChange: (v: T) => void; small?: boolean
}) {
  return <div className={`segments well${small ? ' compact' : ''}`} role="group" aria-label={label}>
    {options.map(([id, name]) => <button key={id} aria-pressed={value === id}
      onClick={() => { haptic(); onChange(id) }}>{name}</button>)}
  </div>
}

export function SearchField({ value, change, label, children }: {
  value: string; change: (v: string) => void; label: string; children?: ReactNode
}) {
  return <div className="search well flex items-center">
    <Search size={19} aria-hidden="true" />
    <input type="search" autoComplete="off" value={value} aria-label={label} placeholder={label}
      onChange={e => change(e.target.value)} />
    {value && <button className="icon" aria-label="Очистить поиск" onClick={() => change('')}><X size={18} /></button>}
    {children}
  </div>
}

export function Choice({ selected, children, select }: {
  selected: boolean; children: ReactNode; select: () => void
}) {
  return <button className="choice row" aria-pressed={selected} onClick={select}>
    <span>{children}</span>{selected ? <Check size={18} /> : <span className="check-box" />}
  </button>
}

export function Row({ children, click, trailing = <ChevronRight size={18} /> }: {
  children: ReactNode; click: () => void; trailing?: ReactNode
}) {
  return <button className="row" onClick={click}><span className="flex items-center gap-3">{children}</span>{trailing}</button>
}

export const weekOptions = [['all', 'Обе недели'], ['even', 'Чётная'], ['odd', 'Нечётная']] as const
export const weekShort = [['all', 'Все'], ['even', 'Чёт'], ['odd', 'Нечёт']] as const
export const numberLabel = (n: number, one: string, few: string, many: string) =>
  `${n} ${n % 100 >= 11 && n % 100 <= 14 ? many : n % 10 === 1 ? one : n % 10 >= 2 && n % 10 <= 4 ? few : many}`
export const lessonCount = (n: number) => numberLabel(n, 'пара', 'пары', 'пар')
