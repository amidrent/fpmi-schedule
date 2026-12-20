// Test specific subjects before broader ones (e.g. algebraic cryptography, optimisation in ML).
const subjects = [
  ['probability', [
    /^(твимс|тв|мс)( |$)/, /вероятност|статистик|случайн[а-я]+ процесс|эконометрик|актуарн/,
  ]],
  ['ml', [
    /^(ии|ммс|момо|оиад|аобд|пмоинс|чммф)( |$)/,
    /машинн[а-я]+ обуч|нейро|анализ[а-я]* данных|больших данных|компьютерн[а-я]+ зрени/,
    /матмод|математическ[а-я]+ моделир|искус+твенн[а-я]+ интеллект|физик/,
  ]],
  ['code', [
    /^(оимп|аисд|асд|ос|кс|иб|бис|км|сгк|кг|пкг|оти|пп|тп|пчми|web)( |$)/,
    /програм+ир|алгоритм|информатик|криптограф|безопасност[ьи] информац|информационн[а-я]+ безопасност/,
    /операционн[а-я]+ систем|компилятор|эвм|сети|баз[а-я]* данных|субд|интерфейс|компьютерн[а-я]+ график/,
  ]],
  ['analysis', [
    /^(ма|ду|фа|фаииу|мв|чм|чифр|тфкп)( |$)/,
    /матанализ|(?:математическ|функциональн|численн)[а-я]+ анализ|уравнен|ряды|комплексн[а-я]+ переменн/,
    /численн[а-я]+ метод|методы вычислений/,
  ]],
  ['algebra', [
    /^(аг|аитч|ова|па|вма|дмимл|тг|мо|исо)( |$)/,
    /алгебр|геометри|дискретн|логик|граф[ыо]|оптимизац|исследование операций|теория чисел/,
  ]],
  ['language', [/^(англ|бел яз|рус яз|русск|белорусск|иностранн|немецк|французск)|иностранн[а-я]+ язык/]],
  ['humanities', [
    /^(ибг|спэ|бжч|оуис)( |$)/, /эконом|право|истори|философ|политолог|психолог|социолог|управлен/,
  ]],
] as const

export function subjectOrnament(name?: string | null) {
  // Strip punctuation, dates and times; keep word boundaries for short aliases like МА and ОС.
  const key = (name ?? '').toLowerCase().replace(/[^\p{L}]+/gu, ' ').trim()
  // Generic profile slots (ДП-1, ДП-2) and class hours don't identify a discipline.
  return subjects.find(([, patterns]) => patterns.some(pattern => pattern.test(key)))?.[0] ?? 'default'
}

// Assemble repeated strokes once, not on every clock or profile update.
const repeat = (length: number, draw: (i: number) => string) => Array.from({ length }, (_, i) => draw(i)).join(' ')
const nodes = (points: [number, number][]) => points.map(([x, y]) => <circle key={`${x},${y}`} cx={x} cy={y} r="3" />)

// First-floor bays from campusData, stopping at the arch. Keep the full map lazy-loaded.
function wingSide(spans: number[], court = false) {
  const bay = 779 / 22
  let x = 0, walls = '', doors = ''
  for (const span of spans) {
    const end = x + span * bay
    const door = court ? end - 22 : x + 10.5
    walls += `M${x} 0V66H${door}v-11.5M${door + 11.5} 66H${end}`
    doors += `M${door} 54.5a11.5 11.5 0 0 1 11.5 11.5`
    x = end
  }
  return <g transform={court ? 'translate(0 159) scale(1 -1)' : undefined}>
    <path strokeWidth="3.2" d={`M0 0H${x}V66`} />
    <path d={walls} />
    <path strokeWidth="1.55" d={doors} />
    <path strokeWidth="1.6" d={repeat(20, i => `M${i * bay + 9.5} 5.2h16.4m-16.4 -2.6h16.4`)} />
    <path strokeWidth="1.8" d={`M0 -19H${x} ${repeat(21, i => `M${bay * i} -27v17m-4 -5l8 -8`)}`} />
  </g>
}

