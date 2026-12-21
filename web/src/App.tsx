import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useState } from 'react'
import { RefreshCw, WifiOff } from 'lucide-react'
import { AboutSheet, DiffSheet, ExportSheet } from './Extras'
import { FilterSheet } from './Filters'
import { LessonSheet, SearchSheet } from './Lookup'
import { Onboarding } from './Onboarding'
import { ProfilePicker, SavedProfiles } from './Profiles'
import { SessionSheet } from './SessionSheet'
import { Settings, TimeSheet, type Panel } from './Settings'
import { PreviewSheet, Today, WeekSheet } from './Today'
import { Rooms, suggestedTargets, Windows } from './Windows'
import { clockFor, handoff, timeModes, type TimeMode } from './lib/agenda'
import { blank, encode, matches, type Filters, type Profile } from './lib/filters'
import type { Slot, Snapshot } from './lib/model'
import { cleanName, filterStats, initialFilters, pin, profileKey, profileLabel, subjectsFor, validProfiles, type Density } from './lib/profiles'
import { backHandler, haptic, isCapacitor, isTauri, nativeAdapter, shareBaseUrl } from './lib/native'
import { bookmarkEdit } from './lib/nativeState'
import { applyTheme, load, readAppearance, save, type Appearance } from './lib/themes'
import { focusDate, onDay, parity, validDate } from './lib/time'
import { lessonPeriod, type Target } from './lib/windows'
import { syncDate, trackViewport } from './ui'
import { useAppUpdate, useSchedule } from './useSchedule'

function shareUrl(filters: Filters, date: string, base = location.pathname) {
  const url = new URL(base, location.origin)
  url.search = encode(filters)
  url.searchParams.set('day', date)
  return url
}

function browserPreferences() {
  const saved = load<unknown>('profiles', [])
  const profiles = validProfiles(saved) ? saved.map(p => ({ ...p, name: cleanName(p.name) })) : []
  const oldHome = cleanName(String(load('home', '')))
  const legacy = profiles.find(p => p.name === oldHome)
  const raw = load<unknown>('homeKey', legacy ? profileKey(legacy.filters) : '')
  const homeKey = typeof raw === 'string' ? raw : ''
  const density: Density = load<string>('density', '') === 'compact' ? 'compact' : 'standard'
  const active = initialFilters(location.search, profiles, homeKey, load('active', null)) ?? null
  return { profiles, homeKey, density, active, appearance: readAppearance() }
}

// Browsing never owns the dashboard filters or date. Only the last layer can be dismissed.
type Layer = { slot: Slot; day: string; hint?: string } | { filters: Filters; day: string }

export function App({ telegram = false }: { telegram?: boolean }) {
  const sync = useSchedule()
  // Listen for a new controller even while the initial schedule is loading.
  const [hasDialog, setHasDialog] = useState(false)
  const appUpdate = useAppUpdate(hasDialog)
  useLayoutEffect(trackViewport, [])
  if (sync.snapshot && (!isCapacitor() || sync.native)) return <Timetable snapshot={sync.snapshot} native={sync.native} stale={sync.failed} updated={sync.updated}
    appUpdate={appUpdate} onDialogChange={setHasDialog} acknowledge={sync.acknowledge} telegram={telegram} />
  return <main className="startup" role="status">
    <img src={`${import.meta.env.BASE_URL}mark.svg`} width={56} height={56} alt="" />
    <h1>Расписание ФПМИ</h1>
    {sync.failed ? <><p>{isCapacitor() ? 'Не удалось открыть локальное расписание. Попробуйте переустановить приложение.'
      : `Не удалось проверить расписание.${isTauri() ? '' : ' Для первой загрузки нужен интернет.'}`}</p>
      <button className="primary" onClick={() => location.reload()}>Попробовать снова</button></> : <p>Загружаем расписание…</p>}
  </main>
}

