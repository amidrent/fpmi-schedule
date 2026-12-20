import { useCallback, useEffect, useMemo, useState } from 'react'
import { Bookmark, CalendarDays, CircleEllipsis, Clock3, Contrast, Plus, Share2, SlidersHorizontal, WifiOff } from 'lucide-react'
import { DiffSheet, ExportSheet, More, Themes, type Extra } from './Extras'
import { FilterSheet, ProfilesSheet } from './Filters'
import { LessonSheet, Live, Today } from './Today'
import { suggestedTargets, Windows } from './Windows'
import { blank, countFilters, decode, encode, filterTitle, initialProfile, matches, type Filters, type Profile } from './lib/filters'
import type { Slot, Snapshot, Week } from './lib/model'
import { backHandler, haptic } from './lib/telegram'
import { applyTheme, load, save, savedTheme, type Theme } from './lib/themes'
import { focusDate, minskNow, parity, validDate } from './lib/time'
import type { Target } from './lib/windows'
import { SearchField, Sheet } from './ui'
import { useSchedule } from './useSchedule'

type Panel = Extra | 'filters' | 'lesson' | 'share'
type View = 'today' | 'windows'
const nav = [
  ['today', 'Сегодня', CalendarDays], ['filters', 'Фильтры', SlidersHorizontal],
  ['windows', 'Окна', Clock3], ['more', 'Ещё', CircleEllipsis],
] as const
const currentUrl = (filters: Filters, date: string) => {
  const url = new URL(location.pathname, location.origin)
  url.search = encode(filters)
  url.searchParams.set('day', date)
  return url
}

export function App() {
  const sync = useSchedule()
  if (sync.snapshot) return <Timetable snapshot={sync.snapshot} stale={sync.failed} updated={sync.updated} acknowledge={sync.acknowledge} />
  return <main className="startup" role="status">
    <img src={`${import.meta.env.BASE_URL}mark.svg`} width={48} height={48} alt="" />
    <h2>Расписание ФПМИ</h2>
    {sync.failed ? <><p>Не удалось получить проверенную версию расписания. Для первой загрузки нужен интернет.</p>
      <button className="primary" onClick={() => location.reload()}>Попробовать снова</button></> : <p>Загружаем расписание…</p>}
  </main>
}

