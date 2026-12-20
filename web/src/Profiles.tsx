import { useState } from 'react'
import { Bookmark, BookmarkPlus, Check, ChevronRight, House, Trash2 } from 'lucide-react'
import { blank, textKey, type Filters, type Profile } from './lib/filters'
import type { Schedule } from './lib/model'
import { groupProfile, pin, profileKey, profileLabel, subgroups, teacherProfile } from './lib/profiles'
import { Row, SearchField, Segments, Sheet } from './ui'

interface ProfileProps {
  filters: Filters
  profiles: Profile[]
  choose: (filters: Filters) => void
  close: () => void
}

export function ProfilePicker({ data, filters, profiles, choose, saved, close, firstRun }: ProfileProps & {
  data: Schedule; saved: () => void; firstRun: boolean
}) {
  const [role, setRole] = useState<'student' | 'teacher'>(filters.t.length ? 'teacher' : 'student')
  const [course, setCourse] = useState(filters.c[0] ?? String(data.facets.courses[0]))
  const [subgroup, setSubgroup] = useState(filters.sg[0] || '')
  const [query, search] = useState('')
  const groups = new Set(data.slots.filter(s => String(s.course) === course).flatMap(s => s.groups.map(g => g.group)))
  const teachers = data.facets.teachers.filter(t => textKey(t).includes(textKey(query)))
  return <Sheet title={firstRun ? 'Выберите профиль' : 'Сменить профиль'} close={close}>
    {(!firstRun || profiles.length > 0) && <Row icon={Bookmark} value={profiles.length ? String(profiles.length) : 'Нет'} click={saved}>
      Сохранённые профили
    </Row>}
    {!!profiles.length && <div className="pills favorites">
      {profiles.map((p, i) => <button className="pill" key={i} aria-pressed={profileKey(filters) === profileKey(p.filters)}
        onClick={() => choose(p.filters)}>{p.name}</button>)}
    </div>}
    <Segments label="Профиль" options={[[ 'student', 'Студент' ], [ 'teacher', 'Преподаватель' ]]}
      value={role} onChange={setRole} focus={firstRun} />
    {role === 'student' ? <>
      <h3>Курс</h3>
      <Segments label="Курс" options={data.facets.courses.map(c => [String(c), String(c)])} value={course} onChange={setCourse} />
      <h3>Подгруппа</h3>
      <Segments label="Подгруппа" options={subgroups} value={subgroup} onChange={setSubgroup} />
      <h3>Группа</h3>
      <div className="number-grid">{data.facets.groups.filter(g => groups.has(g)).map(g => <button key={g}
        aria-pressed={filters.c.includes(course) && filters.g.includes(g) && (filters.sg[0] ?? '') === subgroup}
        onClick={() => choose(groupProfile(course, g, subgroup))}>{g}{subgroup}</button>)}</div>
    </> : <>
      <h3>Преподаватель</h3>
      <SearchField label="Фамилия или инициалы" value={query} change={search} />
      <div className="choice-list teacher-list">{teachers.map(t => {
        const selected = filters.t.includes(t)
        return <Row key={t} click={() => choose(teacherProfile(t))}
          trailing={selected ? <Check size={18} /> : <ChevronRight size={17} />}>{t}</Row>
      })}</div>
      {!teachers.length && <p className="note">Преподаватель не найден</p>}
    </>}
    <Row click={() => choose(blank())}>Весь факультет</Row>
  </Sheet>
}

export function SavedProfiles({ filters, profiles, choose, update, home, close }: ProfileProps & {
  update: (items: Profile[], home: string) => void; home: string
}) {
  const [name, setName] = useState(profileLabel(filters).slice(0, 60))
  const [removed, setRemoved] = useState<{ profile: Profile; home: string }>()
  const current = profileKey(filters)
  const exists = profiles.some(p => profileKey(p.filters) === current)
  return <Sheet title="Сохранённые профили" close={close}>
    {exists ? <p className="note">Текущий профиль уже сохранён.</p> : <>
      <label className="field">Название профиля<input className="well" value={name} maxLength={60} autoComplete="off"
        name="profile" placeholder="Мои пары…" onChange={e => setName(e.target.value)} /></label>
      <button className="primary" disabled={!name.trim()} onClick={() => {
        update(pin(profiles, filters, name.trim()), home); setRemoved(undefined)
      }}><BookmarkPlus size={20} />Сохранить профиль</button>
    </>}
    {!!profiles.length && <p className="note">Нажмите на профиль, чтобы открыть расписание. Домиком отметьте профиль для запуска.</p>}
    {profiles.map((p, i) => {
      const key = profileKey(p.filters)
      return <div className="saved-row" key={`${key}:${i}`}>
        <button className="saved-name" onClick={() => choose(p.filters)}>
          {key === current && <Check size={18} />}
          <span>{p.name}{p.name !== profileLabel(p.filters) && <small>{profileLabel(p.filters)}</small>}</span>
        </button>
        <button className="icon" aria-label={`При запуске: ${p.name}`} aria-pressed={home === key}
          onClick={() => update(profiles, home === key ? '' : key)}><House size={19} /></button>
        <button className="icon" aria-label={`Удалить ${p.name}`} onClick={() => {
          setRemoved({ profile: p, home }); update(profiles.filter(item => item !== p), key === home ? '' : home)
        }}><Trash2 size={19} /></button>
      </div>
    })}
    {removed && <button className="primary" onClick={() => {
      update(pin(profiles, removed.profile.filters, removed.profile.name), home || removed.home); setRemoved(undefined)
    }}>Вернуть «{removed.profile.name}»</button>}
  </Sheet>
}