function Timetable({ snapshot, native, stale, updated, appUpdate, onDialogChange, acknowledge, telegram }: {
  snapshot: Snapshot; native: ReturnType<typeof useSchedule>['native']; stale: boolean; updated: boolean; acknowledge: () => void; telegram: boolean
  appUpdate: ReturnType<typeof useAppUpdate>; onDialogChange: (open: boolean) => void
}) {
  // Only this component owns a verified snapshot and a mounted dashboard or
  // picker. Startup, repair screens and an unmounted hydration cannot confirm.
  const mounted = native?.mounted
  useEffect(() => { mounted?.() }, [mounted])
  const data = snapshot.schedule, config = data.semesterConfig
  const [browser, setBrowser] = useState(() => native?.preferences ?? browserPreferences())
  const { appearance, density, profiles, homeKey: home, active } = native?.preferences ?? browser
  const query = native ? '' : location.search
  const filters = useMemo(() => active ?? blank(), [active])
  const [time, setTime] = useState<TimeMode>(() => {
    const demo = new URLSearchParams(query).get('demo')
    return timeModes.find(([key]) => key === demo)?.[0] ?? 'real'
  })
  const [now, setNow] = useState(() => clockFor(time, data))
  const [date, setDate] = useState(() => {
    const requested = new URLSearchParams(query).get('day')
    return focusDate(validDate(requested) ? requested : now.date, config, filters.p)
  })
  const [settings, setSettings] = useState(false)
  const [panel, setPanel] = useState<Panel | 'tour' | undefined>(active ? undefined : 'profile')
  const [layers, setLayers] = useState<Layer[]>([])
  const [participants, setParticipants] = useState<Target[]>()
  const [toSave, setToSave] = useState<Filters>()
  const slots = useMemo(() => data.slots.filter(s => matches(s, filters)), [data, filters])
  const stats = useMemo(() => filterStats(filters, subjectsFor(data, filters)), [data, filters])
  const hasDialog = !!(settings || panel || layers.length)
  useLayoutEffect(() => onDialogChange(hasDialog), [hasDialog, onDialogChange])

  useLayoutEffect(() => {
    const media = matchMedia('(prefers-color-scheme: dark)')
    const update = () => applyTheme(appearance)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [appearance])
  useEffect(() => backHandler(hasDialog ? () => {
    // Includes a nested participant picker or room list opened from common windows.
    const top = Array.from(document.querySelectorAll('dialog[open]')).at(-1)
    top?.dispatchEvent(new Event('cancel', { cancelable: true }))
  } : undefined), [hasDialog, telegram])
  useEffect(() => {
    if (time !== 'real') return
    const refresh = () => {
      const next = clockFor('real', data)
      if (next.date !== now.date && date === focusDate(now.date, config, filters.p)) setDate(focusDate(next.date, config, filters.p))
      if (next.time !== now.time || next.date !== now.date) setNow(next)
    }
    const timer = setInterval(refresh, 10_000)
    document.addEventListener('visibilitychange', refresh)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh) }
  }, [data, now, time, config, date, filters.p])
  useEffect(() => {
    if (isCapacitor()) return // Keep the privileged WebView at its fixed local entry.
    const url = shareUrl(filters, date)
    const params = new URLSearchParams(location.search)
    if (time !== 'real') url.searchParams.set('demo', time)
    if (params.has('palette')) url.searchParams.set('palette', appearance.palette)
    if (params.has('mode')) url.searchParams.set('mode', appearance.mode)
    url.hash = location.hash
    history.replaceState(null, '', url)
  }, [filters, date, time, appearance])

  function changeTime(value: TimeMode) {
    const next = clockFor(value, data)
    setTime(value); setNow(next); setDate(focusDate(next.date, config, filters.p))
  }
  const showToday = useEffectEvent(() => {
    setLayers([]); setParticipants(undefined); setToSave(undefined)
    setSettings(false); setPanel(active ? undefined : 'profile')
    changeTime('real') // Recompute Minsk time and focusDate without changing the applied week.
    window.scrollTo(0, 0)
  })
  useLayoutEffect(() => {
    if (mounted) return nativeAdapter().onTarget?.(({ view }) => { if (view === 'today') showToday() }, native.preferences)
  }, [mounted])
  function changeAppearance(next: Appearance) {
    if (native) {
      const patch = next.mode !== appearance.mode ? { mode: next.mode } : { palette: next.palette }
      void native.change(current => ({ appearance: { ...current.appearance, ...patch } }))
    } else {
      setBrowser(prev => ({ ...prev, appearance: next }))
      save('palette', next.palette); save('mode', next.mode)
    }
    haptic()
  }
  function changeDensity(value: Density) {
    if (native) void native.change(() => ({ density: value }))
    else { setBrowser(prev => ({ ...prev, density: value })); save('density', value) }
  }
  function select(day: string) {
    const chosen = focusDate(day, config)
    if (!native && filters.p !== 'all' && filters.p !== parity(chosen, config)) update({ ...filters, p: 'all' })
    setDate(chosen)
  }
  function update(f: Filters, field?: 'sg' | 'p') {
    if (native) void native.change(current => ({
      active: field && current.active ? { ...current.active, [field]: f[field] } : f,
    }))
    else { setBrowser(prev => ({ ...prev, active: f })); save('active', f) }
    setParticipants(undefined)
    const anchored = date === focusDate(now.date, config, filters.p)
    setDate(focusDate(anchored ? now.date : date, config, f.p))
  }
  function close() { setPanel(undefined); setToSave(undefined) }
  function choose(f: Filters) {
    // Check before update writes active. A returning user can have bookmarks but no default profile.
    const welcome = !active && (native ? !native.preferences.tourDone && !profiles.length
      : !load('tourDone', false) && load('active', null) === null && load('profiles', null) === null)
    update(f); close(); setSettings(false)
    if (welcome) setPanel('tour')
    window.scrollTo(0, 0)
  }
  const closePicker = active ? close : () => choose(filters)
  function open(panel: Panel) {
    if (panel === 'windows' && !participants) setParticipants(suggestedTargets(data, filters))
    if (panel === 'diff') acknowledge()
    setPanel(panel)
  }
  function storeProfiles(items: Profile[], key?: string) {
    if (native) void native.change(bookmarkEdit(profiles, items, home, key ?? home))
    else {
      setBrowser(prev => ({ ...prev, profiles: items, homeKey: key ?? prev.homeKey }))
      save('profiles', items)
      if (key !== undefined) save('homeKey', key)
    }
  }
  function finishTour() {
    if (native) void native.change(() => ({ tourDone: true }))
    else save('tourDone', true)
    close()
  }
  function preview(filters: Filters, day = date) { setLayers(stack => [...stack, { filters, day }]) }
  function details(slot: Slot, day = date) {
    const today = !panel && !layers.length && day === now.date ? onDay(slots, day, config) : []
    const hint = today.includes(slot) ? handoff(slot, today) : undefined
    setLayers(stack => [...stack, { slot, day, hint }])
  }
  function back() { setLayers(stack => stack.slice(0, -1)) }
  const agenda = { data, slots, date, select, week: filters.p, now, details }
  return <div className="shell" data-density={density}>
    {native?.problem === 'read-only' && <p className="notice" role="alert">Изменения не сохраняются. Обновите приложение.</p>}
    {native?.problem === 'unreadable' && <button className="notice" onClick={() => location.reload()}>
      Не удалось прочитать настройки. Изменения не сохраняются. Повторить
    </button>}
    {native?.problem === 'unsaved' && <button className="notice" onClick={native.retry}>
      <RefreshCw size={17} />Не удалось сохранить изменения. Повторить
    </button>}
    {stale && <p className="notice" role="status"><WifiOff size={17} />Сохранённая версия от {syncDate(data.generatedAt)}</p>}
    {appUpdate.deferred && <button className="notice" onClick={appUpdate.applyUpdate}><RefreshCw size={17} />Доступно обновление. Обновить</button>}
    {appUpdate.apk && <a className="notice" href={appUpdate.apk.apkUrl} target="_blank" rel="noreferrer">
      Доступна новая версия {appUpdate.apk.version}. Скачать
    </a>}
    {updated && <button className="notice" onClick={() => open('diff')}>Расписание обновилось. Изменения ({snapshot.version.diffCount})</button>}
    <Today {...agenda} profile={profileLabel(filters)} count={stats.count}
      settings={() => setSettings(true)} open={open} />
    {settings && <Settings {...{ data, filters, profiles, appearance, density, time, open, native }} hidden={stats.hidden}
      update={f => update(f, f.sg !== filters.sg ? 'sg' : 'p')}
      setAppearance={changeAppearance} setDensity={changeDensity} close={() => setSettings(false)} />}
    {panel === 'week' && <WeekSheet {...agenda} close={close} />}
    {panel === 'search' && <SearchSheet data={data} preview={preview} close={close}
      details={slot => details(slot, lessonPeriod(data, date, slot).day)} />}
    {panel === 'profile' && <ProfilePicker {...{ data, filters, profiles, choose }} firstRun={!active} close={closePicker} saved={() => open('saved')} />}
    {panel === 'saved' && <SavedProfiles {...{ profiles, home, choose }} close={closePicker} filters={toSave ?? filters}
      update={storeProfiles} />}
    {panel === 'filters' && <FilterSheet data={data} filters={filters} apply={choose}
      store={f => { setToSave(f); open('saved') }} close={close} />}
    {panel === 'session' && <SessionSheet close={close} />}
    {panel === 'calendar' && <ExportSheet {...{ data, slots, filters, close }} />}
    {panel === 'diff' && <DiffSheet {...{ snapshot, filters, close }} />}
    {panel === 'time' && <TimeSheet time={time} change={changeTime} close={close} />}
    {panel === 'about' && <AboutSheet data={data} update={appUpdate} url={shareUrl(filters, date, shareBaseUrl()).href}
      close={close} replay={() => { setSettings(false); setPanel('tour') }} />}
    {panel === 'tour' && <Onboarding close={finishTour} />}
    {panel === 'rooms' && <Rooms {...{ data, date, now, preview, close }} />}
    {panel === 'windows' && <Windows {...{ data, date, now, preview, close }} selected={participants ?? []} setSelected={setParticipants} />}
    {layers.map((layer, depth) => 'slot' in layer
      ? <LessonSheet key={depth} {...layer} {...{ data, now, preview }} close={back} />
      : <PreviewSheet key={depth} {...layer} {...{ data, now, details }} close={back}
        saved={profiles.some(p => profileKey(p.filters) === profileKey(layer.filters))}
        save={() => storeProfiles(pin(profiles, layer.filters))} />)}
  </div>
}
