import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Modal } from './ui'
import './onboarding.css'

const steps = [
  {
    target: '.search-trigger', radius: 'var(--pill)', title: 'Поиск по расписанию',
    text: 'Нажмите сюда, чтобы найти преподавателя, другую группу или аудиторию. Результат откроется поверх вашего расписания. Сменить группу можно в настройках.',
  },
  {
    target: '.carousel', radius: 'var(--squircle)', title: 'Главные карточки',
    text: 'Листайте вбок: текущая пара, окна на сегодня и свободные аудитории прямо сейчас.',
  },
  {
    target: '.dashboard .day-strip', radius: 'var(--tile)', title: 'Дни и неделя',
    text: 'Тапайте по дням или свайпайте расписание вбок. «Вся неделя» откроет календарь.',
  },
  {
    target: '.actions', radius: 'var(--tile)', title: 'Аудитории, окна, фильтры',
    text: 'План этажа, общие окна для нескольких групп и фильтр по предметам.',
  },
  {
    target: '.masthead > .icon', radius: 'var(--pill)', title: 'Настройки и сессия',
    text: 'Темы, экспорт в календарь (.ics) и сроки зимней сессии.',
  },
]

const gap = 16
const clamp = (value: number, max: number) => Math.max(0, Math.min(value, max))

function trackTarget(target: HTMLElement, spot: HTMLElement, card: HTMLElement) {
  const area = card.parentElement!
  const viewport = window.visualViewport
  function position(center: boolean) {
    if (center) target.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' })
    const bounds = area.getBoundingClientRect()
    const { width, height } = card.getBoundingClientRect()
    let rect = target.getBoundingClientRect()
    const below = bounds.bottom - rect.bottom - gap
    const above = rect.top - gap - bounds.top
    // On short screens, centering can split the available space into two unusable halves.
    if (center && Math.max(below, above) < height) {
      window.scrollBy({ top: below >= above ? Math.ceil(height - below) : -Math.ceil(height - above), behavior: 'instant' })
      rect = target.getBoundingClientRect()
    }
    Object.assign(spot.style, {
      top: `${rect.top}px`, left: `${rect.left}px`, width: `${rect.width}px`, height: `${rect.height}px`,
    })
    const top = rect.bottom + gap + height <= bounds.bottom ? rect.bottom + gap : rect.top - gap - height
    const left = (rect.left + rect.right - width) / 2
    card.style.top = `${clamp(top - bounds.top, bounds.height - height)}px`
    card.style.left = `${clamp(left - bounds.left, bounds.width - width)}px`
  }
  const reveal = () => position(true)
  const follow = () => position(false)
  reveal()
  const observer = new ResizeObserver(reveal)
  observer.observe(target)
  observer.observe(card)
  observer.observe(area)
  observer.observe(document.body) // A sync notice can shift the dashboard without resizing the target.
  window.addEventListener('resize', reveal)
  window.addEventListener('scroll', follow)
  viewport?.addEventListener('resize', reveal)
  viewport?.addEventListener('scroll', follow)
  return () => {
    observer.disconnect()
    window.removeEventListener('resize', reveal)
    window.removeEventListener('scroll', follow)
    viewport?.removeEventListener('resize', reveal)
    viewport?.removeEventListener('scroll', follow)
  }
}

function keepFocus(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== 'Tab') return
  const buttons = event.currentTarget.querySelectorAll('button')
  const first = buttons[0], last = buttons[buttons.length - 1]
  if (event.target !== (event.shiftKey ? first : last)) return
  event.preventDefault()
  const next = event.shiftKey ? last : first
  next.focus()
}

export function Onboarding({ close }: { close: () => void }) {
  const [index, setIndex] = useState(0)
  const step = steps[index], last = index === steps.length - 1
  const spot = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const next = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    // Going back to step one removes the focused Back button.
    if (!card.current!.contains(document.activeElement)) next.current!.focus({ preventScroll: true })
    return trackTarget(document.querySelector<HTMLElement>(step.target)!, spot.current!, card.current!)
  }, [step])
  useEffect(() => () => {
    // Neither the initial picker nor the replay button survives the tour.
    window.scrollTo(0, 0)
    document.querySelector<HTMLButtonElement>('.masthead > .icon')?.focus({ preventScroll: true })
  }, [])
  return <Modal title="Обучение" className="tour-dialog" describedBy="tour-step" close={close} dismissOnBackdrop={false}>
    <div className="tour-spot" ref={spot} style={{ borderRadius: step.radius }} aria-hidden="true" />
    <div className="tour-area">
      <div className="tour-card surface" ref={card} onKeyDown={keepFocus}>
        <div id="tour-step" aria-live="polite" aria-atomic="true">
          <header><h2>{step.title}</h2><small>{index + 1} из {steps.length}</small></header>
          <p>{step.text}</p>
        </div>
        <footer>
          <button onClick={close}>Пропустить</button>
          {index > 0 && <button onClick={() => setIndex(index - 1)}>Назад</button>}
          <button className="pill" ref={next} data-focus onClick={last ? close : () => setIndex(index + 1)}>
            {last ? 'Готово' : 'Далее'}
          </button>
        </footer>
      </div>
    </div>
  </Modal>
}
