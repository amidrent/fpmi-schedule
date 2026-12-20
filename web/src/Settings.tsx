import { Bookmark, CalendarDays, CalendarArrowDown, ChevronLeft, Clock3, GraduationCap, History, Info, List, SlidersHorizontal, Users } from 'lucide-react'
import { timeModes, type TimeMode } from './lib/agenda'
import type { Filters, Profile } from './lib/filters'
import type { Schedule } from './lib/model'
import { densities, monogram, profileLabel, subgroups, weeks, type Density } from './lib/profiles'
import { modes, palettes, type Appearance } from './lib/themes'
import { Choice, Modal, Row, Segments, Sheet, syncDate } from './ui'

export type Panel = 'profile' | 'saved' | 'filters' | 'session' | 'calendar' | 'diff' | 'time' | 'about' | 'search' | 'rooms' | 'windows' | 'week'

interface SettingsProps {
  data: Schedule
  filters: Filters
  profiles: Profile[]
  hidden: number
  update: (filters: Filters) => void
  appearance: Appearance
  setAppearance: (appearance: Appearance) => void
  density: Density
  setDensity: (value: Density) => void
  time: TimeMode
  open: (panel: Panel) => void
  close: () => void
}

export function Settings({ data, filters, profiles, hidden, update, appearance, setAppearance, density, setDensity, time, open, close }: SettingsProps) {
  const teacher = filters.t.length > 0
  const saved = profiles.length > 2 || profiles.some(p => p.filters.t.length || p.filters.g.length !== 1)
    ? String(profiles.length) : profiles.map(p => monogram(p.filters)).join(', ')
  const role = teacher ? 'Преподаватель' : filters.g.length ? 'Студент' : 'Расписание'
  return <Modal title="Настройки" className="settings-dialog" close={close} dismissOnBackdrop={false}>
    <div className="shell settings">
      <header className="settings-head">
        <button className="icon circle" aria-label="Назад" onClick={close}><ChevronLeft /></button>
        <h1>Настройки</h1>
      </header>
      <section className="surface settings-group" aria-label="Профиль">
        <div className="identity">
          <span className="monogram" aria-hidden="true">{monogram(filters)}</span>
          <div><strong>{profileLabel(filters, true)}</strong><small>{role} ФПМИ</small></div>
          <button className="pill" onClick={() => open('profile')}>Сменить</button>
        </div>
        <Row icon={Bookmark} value={saved || 'Нет'} click={() => open('saved')}>Сохранённые профили</Row>
      </section>
      <section className="surface settings-controls" aria-label="Отображение">
        {!teacher && <div>
          <h2><Users size={18} />Подгруппа</h2>
          <Segments label="Подгруппа" options={subgroups} value={filters.sg.length === 1 ? filters.sg[0] : ''}
            onChange={v => update({ ...filters, sg: v ? [v] : [] })} />
        </div>}
        <div>
          <h2><CalendarDays size={18} />Неделя</h2>
          <Segments label="Неделя" options={weeks} value={filters.p} onChange={p => update({ ...filters, p })} />
        </div>
        <div>
          <h2><List size={18} />Плотность</h2>
          <Segments label="Плотность" options={densities} value={density} onChange={setDensity} />
        </div>
      </section>
      <section className="surface settings-controls" aria-label="Тема оформления">
        <div>
          <h2>Тема оформления</h2>
          <Segments label="Тема оформления" options={modes} value={appearance.mode} onChange={mode => setAppearance({ ...appearance, mode })} />
        </div>
        <div>
          <p className="palette-label">Палитра</p>
          <div className="palettes" role="group" aria-label="Палитра">
            {palettes.map(([id, name]) => <button key={id} aria-pressed={appearance.palette === id}
              onClick={() => setAppearance({ ...appearance, palette: id })}>
              <span className={`swatch swatch-${id}`} />{name}
            </button>)}
          </div>
        </div>
      </section>
      <section className="surface settings-group tools" aria-label="Инструменты и данные">
        <Row icon={SlidersHorizontal} click={() => open('filters')} value={hidden ? `Скрыто ${hidden}` : 'Все'}>Фильтры предметов</Row>
        <Row icon={GraduationCap} click={() => open('session')}>Сессия и магистратура</Row>
        <Row icon={CalendarArrowDown} click={() => open('calendar')}>Экспорт в календарь (.ics)</Row>
        <Row icon={History} click={() => open('diff')}>История изменений</Row>
        <Row icon={Clock3} click={() => open('time')} value={timeModes.find(([key]) => key === time)?.[1]}>Режим времени</Row>
        <Row icon={Info} click={() => open('about')} value={`${data.slots.length} занятий, ${syncDate(data.generatedAt)}`}>О приложении</Row>
      </section>
    </div>
  </Modal>
}

export function TimeSheet({ time, change, close }: { time: TimeMode; change: (v: TimeMode) => void; close: () => void }) {
  return <Sheet title="Режим времени" close={close}>
    <p className="note">По умолчанию — текущее время Минска. В деморежиме меняются только дата и время.</p>
    {timeModes.map(([key, name]) => <Choice key={key} selected={time === key} select={() => { change(key); close() }}>{name}</Choice>)}
  </Sheet>
}
