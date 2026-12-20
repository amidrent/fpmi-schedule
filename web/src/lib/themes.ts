import { telegramTheme } from './telegram'

export const palettes = [
  ['graphite', 'Графит'], ['onyx', 'Оникс'], ['stone', 'Камень'], ['twilight', 'Сумерки'],
] as const
export const modes = [['system', 'Системная'], ['light', 'Светлая'], ['dark', 'Тёмная']] as const
export type Appearance = { palette: typeof palettes[number][0]; mode: typeof modes[number][0] }

export function load<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(`fpmi:${key}`) ?? 'null') ?? fallback }
  catch { return fallback }
}
export function save<T>(key: string, value: T) {
  try { localStorage.setItem(`fpmi:${key}`, JSON.stringify(value)) } catch { /* ephemeral session */ }
}

export function readAppearance(): Appearance {
  const params = new URLSearchParams(location.search)
  const palette = params.get('palette') ?? load('palette', '')
  const mode = params.get('mode') ?? load('mode', '')
  return {
    palette: palettes.find(([id]) => id === palette)?.[0] ?? 'graphite',
    mode: modes.find(([id]) => id === mode)?.[0] ?? 'system',
  }
}

export function applyTheme({ palette, mode }: Appearance) {
  const root = document.documentElement
  root.dataset.palette = palette
  root.dataset.mode = mode
  root.dataset.resolved = mode === 'system' ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : mode
  // CSS is the single source of truth for both the PWA and Telegram chrome.
  // The CSS minifier may shorten the color, while Telegram requires #RRGGBB.
  const ground = getComputedStyle(root).getPropertyValue('--ground').trim().toUpperCase()
    .replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3')
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', ground)
  telegramTheme(ground)
}
