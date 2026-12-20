import { useMemo, useState } from 'react'
import { BookmarkPlus, Check, ChevronDown, House, Trash2 } from 'lucide-react'
import { blank, filterTitle, matches, roomOptions, textKey, toggle, type Facet, type Filters, type Profile } from './lib/filters'
import { kinds, type Schedule } from './lib/model'
import { Choice, lessonCount, Row, SearchField, Segments, Sheet, weekShort } from './ui'

function FacetList({ title, options, values, select }: {
  title: string; options: string[]; values: string[]; select: (v: string) => void
}) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const results = options.filter(v => textKey(v).includes(textKey(query)))
  return <section className="facet">
    <button className="row" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span>{title}{values.length > 0 && <small>{values.join(', ')}</small>}</span><ChevronDown size={18} />
    </button>
    {open && <div className="facet-options">
      {options.length > 12 && <SearchField label={`Поиск: ${title.toLowerCase()}`} value={query} change={setQuery} />}
      <div className="choice-list">{results.map(v => <Choice key={v} selected={values.includes(v)} select={() => select(v)}>{v}</Choice>)}
        {!results.length && <p className="muted py-3">Ничего не найдено</p>}
      </div>
    </div>}
  </section>
}

export function FilterSheet({ data, filters, apply, store, close }: {
  data: Schedule; filters: Filters; apply: (f: Filters) => void; store: (f: Filters) => void; close: () => void
}) {
  const [draft, setDraft] = useState(filters)
  const facets = data.facets
  const rooms = useMemo(() => [...new Set(data.slots.flatMap(roomOptions))].sort(), [data])
  const count = data.slots.filter(s => matches(s, draft)).length
  function grid(title: string, key: Facet, opts: string[], cols: number) {
    return <fieldset className="filter-grid" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0,1fr))` }}>
      <legend>{title}</legend>
      {opts.map(v => <button key={v} aria-pressed={draft[key].includes(v)}
        onClick={() => setDraft(toggle(draft, key, v))}>{key === 'k' ? kinds[v as keyof typeof kinds] : v}</button>)}
    </fieldset>
  }
  function list(title: string, key: Facet, opts: string[]) {
    return <FacetList title={title} options={opts} values={draft[key]} select={v => setDraft(toggle(draft, key, v))} />
  }
  return <Sheet title="Фильтры" close={close} footer={<div className="flex items-center gap-2">
    <button className="link px-2" onClick={() => setDraft(blank())}>Сбросить</button>
    <button className="icon" aria-label="Сохранить как профиль" onClick={() => store(draft)}><BookmarkPlus size={21} /></button>
    <button className="primary grow" onClick={() => apply(draft)}>Показать · {count}</button>
  </div>}>
    {draft.q && <SearchField label="Поиск" value={draft.q} change={q => setDraft({ ...draft, q })} />}
    {grid('Курс', 'c', facets.courses.map(String), 4)}
    {list('Поток / специальность', 's', facets.streams)}
    {grid('Группа', 'g', facets.groups, 5)}
    {grid('Подгруппа', 'sg', facets.subgroups, 2)}
    <div className="flex items-center justify-between gap-2 pb-3"><strong>Неделя</strong>
      <Segments small label="Неделя" options={weekShort} value={draft.p} onChange={p => setDraft({ ...draft, p })} />
    </div>
    {list('Кафедра', 'd', facets.departments)}
    {list('Преподаватель', 't', facets.teachers)}
    {list('Предмет', 'a', facets.disciplines)}
    {grid('Тип занятия', 'k', facets.kinds, 2)}
    {list('Корпус', 'b', facets.buildings)}
    {list('Аудитория', 'r', rooms)}
    <p className="note">{lessonCount(count)} в расписании семестра. В выборку подгруппы входят общие занятия группы.</p>
  </Sheet>
}

export function ProfilesSheet({ profiles, filters, home, update, close, choose }: {
  profiles: Profile[]; filters: Filters; home: string; update: (items: Profile[], homeName: string) => void
  close: () => void; choose: (f: Filters) => void
}) {
  const [name, setName] = useState(filterTitle(filters).slice(0, 40))
  const [asHome, setAsHome] = useState(true)
  const [deleting, setDeleting] = useState('')
  const existing = profiles.some(p => p.name === name.trim())
  return <Sheet title="Мои профили" close={close}>
    <label className="field">Название профиля<input className="well" value={name} maxLength={40}
      placeholder="Мои пары" onChange={e => setName(e.target.value)} /></label>
    <p className="note">Сохранится текущий выбор: {filterTitle(filters)}</p>
    <Choice selected={asHome} select={() => setAsHome(!asHome)}>Открывать по умолчанию</Choice>
    <button className="primary w-full mt-3" disabled={!name.trim()} onClick={() => {
      const saved = { name: name.trim(), filters }
      update([saved, ...profiles.filter(p => p.name !== saved.name)], asHome ? saved.name : home)
      choose(filters)
    }}>{existing ? 'Заменить профиль' : 'Сохранить профиль'}</button>
    <h3 className="mt-6">При запуске</h3>
    <Row click={() => update(profiles, '')} trailing={!home && <Check size={19} />}>Весь факультет</Row>
    {profiles.map(p => <div key={p.name} className="flex items-center">
      <button className="row grow" onClick={() => update(profiles, p.name)}>
        <span>{p.name}</span>{home === p.name && <House size={19} aria-label="Домашний" />}
      </button>
      <button className="icon" aria-label={`Удалить ${p.name}`} onClick={() => {
        if (deleting !== p.name) { setDeleting(p.name); return }
        update(profiles.filter(v => v.name !== p.name), home === p.name ? '' : home)
        setDeleting('')
      }}>{deleting === p.name ? 'Удалить?' : <Trash2 size={18} />}</button>
    </div>)}
  </Sheet>
}
