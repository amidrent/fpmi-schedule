import { useState } from 'react'
import { ExternalLink } from 'lucide-react'
import session from './data/session.json'
import { dayLabel, timeLabel } from './lib/time'
import { Segments, Sheet } from './ui'

const { periods, peNote } = session
const levels = periods.map(({ source, label }) => [source, label] as const)
const schedules = [['RU-1', '1 курс RU'], ['RU-2', '2 курс RU'], ['EN-2', '2 курс EN']] as const
const sources: Readonly<Record<string, string>> = session.sources
const fullDate = (date: string) => `${dayLabel(date)} ${date.slice(0, 4)}`

function SessionWindow({ period }: { period: typeof periods[number] }) {
  const { from, to, courses, profiles } = period
  const start = from.slice(0, 7) === to.slice(0, 7) ? Number(from.slice(-2)) : fullDate(from)
  const audience = courses.length === 1 ? `${courses[0]} курс` : `${courses[0]}–${courses.at(-1)} курсы`
  return <section className="session-window" aria-live="polite">
    <small>Зимняя сессия, <span>{audience}</span>{profiles && `, ${profiles.join(' и ')}`}</small>
    <h3><span><time dateTime={from}>{start}</time> —</span> <time dateTime={to}>{fullDate(to)}</time></h3>
    <p>Полное расписание экзаменов ещё не опубликовано.</p>
    <small>{period.springNote}</small>
  </section>
}

export function SessionSheet({ close }: { close: () => void }) {
  const [calendar, setCalendar] = useState(periods[0].source)
  const period = periods.find(p => p.source === calendar)!
  const credits = session.events.filter(e => e.level === period.level && e.language === period.language)
  return <Sheet title="Сессия" close={close} scrollKey={calendar} tall toolbar={
    <div className="session-levels">
      <Segments label="Уровень обучения" options={levels} value={calendar} onChange={setCalendar} focus />
    </div>
  }>
    <SessionWindow period={period} />
    {period.level === 'master' && <section>
      <h3>Расписание занятий, осень 2026</h3>
      <div className="session-schedules">
        {schedules.map(([key, label]) => <a key={key} className="pill" href={sources[key]} target="_blank" rel="noreferrer">
          {label}<ExternalLink size={15} />
        </a>)}
      </div>
    </section>}
    {period.level === 'bachelor' && <section>
      <h3>Зачёт по физкультуре</h3>
      <p>{peNote.course} курс, потоки {peNote.streams.join(' и ')}<br />
        <time dateTime={`${peNote.date}T${peNote.start}`}>{fullDate(peNote.date)} в {peNote.start}</time> по Минску<br />
        {peNote.roomRaw}</p>
      <small className="note">Время окончания и преподаватель не указаны.</small>
    </section>}
    {credits.length > 0 && <section>
      <h3>Зачёты 1 курса</h3>
      <small>Декабрь 2026, время Минска</small>
      <ol className="session-credits">
        {credits.map(event => <li key={event.cell}>
          <div className="session-when">
            <time dateTime={event.date}>{dayLabel(event.date)}</time>
            <span className="times">{timeLabel(event)}</span>
          </div>
          <strong>{event.subject}</strong>
          <small>{event.profile}, {event.roomRaw ?? 'место не указано'}</small>
        </li>)}
      </ol>
    </section>}
    <h3>Официальные ссылки</h3>
    <a className="row" href={sources[calendar]} target="_blank" rel="noreferrer">График учебного процесса (PDF) <ExternalLink size={18} /></a>
    <a className="row" href={sources.timetable} target="_blank" rel="noreferrer">Страница расписания ФПМИ <ExternalLink size={18} /></a>
    <small className="note">Проверено {fullDate(session.checkedAt)}</small>
  </Sheet>
}
