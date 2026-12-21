type Insets = Partial<Record<'top' | 'bottom' | 'left' | 'right', number>>
interface WebApp {
  ready?(): void
  expand?(): void
  setHeaderColor?(color: string): void
  setBackgroundColor?(color: string): void
  setBottomBarColor?(color: string): void
  safeAreaInset?: Insets
  contentSafeAreaInset?: Insets
  onEvent?(event: string, fn: () => void): void
  offEvent?(event: string, fn: () => void): void
  HapticFeedback?: { selectionChanged(): void }
  BackButton?: { show(): void; hide(): void; onClick(fn: () => void): void; offClick(fn: () => void): void }
}
declare global { interface Window { Telegram?: { WebApp?: WebApp } } }
const app = () => window.Telegram?.WebApp
function optional(action: () => void) {
  try { action() } catch { /* Older Telegram clients may reject newer methods. */ }
}
export function telegramTheme(color: string) {
  optional(() => app()?.setHeaderColor?.(color))
  optional(() => app()?.setBackgroundColor?.(color))
  optional(() => app()?.setBottomBarColor?.(color))
}
export function haptic() { optional(() => app()?.HapticFeedback?.selectionChanged()) }
export function backHandler(close?: () => void) {
  const button = app()?.BackButton
  if (!button || !close) {
    optional(() => button?.hide())
    return
  }
  optional(() => { button.onClick(close); button.show() })
  return () => optional(() => { button.offClick(close); button.hide() })
}
function insets() {
  const tg = app()
  for (const edge of ['top', 'bottom', 'left', 'right'] as const) {
    const px = (tg?.safeAreaInset?.[edge] ?? 0) + (tg?.contentSafeAreaInset?.[edge] ?? 0)
    document.documentElement.style.setProperty(`--tg-${edge}`, `${px}px`)
  }
}
export function startTelegram(connected: () => void) {
  function ready() {
    const tg = app()
    if (!tg) return
    optional(() => tg.ready?.())
    optional(() => tg.expand?.())
    insets()
    optional(() => tg.onEvent?.('safeAreaChanged', insets))
    optional(() => tg.onEvent?.('contentSafeAreaChanged', insets))
    connected()
  }
  // Ordinary browser visits (including offline launches) need no third-party script.
  if (app()) ready()
  else if (/(?:^|[#?&])tgWebApp(?:Data|Platform|Version)=/.test(location.hash + location.search)) {
    const script = document.createElement('script')
    script.src = 'https://telegram.org/js/telegram-web-app.js'
    script.onload = ready
    document.head.append(script)
  }
}
