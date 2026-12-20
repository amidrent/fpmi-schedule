import { telegramTheme } from './telegram'

export const themes = {
  paper: ['Бумага', '#F7F5F0', '#245B49'], graphite: ['Графит', '#16171A', '#DDB06B'],
  oled: ['OLED', '#000000', '#A7D6C8'], indigo: ['Индиго', '#F1F4F9', '#3B5B8C'],
  emerald: ['Изумруд', '#EFF5F1', '#1F6E5C'], terracotta: ['Терракота', '#F8F1EA', '#B4533C'],
} as const
export type Theme = keyof typeof themes
export const themeKeys = Object.keys(themes) as Theme[]
export function applyTheme(theme: Theme) {
  const [, paper, accent] = themes[theme]
  const root = document.documentElement
  root.dataset.theme = theme
  root.style.setProperty('--paper', paper)
  root.style.setProperty('--accent', accent)
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', paper)
  telegramTheme(paper)
}
export function load<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(`fpmi:${key}`) ?? 'null') ?? fallback }
  catch { return fallback }
}
export function save<T>(key: string, value: T) {
  try { localStorage.setItem(`fpmi:${key}`, JSON.stringify(value)) } catch { /* ephemeral session */ }
}
export function savedTheme(): Theme {
  const value = load<Theme>('theme', 'paper')
  return themeKeys.includes(value) ? value : 'paper'
}