const artwork = {
  analysis: <g>
    <path d="M90 65H318M157 -5V126" strokeWidth="1" />
    <path d={repeat(17, i => `M${105 + 13 * i} 62v6`)} />
    <path d={repeat(9, i => `M154 ${13 * i}h6`)} />
    <path d="M92 81C118 81 124 22 157 22S201 108 235 108S278 22 317 22" strokeWidth="1.6" />
    <path d="M92 89C118 89 124 43 157 43S201 87 235 87S278 43 317 43M235 65V108" strokeDasharray="3 4" />
    {nodes([[157, 22], [235, 108]])}
  </g>,
  algebra: <g>
    <path d="M96 8L312 133M96 64L244 150M96 120L312 -5M96 176L312 51M138 -5V130M234 -5V150M282 -5V150" strokeWidth="1" strokeDasharray="2 5" />
    <path d="M186 12L234 40V96L186 124L138 96V40ZM138 40L186 68L234 40M186 68V124M138 96L186 12L234 96Z" />
    <path d="M234 96L282 68L314 87M282 68V12L234 40" />
    {nodes([[138, 40], [138, 96], [186, 12], [186, 68], [234, 96], [282, 68]])}
  </g>,
  probability: <g>
    <path d="M91 106H320M180 -6V120" strokeWidth="1" />
    <path d={[2, 5, 11, 22, 38, 56, 70, 76, 70, 56, 38, 22, 11, 5, 2].map((h, i) => `M${110 + 10 * i} 106v-${h}`).join(' ')} />
    <path d="M86 103C154 103 144 20 180 20S206 103 274 103" strokeWidth="1.6" />
    <path d="M100 103C157 103 175 60 216 60S275 103 332 103" strokeDasharray="3 4" />
    <circle cx="180" cy="20" r="3" />
  </g>,
  code: <g>
    <path d="M160 39L139 59L160 79M197 39L218 59L197 79M188 29L169 89" strokeWidth="1.7" />
    <path d="M94 77H121L148 104H216L243 77H306M94 89H118L145 116H225L251 90H274L306 122M117 -5V31L144 4H211L242 35H311M216 104L247 135H292" />
    {nodes([[117, 31], [148, 104], [216, 104], [243, 77], [274, 90], [292, 135]])}
  </g>,
  ml: <g>
    <path d="M96 9L126 38L174 7L232 61L174 48L126 38L174 87L232 61L280 103L174 87L126 104L174 48L232 113L280 103L315 68M174 7L126 104L96 72M174 48L224 -8M174 87L232 113L174 139L126 104M232 61L311 26M280 103L315 133" />
    <g fill="currentColor">{nodes([[126, 38], [126, 104], [174, 7], [174, 48], [174, 87], [232, 61], [232, 113], [280, 103]])}</g>
  </g>,
  language: <g>
    <path d="M92 44H316M92 94H316" strokeWidth="1" />
    <path d="M92 69H316" strokeDasharray="2 5" />
    <path d="M92 78C121 109 171 38 169 18C166 -8 116 96 165 94C203 92 224 55 201 58C180 61 167 94 197 94C225 94 239 65 252 77S218 126 198 115C176 103 272 99 314 39" strokeWidth="1.7" />
  </g>,
  humanities: <g>
    <path d="M94 3H314M94 10H314M124 73A63 63 0 0 1 250 73M136 73A51 51 0 0 1 238 73M141 73A46 46 0 0 1 233 73M258 73A63 63 0 0 1 321 10M270 73A51 51 0 0 1 321 22" />
    <path d="M180 10L182 27H192L194 10M132 42L143 48M155 19L161 29M219 19L213 29M242 42L231 48" />
    <path d={repeat(2, i => `M${113 + i * 116} 73h32v6h-32ZM${117 + i * 116} 79v5h24v-5m-22 5v58m5 -58v58m5 -58v58m5 -58v58m5 -58v58`)} />
  </g>,
  default: <g transform="translate(290 3)">
    {[61, 76, 109, 138, 143, 169].map(r => <circle key={r} r={r} />)}
    <g strokeWidth="1">{Array.from({ length: 35 }, (_, i) =>
      <path key={i} transform={`rotate(${-i * 3})`} d={`M-138 0h${i % 5 ? 5 : 13}`} />)}</g>
    <path d="M0 0l-162 96M0 0l-52 187" /><circle cx="-94" cy="55.7" r="3.6" />
    <path strokeDasharray="2 5" d="M-200 34L0 0v210" />
    <circle cx="-36.98" cy="132.95" r="3" fill="currentColor" stroke="none" />
  </g>,
  topography: <path d={repeat(13, i => `M62 ${71 + i * 11.5} C149 ${147 + i * 8} 164 ${-10 + i * 14} 205 ${60 + i * 10} S284 ${142 + i * 12} 340 ${19 + i * 23}`)} />,
  blueprint: <g transform="translate(214 108) rotate(-27) scale(.57) translate(-402 -79.5)" strokeWidth="2.55">
    {wingSide([3, 2, 3, 2, 3, 3, 4])}
    {wingSide([3, 3, 2, 2, 3, 3, 2, 2], true)}
  </g>,
}

export function CardOrnament({ variant }: { variant: keyof typeof artwork }) {
  return <svg className="card-ornament" data-ornament={variant} viewBox="0 0 304 263" preserveAspectRatio="xMaxYMin slice"
    aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
    {artwork[variant]}
  </svg>
}