function Timetable({ snapshot, stale, updated, acknowledge }: {
  snapshot: Snapshot; stale: boolean; updated: boolean; acknowledge: () => void
}) {
  const data = snapshot.schedule, config = data.semesterConfig
  const [now, setNow] = useState(() => minskNow())
  const [theme, setTheme] = useState(savedTheme)
  const [profiles, setProfiles] = useState(() => load<Profile[]>('profiles', [initialProfile]))
  const [home, setHome] = useState(() => load('home', initialProfile.name))
  const [filters, setFilters] = useState<Filters>(() => {
    const params = new URLSearchParams(location.search)
    const shared = decode(location.search)
    if (params.has('day') || encode(shared)) return shared
    return profiles.find(p => p.name === home)?.filters ?? blank()
  })
  const [date, setDate] = useState(() => {
    const requested = new URLSearchParams(location.search).get('day')
    return focusDate(validDate(requested) ? requested : now.date, config, filters.p)
  })
  const [panel, open] = useState<Panel>()
  const [view, setView] = useState<View>('today')
  const [lesson, setLesson] = useState<Slot>()
  const [participants, setParticipants] = useState<Target[]>()
  const [toSave, setToSave] = useState<Filters>()
  const [notice, setNotice] = useState('')
  const slots = useMemo(() => data.slots.filter(s => matches(s, filters)), [data, filters])
  const encoded = encode(filters)
  const selectedProfile = profiles.find(p => encode(p.filters) === encoded)
  const close = useCallback(() => { open(undefined); setToSave(undefined) }, [])
  const back = useCallback(() => { setView('today'); window.scrollTo(0, 0) }, [])
  useEffect(() => {
    if (panel || view !== 'windows') return backHandler(panel ? close : undefined)
  }, [panel, view, close])
  useEffect(() => {
    const refresh = () => {
      const next = minskNow()
      if (next.date !== now.date && date === focusDate(now.date, config, filters.p)) setDate(focusDate(next.date, config, filters.p))
      setNow(next)
    }
    const timer = setInterval(refresh, 15_000)
    document.addEventListener('visibilitychange', refresh)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', refresh) }
  }, [now.date, config, date, filters.p])
  useEffect(() => {
    const url = currentUrl(filters, date)
    url.hash = location.hash
    history.replaceState(null, '', url)
  }, [filters, date])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 2600)
    return () => clearTimeout(timer)
  }, [notice])

  function select(day: string) {
    const chosen = focusDate(day, config)
    if (filters.p !== 'all' && filters.p !== parity(chosen, config)) setFilters({ ...filters, p: 'all' })
    setDate(chosen)
  }
  function today() { close(); back(); select(now.date) }
  function choose(f: Filters) {
    setFilters(f)
    setParticipants(undefined)
    setDate(focusDate(date, config, f.p))
    close(); back()
  }
  function setWeek(p: Week) { setFilters({ ...filters, p }); setDate(focusDate(date, config, p)) }
  function windows(from?: Slot) {
    if (from || !participants) setParticipants(suggestedTargets(data, filters, from))
    close(); setView('windows'); window.scrollTo(0, 0)
  }
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(currentUrl(filters, date).href)
      setNotice('Ссылка скопирована')
      close()
    } catch { open('share') }
  }
  async function share() {
    if (!navigator.share) return copyLink()
    try {
      await navigator.share({ title: 'Расписание ФПМИ БГУ', url: currentUrl(filters, date).href })
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) await copyLink()
    }
  }
  function changeTheme(t: Theme) { applyTheme(t); setTheme(t); save('theme', t); haptic() }
  const number = countFilters(filters)
  return <div className="app">
    <header className="masthead flex items-center justify-between gap-2">
      <button className="brand flex items-center gap-2" onClick={today}>
        <img src={`${import.meta.env.BASE_URL}mark.svg`} width={29} height={29} alt="" />ФПМИ БГУ
      </button>
      <div className="flex items-center">
        <span className="clock mono" title="Время Минска">{now.time}</span>
        <button className="icon" aria-label="Поделиться" onClick={share}><Share2 size={20} /></button>
        <button className="icon" aria-label="Оформление" onClick={() => open('themes')}><Contrast size={21} /></button>
      </div>
    </header>
    {stale && <p className="notice flex items-center gap-2" role="status"><WifiOff size={17} />Сохранённая версия · {data.generatedAt.slice(0, 10)}</p>}
    {updated && <button className="notice link" onClick={() => { acknowledge(); open('diff') }}>
      Расписание обновилось · Изменения ({snapshot.version.diffCount})</button>}
    <div className="layout">
      <aside className={view === 'windows' ? 'window-aside' : ''}>
        <div className="desktop-heading"><h1>Расписание</h1><p className="muted">{config.term === 'autumn' ? 'Осенний' : 'Весенний'} семестр · {config.year.replace('-', '–')}</p></div>
        <SearchField label="Предмет, группа, преподаватель…" value={filters.q} change={q => { setFilters({ ...filters, q }); setView('today') }}>
          <button className="icon search-filter" aria-label="Настроить фильтры" onClick={() => open('filters')}>
            <SlidersHorizontal size={18} />{!!number && <span />}
          </button>
        </SearchField>
        <div className="profiles flex items-center">
          <div className="rail flex items-center" aria-label="Профили">
            {profiles.map(p => <button key={p.name} aria-pressed={p === selectedProfile} onClick={() => choose(p.filters)}>
              {p.name === home && <Bookmark size={15} />}{p.name}</button>)}
            <button aria-pressed={!encoded && !selectedProfile} onClick={() => choose(blank())}>Весь факультет</button>
          </div>
          <button className="icon" aria-label="Сохранить профиль" onClick={() => open('profiles')}><Plus size={20} /></button>
        </div>
        {!!number && !selectedProfile && <button className="filter-summary link" onClick={() => open('filters')}>{filterTitle(filters)} · {number}</button>}
        <Live data={data} slots={slots} now={now} jump={today} />
        <div className="desktop-footer">ФПМИ БГУ · Время Минска<br/><button className="link" onClick={() => open('diff')}>Источники и изменения</button></div>
      </aside>
      <main>
        {view === 'today' ? <Today data={data} slots={slots} date={date} select={select} week={filters.p} setWeek={setWeek}
          now={now} open={s => { setLesson(s); open('lesson') }} filters={() => open('filters')} /> :
          <Windows selected={participants ?? []} setSelected={setParticipants} data={data} date={date} back={back} blocked={!!panel} />}
      </main>
    </div>
    <nav className="navigation raised" aria-label="Разделы">
      {nav.map(([id, label, Icon]) => <button key={id} aria-current={id === view ? 'page' : undefined} onClick={() => {
        haptic()
        if (id === 'today') today()
        else if (id === 'windows') windows()
        else open(id)
      }}><Icon size={22} /><span>{label}</span></button>)}
    </nav>
    {notice && <div role="status" className="toast raised">{notice}</div>}
    {panel === 'lesson' && lesson && <LessonSheet slot={lesson} data={data} choose={choose} windows={() => windows(lesson)} close={close} />}
    {panel === 'filters' && <FilterSheet data={data} filters={filters} apply={choose} store={f => { setToSave(f); open('profiles') }} close={close} />}
    {panel === 'profiles' && <ProfilesSheet profiles={profiles} filters={toSave ?? filters} home={home} choose={choose} close={close}
      update={(items, name) => { setProfiles(items); setHome(name); save('profiles', items); save('home', name) }} />}
    {panel === 'more' && <More show={open} share={share} close={close} theme={theme} />}
    {panel === 'calendar' && <ExportSheet data={data} slots={slots} filters={filters} close={close} />}
    {panel === 'themes' && <Themes value={theme} change={changeTheme} close={close} />}
    {panel === 'diff' && <DiffSheet snapshot={snapshot} filters={filters} close={close} />}
    {panel === 'share' && <Sheet title="Ссылка на расписание" close={close}>
      <p className="note">Если браузер запрещает копирование, выделите ссылку вручную.</p>
      <input className="well w-full" aria-label="Ссылка" readOnly value={currentUrl(filters, date).href} onFocus={e => e.target.select()} />
      <button className="primary w-full mt-3" onClick={copyLink}>Скопировать ссылку</button>
    </Sheet>}
  </div>
}
