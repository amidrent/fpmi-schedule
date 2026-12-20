import { useMemo, useState } from 'react'
import { BookmarkPlus, Check, ChevronDown } from 'lucide-react'
import { formatRoom, lessonCount } from './lib/agenda'
import { blank, matches, roomOptions, textKey, toggle, type Facet, type Filters } from './lib/filters'
import { kinds, type Schedule } from './lib/model'
import { baseProfile, subjectChoices, subjectsFor, weeks } from './lib/profiles'
import { Choice, SearchField, Segments, Sheet } from './ui'

function FacetList({ title, options, values, select, format = v => v }: {
  title: string; options: string[]; values: string[]; select: (v: string) => void; format?: (v: string) => string
}) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const key = textKey(query)
  const results = options.filter(v => textKey(v).includes(key) || textKey(format(v)).includes(key))
  return <section className="facet">
    <button className="row" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span>{title}{values.length > 0 && <small>{values.map(format).join(', ')}</small>}</span><ChevronDown size={18} />
    </button>
    {open && <>
      {options.length > 12 && <SearchField label={`Поиск: ${title.toLowerCase()}`} value={query} change={setQuery} />}
      <div className="choice-list">{results.map(v => <Choice key={v} selected={values.includes(v)} select={() => select(v)}>{format(v)}</Choice>)}
        {!results.length && <p className="note">Ничего не найдено</p>}
      </div>
    </>}
  </section>
}

export function FilterSheet({ data, filters, apply, store, close }: {
  data: Schedule; filters: Filters; apply: (f: Filters) => void; store: (f: Filters) => void; close: () => void
}) {
  const [draft, setDraft] = useState(filters)
  const [query, setQuery] = useState('')
  const facets = data.facets
  const rooms = useMemo(() => [...new Set(data.slots.flatMap(roomOptions))].sort(), [data])
  const count = data.slots.filter(s => matches(s, draft)).length
  const subjects = subjectsFor(data, draft)
  const visible = draft.a.length ? draft.a : subjects
  const choices = subjectChoices(subjects).filter(([label, names]) => textKey([label, ...names].join(' ')).includes(textKey(query)))
  function toggleSubject(names: string[], checked: boolean) {
    const next = checked ? visible.filter(v => !names.includes(v)) : [...visible, ...names]
    setDraft({ ...draft, a: subjects.every(s => next.includes(s)) ? [] : next })
  }
  function grid(title: string, key: Facet, opts: string[]) {
    return <fieldset><legend>{title}</legend>
      <div className={key === 'k' ? 'pills' : 'number-grid'}>{opts.map(v => <button className="pill" key={v} aria-pressed={draft[key].includes(v)}
        onClick={() => setDraft(toggle(draft, key, v))}>{key === 'k' ? kinds[v as keyof typeof kinds] : v}</button>)}</div>
    </fieldset>
  }
  function list(title: string, key: Facet, opts: string[], format?: (v: string) => string) {
    return <FacetList title={title} options={opts} values={draft[key]} select={v => setDraft(toggle(draft, key, v))} format={format} />
  }
  return <Sheet title="Фильтры" close={close} footer={<div className="filter-actions">
    <button onClick={() => setDraft(baseProfile(filters))}>Сбросить</button>
    <button className="icon" aria-label="Сохранить как профиль" onClick={() => store(draft)}><BookmarkPlus size={21} /></button>
    <button className="primary" onClick={() => apply(draft)}>Показать ({count})</button>
  </div>}>
    {draft.q && <SearchField label="Поиск" value={draft.q} change={q => setDraft({ ...draft, q })} />}
    {grid('Тип занятия', 'k', facets.kinds)}
    <div className="subject-head"><h3>Предметы</h3><button onClick={() => setDraft({ ...draft, a: [] })}>Показать все</button></div>
    <p className="note">Оставьте отмеченными предметы, которые хотите видеть.</p>
    {subjects.length > 12 && <SearchField label="Найти предмет" value={query} change={setQuery} />}
    <div className="choice-list subject-list">
      {choices.map(([label, names]) => {
        const checked = names.some(v => visible.includes(v))
        const last = visible.every(v => names.includes(v))
        return <button className="row choice" key={label} aria-pressed={checked} disabled={last} onClick={() => toggleSubject(names, checked)}>
          <span>{label}</span>{checked ? <Check size={18} /> : <span className="check-box" />}
        </button>
      })}
      {!choices.length && <p className="note">{subjects.length ? 'Ничего не найдено' : 'Для этого профиля нет предметов.'}</p>}
    </div>
    <details><summary>Другие фильтры<ChevronDown size={18} /></summary>
      {grid('Курс', 'c', facets.courses.map(String))}
      {list('Поток / специальность', 's', facets.streams)}
      {grid('Группа', 'g', facets.groups)}
      {grid('Подгруппа', 'sg', facets.subgroups)}
      <h3>Неделя</h3>
      <Segments label="Неделя" options={weeks} value={draft.p} onChange={p => setDraft({ ...draft, p })} />
      {list('Кафедра', 'd', facets.departments)}
      {list('Преподаватель', 't', facets.teachers)}
      {list('Корпус', 'b', facets.buildings)}
      {list('Аудитория', 'r', rooms, formatRoom)}
      <button className="pill" onClick={() => setDraft(blank())}>Сбросить все фильтры</button>
    </details>
    <p className="note">{lessonCount(count)} в расписании семестра. Подгруппа включает общие занятия группы.</p>
  </Sheet>
}
