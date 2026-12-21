import { useEffect, useState } from 'react'
import { Bookmark, CalendarDays, CalendarArrowDown, ChevronLeft, Clock3, GraduationCap, History, Info, List, SlidersHorizontal, Users } from 'lucide-react'
import { timeModes, type TimeMode } from './lib/agenda'
import type { Filters, Profile } from './lib/filters'
import type { Schedule } from './lib/model'
import { isCapacitor, nativeAdapter, type NativeAdapter, type NotificationAccess, type ReminderStatus } from './lib/native'
import { facultyScope, type NativeState } from './lib/nativeState'
import { cleanName, densities, monogram, profileKey, profileLabel, subgroups, weeks, type Density } from './lib/profiles'
import type { NativeSession } from './lib/syncStore'
import { dayLabel, minskNow } from './lib/time'
import { modes, palettes, type Appearance } from './lib/themes'
import { Choice, Modal, Row, Segments, Sheet, syncDate } from './ui'

export type Panel = 'profile' | 'saved' | 'filters' | 'session' | 'calendar' | 'diff' | 'time' | 'about' | 'search' | 'rooms' | 'windows' | 'week'

interface SettingsProps {
  native?: NativeSession['view']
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

export function Settings({ native, data, filters, profiles, hidden, update, appearance, setAppearance, density, setDensity, time, open, close }: SettingsProps) {
  const [bridge] = useState(() => native && isCapacitor() ? reminderBridge(nativeAdapter()) : undefined)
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
      {native && bridge && native.preferences.active && <Reminders bridge={bridge} session={native} filters={filters}
        publication={data.contentHash} key={profileKey(filters)} />}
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

function reminderBridge({ host, notificationAccess, reminderStatus, cancelReminders, openSystemSettings }: NativeAdapter) {
  if (host === 'android' && notificationAccess && reminderStatus && cancelReminders && openSystemSettings) {
    return { notificationAccess, reminderStatus, cancelReminders, openSystemSettings }
  }
}

const leads = [['5', '5 мин'], ['10', '10 мин'], ['15', '15 мин']] as const
function nextReminder(status: ReminderStatus, approximate: boolean) {
  if (!status.nextAt) return status.reason === 'empty' ? 'Нет ближайших пар' : 'Выключены'
  const { time, date } = minskNow(new Date(status.nextAt))
  return `${approximate ? 'Примерно' : 'Ближайшее'} в ${time}, ${dayLabel(date)}`
}

function Reminders({ bridge, session, filters, publication }: {
  bridge: NonNullable<ReturnType<typeof reminderBridge>>; session: NativeSession['view']; filters: Filters; publication: string
}) {
  const { enabled, leadMinutes } = session.preferences.notifications
  const [access, setAccess] = useState<NotificationAccess>()
  const [status, setStatus] = useState<ReminderStatus>()
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const faculty = facultyScope(filters)
  const blocked = access?.post === 'denied' || access?.post === 'blocked' || status?.reason === 'blocked'
  const approximate = status?.approximate || access?.exact === 'denied' || access?.exact === 'blocked'
  const interrupted = enabled && status?.reason === 'off' && !busy && !session.problem

  useEffect(() => {
    if (busy) return
    let generation = 0, timer: number | undefined
    async function refresh() {
      if (document.hidden) return
      const current = ++generation
      clearTimeout(timer)
      try {
        const [permission, next] = await Promise.all([bridge.notificationAccess(false), bridge.reminderStatus()])
        if (current !== generation) return
        setAccess(permission); setStatus(next)
        if (next.nextAt) {
          const delay = Date.parse(next.nextAt) - Date.now()
          if (delay > 0) timer = window.setTimeout(refresh, delay + 1000)
        }
      } catch { if (current === generation) setError('Не удалось проверить напоминания. Откройте настройки ещё раз.') }
    }
    void refresh()
    window.addEventListener('fpmi-resume', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      generation++; clearTimeout(timer)
      window.removeEventListener('fpmi-resume', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [bridge, busy, publication, session])

  async function save(patch: Partial<NativeState['notifications']>) {
    setBusy(true); setError(''); setConfirm(false)
    try {
      if (patch.enabled === true) {
        const permission = await bridge.notificationAccess(true)
        setAccess(permission)
        if (permission.post !== 'granted') return
      } else if (patch.enabled === false) {
        // Send the veto before touching the CAS queue, even if a previous save is stuck.
        try { await bridge.cancelReminders() }
        catch { setError('Не удалось подтвердить отключение. Проверьте уведомления в системе.') }
      }
      await session.change(current => {
        // A rebased enable must never apply to a different, unconfirmed audience.
        if (patch.enabled && (!current.active || profileKey(current.active) !== profileKey(filters))) return {}
        return { notifications: { ...current.notifications, ...patch } }
      })
    } catch { setError('Не удалось изменить напоминания. Проверьте уведомления в системе.') }
    finally { setBusy(false) }
  }
  async function retry() {
    setBusy(true)
    try { await session.retry() } finally { setBusy(false) }
  }
  function settings(panel: 'notifications' | 'exact') {
    void bridge.openSystemSettings(panel).catch(() => setError('Откройте настройки приложения в Android.'))
  }
  return <section className="surface reminders" aria-label="Напоминания о парах" aria-busy={busy}>
    <h2>Напоминания о парах</h2>
    <p className="muted">{cleanName(profileLabel(filters, true))}. Учитываем выбранные фильтры и время Минска.
      {!enabled && access?.post === 'prompt' && ' Для напоминаний Android попросит разрешить уведомления.'}</p>
    <div className="reminder-toggle">
      <span role="status">{busy ? 'Проверяем…' : blocked ? 'Уведомления запрещены в системе'
        : session.problem ? 'Настройки не сохранены' : interrupted ? 'Напоминания приостановлены'
        : !enabled ? 'Выключены' : status ? nextReminder(status, approximate) : 'Проверяем…'}</span>
      {!confirm && (enabled || !blocked) && <button className="pill" disabled={busy || (!enabled && (!access || !!session.problem))}
        onClick={() => !enabled && faculty ? setConfirm(true) : void save({ enabled: !enabled })}>
        {enabled ? 'Выключить' : 'Включить'}
      </button>}
    </div>
    {confirm && !blocked && <div className="reminder-warning">
      <p role="alert">Выбран весь факультет. Напоминания придут о парах всех групп, их может быть много.</p>
      <button className="pill" onClick={() => void save({ enabled: true })}>Включить для всего факультета</button>
      <button onClick={() => setConfirm(false)}>Отмена</button>
    </div>}
    <fieldset disabled={busy || !!session.problem}>
      <legend className="palette-label">За сколько до начала пары</legend>
      <Segments label="Время напоминания" options={leads} value={`${leadMinutes}` as const}
        onChange={v => void save({ leadMinutes: Number(v) as 5 | 10 | 15 })} />
    </fieldset>
    {error && <p role="alert">{error}</p>}
    {session.problem && <p role="alert">Не удалось сохранить изменения. Проверьте настройки уведомлений в Android.</p>}
    {session.problem === 'unsaved' && <button className="pill" disabled={busy} onClick={retry}>Повторить сохранение</button>}
    {(blocked || error || session.problem || interrupted) && <button className="pill" onClick={() => settings('notifications')}>
      Настройки уведомлений
    </button>}
    {enabled && !blocked && !session.problem && approximate && <>
      <p className="muted">Android может задержать напоминание. Для более точного времени разрешите точные сигналы.</p>
      <button className="pill" onClick={() => settings('exact')}>Настройки точных сигналов</button>
    </>}
  </section>
}

export function TimeSheet({ time, change, close }: { time: TimeMode; change: (v: TimeMode) => void; close: () => void }) {
  return <Sheet title="Режим времени" close={close}>
    <p className="note">По умолчанию — текущее время Минска. В деморежиме меняются только дата и время.</p>
    {timeModes.map(([key, name]) => <Choice key={key} selected={time === key} select={() => { change(key); close() }}>{name}</Choice>)}
  </Sheet>
}
