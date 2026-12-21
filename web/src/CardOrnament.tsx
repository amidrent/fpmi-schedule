import type { CSSProperties } from 'react'

// Specific combinations precede broader matches (e.g. optimisation in ML, algebraic cryptography).
const subjects = [
  ['advisory', /^(инф|информационный|кур|кураторский) час( |$)/],
  ['language', /^(англ|бел яз|рус яз|русск|белорусск|иностранн|немецк|французск)|иностранн[а-я]+ язык/],
  ['probability', /^(твимс|тв|мс)( |$)|вероятност|статистик|случайн[а-я]+ процесс|эконометрик|актуарн/],
  ['ml', /^(ии|момо|оиад|аобд|пмоинс)( |$)|машинн[а-я]+ обуч|нейро|анализ[а-я]* данных|больших данных|компьютерн[а-я]+ зрени|искус+твенн[а-я]+ интеллект/],
  ['modeling', /^(матмод|чммф|ммс)( |$)|математическ[а-я]+ моделир|математической физики|^физика/],
  ['security', /^(бис|км|иб)( |$)|криптограф|безопасност[ьи] информац|информационн[а-я]+ безопасност/],
  ['databases', /^(мдисубд|оти)( |$)|баз[а-я]* данных|субд|основы теоретической информатики/],
  ['graphics', /^(пкг|кг|сгк|web|пчми)( |$)|компьютерн[а-я]+ график|интерфейс/],
  ['systems', /^(ос|кс)( |$)|компьютерн[а-я]+ сет|операционн[а-я]+ систем/],
  ['code', /^(оимп|аисд|асд|пп|тп)( |$)|промышленное|програм+ир|алгоритм|информатик|компилятор|эвм/],
  ['optimization', /^(мо|исо)( |$)|оптимизац|исследование операций/],
  ['graphs', /^(дмимл|тг)( |$)|дискретн|логик|граф[ыо]/],
  ['diffeq', /^(ду|чм|чифр|мв)( |$)|дифференциальн[а-я]+ уравнен|численн[а-я]+ метод|методы вычислений/],
  ['analysis', /^(ма|фа|фаииу|тфкп)( |$)|матанализ|(?:математическ|функциональн|численн)[а-я]+ анализ|уравнен|ряды|комплексн[а-я]+ переменн/],
  ['algebra', /^(аг|аитч|ова|па|вма)( |$)|алгебр|геометри|теория чисел/],
  ['humanities', /^(ибг|спэ|бжч|оуис)( |$)|эконом|право|истори|философ|политолог|психолог|социолог|управлен/],
] as const

const departments = [
  ['бми', 'dept_bmi'], ['вчм', 'dept_vchm'], ['дма', 'dept_dma'], ['ису', 'dept_isu'],
  ['ктс', 'dept_kts'], ['ммад', 'dept_mmad'], ['моу', 'dept_mou'], ['мсс', 'dept_mss'],
  ['твимс', 'dept_tvims'], ['тп', 'dept_tp'], ['фмиис', 'dept_fmiis'],
] as const

export function subjectOrnament(name?: string | null, department?: string | null) {
  const title = name?.trim().toLowerCase() ?? ''
  if (/^дп\s*[-–—]?\s*[12](?![\p{L}\d])/u.test(title)) {
    const code = department?.trim().toLowerCase()
    return departments.find(([key]) => key === code)?.[1] ?? 'default'
  }
  // Discard punctuation and dates without merging adjacent abbreviations.
  const key = title.replace(/[^\p{L}]+/gu, ' ').trim()
  return subjects.find(([, pattern]) => pattern.test(key))?.[0] ?? 'default'
}

// Build the static geometry once. The third stroke finishes exactly at the drift handoff.
const beats = [[1.4, 0], [1.15, .3], [1.25, .75], [.95, .12], [1.35, .5], [1.1, .65], [1.3, .4]]
const timing = (duration: number, delay: number) => ({ '--d': `${duration}s`, '--dl': `${delay}s` } as CSSProperties)
function traceProps(i: number) {
  const [duration, delay] = beats[i % beats.length]
  return { className: 'orn-line', pathLength: 1, style: timing(duration, delay) }
}
const series = (length: number, draw: (i: number) => string) => Array.from({ length }, (_, i) => draw(i))
const repeat = (length: number, draw: (i: number) => string) => series(length, draw).join(' ')
function traces(...lines: (string | [path: string, width: number])[]) {
  return lines.map((line, i) => {
    const [d, width] = typeof line === 'string' ? [line] : line
    return <path key={i} {...traceProps(i)} d={d} strokeWidth={width} />
  })
}
function nodes(points: [number, number][], radius = 2.8) {
  return points.map(([x, y], i) => <circle key={`${x},${y}`} className="orn-node" fill="currentColor" stroke="none"
    cx={x} cy={y} r={radius} style={timing(.35, (450 + Math.round(1200 * i / Math.max(1, points.length - 1))) / 1000)} />)
}

// Interpolate one sampled surface along rows and columns; S reflects the previous tangent.
function wave(index: number, across: boolean) {
  return repeat(across ? 13 : 9, step => {
    const i = across ? step : index, j = across ? index : step
    const phase = .68 * i + .33 * j
    const x = 108 + i * 13 + j * 5, y = 30 + j * 9 + 19 * Math.sin(phase)
    if (!step) return `M${x} ${Math.round(y)}`
    const dx = across ? 13 : 5, dy = (across ? 0 : 9) + 19 * Math.cos(phase) * (across ? .68 : .33)
    return `S${Math.round(x - dx / 3)} ${Math.round(y - dy / 3)} ${x} ${Math.round(y)}`
  })
}

// First-floor bays up to the arch, at 20 units per bay. Keep the full map lazy-loaded.
function wingSide(spans: number[], court = false) {
  let x = 0, walls = '', doors = ''
  for (const span of spans) {
    const end = x + span * 20
    const door = court ? end - 12.5 : x + 6
    walls += `M${x} 0V37H${door}v-6.5M${door + 6.5} 37H${end}`
    doors += `M${door} 30.5a6.5 6.5 0 0 1 6.5 6.5`
    x = end
  }
  return <g transform={court ? 'translate(0 90) scale(1 -1)' : undefined}>
    {traces([`M0 0H${x}V37`, 1.8], walls, [doors, 1],
      [repeat(20, i => `M${i * 20 + 5} 3h10`), 1],
      [`M0 -11H${x} ${repeat(21, i => `M${i * 20} -15v9m-2 -3l4 -4`)}`, 1])}
  </g>
}

const artwork = {
  optimization: <>
    <g transform="rotate(-19 209 65)">
      {[91, 68, 46, 24].map((r, i) => <ellipse key={r} {...traceProps(i)} cx="209" cy="65" rx={r} ry={r / 2} />)}
    </g>
    {traces(['M109 26L133 108L167 48L175 89L198 57L209 65', 1.8])}
    {nodes([[109, 26], [133, 108], [167, 48], [175, 89], [198, 57], [209, 65]])}
  </>,
  graphs: <>
    {traces('M116 72L145 18L195 33L204 83L161 113Z', 'M145 18L163 64L195 33M116 72L163 64L161 113M163 64L204 83',
      'M195 33L253 20L291 61L253 102L218 61L253 20M218 61L204 83')}
    {nodes([[116, 72], [145, 18], [163, 64], [195, 33], [161, 113], [204, 83], [218, 61], [253, 20], [253, 102], [291, 61]], 3.5)}
  </>,
  diffeq: <>
    {traces(...series(5, i => `M104 ${52 + 25 * i}C174 ${52 + 25 * i} 200 ${25 * i - 12} 276 ${25 * i - 12}H310`),
      [repeat(7, i => repeat(7, j => `M${119 + i * 27} ${[14, 6, -8, -25, -40, -48, -50][i] + 25 * j}l10 ${[-2, -5, -6, -6, -4, -1, 0][i]}`)), 1],
      'M181 20h9l-3 9M181 70h9l-3 9')}
  </>,
  analysis: <>
    {traces(['M103 65H298l-6 -4M298 65l-6 4M148 120V9l-4 6M148 9l4 6', 1],
      ['M107 103C142 103 147 22 182 22S215 106 250 106S285 22 320 22', 1.75],
      'M110 69C142 17 164 31 182 65S225 110 250 65S292 27 315 65',
      [repeat(11, i => `M${114 + i * 17} 62v6`) + repeat(7, i => `M145 ${23 + i * 14}h6`), 1])}
    {nodes([[182, 22], [250, 106], [182, 65], [250, 65]])}
  </>,
  algebra: <>
    {traces(['M178 10L224 36V88L178 114L132 88V36Z', 1.6], 'M132 36L178 62L224 36M178 62V114',
      'M132 88L178 10L224 88Z', ['M224 88L293 49M247 75L293 101M270 62L306 82M224 114L293 75M247 127L316 88', 1],
      'M224 36L268 11l-8 -1M268 11l-3 8M132 88L109 101')}
    {nodes([[132, 36], [132, 88], [178, 10], [178, 62], [224, 88], [247, 75], [270, 62]])}
  </>,
  probability: <>
    {traces('M107 107H302', ['M106 100C157 100 161 16 200 16S243 100 294 100', 1.8],
      [2, 5, 10, 19, 31, 46, 61, 74, 79, 74, 61, 46, 31, 19, 10, 5, 2].map((h, i) => `M${120 + i * 10} 107v-${h}`).join(' '),
      [repeat(9, i => `M${120 + i * 20} 107v5`), 1])}
    {nodes([[200, 16]])}
  </>,
  ml: <>
    {traces('M122 30L174 12L226 30L278 47L226 65L174 47Z',
      'M122 65L174 47L226 30M122 65L174 82L226 65L278 83L226 100L174 82',
      'M122 100L174 82M122 100L174 118L226 100M278 47L309 65L278 83',
      'M107 30H122M107 65H122M107 100H122')}
    {nodes([[122, 30], [122, 65], [122, 100], [174, 12], [174, 47], [174, 82], [174, 118], [226, 30], [226, 65], [226, 100], [278, 47], [278, 83]], 4.2)}
  </>,
  modeling: <>
    {traces(...series(9, j => wave(j, true)), ...series(13, i => wave(i, false)))}
  </>,
  code: <>
    {traces(['M157 39L136 59L157 79M200 39L221 59L200 79', 1.8], ['M188 29L169 89', 1.8],
      'M100 74H119L147 102H216L243 75H305', 'M103 87H116L143 114H222L249 87H274L302 115',
      'M108 45H122L153 14H207L244 51H293')}
    {nodes([[108, 45], [153, 14], [207, 14], [147, 102], [216, 102], [243, 75], [274, 87], [293, 51]])}
  </>,
  systems: <>
    {traces('M125 62L161 17H228L266 62L228 107H161Z', 'M125 62H266M161 17L228 107M161 107L228 17',
      'M104 42L125 62L104 82M266 62H286L304 44M286 62L304 80', 'M144 56v12h12V56ZM235 56v12h12V56Z')}
    <circle {...traceProps(4)} cx="194.5" cy="62" r="13" />
    {nodes([[125, 62], [161, 17], [161, 107], [194.5, 62], [228, 17], [228, 107], [266, 62], [286, 62]], 3.8)}
  </>,
  security: <>
    {traces(['M188 10L239 32V77L188 119L137 77V32Z', 1.7], 'M188 21L229 39V73L188 106L147 73V39Z',
      'M188 34L216 46V67L188 90L160 67V46Z', 'M184 62a8 8 0 1 1 8 0l2 12h-12Z',
      'M239 54H261L274 32H300L313 54L300 76H274L261 54M274 76L261 98L274 120H300M261 98H235M137 54H111L98 76')}
    {nodes([[111, 54], [239, 54], [261, 54], [274, 76], [261, 98], [300, 76]])}
  </>,
  databases: <>
    {traces('M117 32V82a32 11 0 0 0 64 0V32', 'M117 49a32 11 0 0 0 64 0M117 65a32 11 0 0 0 64 0',
      'M239 65V105a26 9 0 0 0 52 0V65M239 84a26 9 0 0 0 52 0',
      'M181 55H194L209 40L224 55L209 70L194 55M224 55H231V85H239', 'M149 93V110H209V70')}
    <ellipse {...traceProps(3)} cx="149" cy="32" rx="32" ry="11" />
    <ellipse {...traceProps(1)} cx="265" cy="65" rx="26" ry="9" />
    {nodes([[181, 55], [149, 93], [209, 110], [239, 85]])}
  </>,
  graphics: <>
    {traces('M108 48H300M116 34V16H134M274 16H292V34M116 99V117H134M274 117H292V99',
      [repeat(9, i => `M${160 + i * 11} 48L${124 + i * 20} 108`), 1],
      [[5, 13, 24, 40, 60].map(h => `M${160 - h * .6} ${48 + h}H${248 + h * .6}`).join(' '), 1],
      'M146 20H198V40H146ZM146 27H198M158 27V40M204 40V48M278 78H294M286 70V86')}
    {nodes([[204, 48], [146, 48], [286, 78]])}
  </>,
  language: <>
    {traces(['M102 41H307M102 89H307', 1],
      ['M103 76C126 96 176 29 164 13C152 -3 121 89 158 89C184 89 216 51 197 51C179 51 159 89 191 89C219 89 233 52 244 62C258 75 223 119 204 111C183 102 269 88 305 39', 1.8],
      [repeat(19, i => `M${108 + i * 11} 65h4`), 1])}
  </>,
  humanities: <>
    {traces('M107 11H309M107 17H309', ...series(2, i => `M${120 + i * 84} 61a42 42 0 0 1 84 0m-9 0a33 33 0 0 0 -66 0`),
      repeat(2, i => `M${157 + i * 84} 18l1 13h8l1 -13m-39 18l7 5m54 0l7 -5`),
      repeat(3, i => `M${108 + i * 84} 61h24v6h-24Zm5 6v42m7 -42v42m7 -42v42m-17 0h20v6h-20Z`), 'M104 115H309')}
  </>,
  advisory: <>
    <circle {...traceProps(0)} cx="168" cy="63" r="47" />
    {traces(['M191 27L177 69L145 99L159 57Z', 1.7], 'M159 57L177 69M168 7V25M168 101V119M112 63H130M206 63H224',
      repeat(3, i => `M237 ${39 + i * 26}h11v11h-11Zm20 3h39m-39 5h26`), 'M239 43l4 4l8 -11M239 69l4 4l8 -11')}
    {nodes([[168, 63], [121, 63], [215, 63]])}
  </>,
  dept_bmi: <>
    {traces(['M103 32C138 32 143 96 174 96S210 32 235 32', 1.7], ['M103 96C138 96 143 32 174 32S210 96 235 96', 1.7],
      ['M112 34V94M122 40V88M132 51V77M152 45V83M162 36V92M174 32V96M184 35V93M194 43V85M214 50V78M224 37V91', 1],
      'M224 64H236L242 55L249 74L258 21L269 103L277 64H289L295 54L302 64H314')}
    {nodes([[174, 32], [174, 96], [224, 64], [258, 21], [277, 64]])}
  </>,
  dept_vchm: <>
    {traces('M111 89L134 31L196 11L274 29L298 85L242 114L165 108Z',
      'M111 89L161 65L134 31L191 42L196 11L228 37L274 29L254 69L298 85',
      'M165 108L161 65L191 42L228 37L254 69L242 114L209 85L165 108',
      'M161 65L209 85L191 42L212 57L228 37L232 77L254 69M209 85L232 77L242 114',
      'M212 57L232 77M209 85L212 57M212 57L225 60L232 77M228 37L225 60')}
    {nodes([[134, 31], [161, 65], [191, 42], [212, 57], [225, 60], [228, 37], [209, 85], [232, 77], [254, 69]], 2.3)}
  </>,
  dept_dma: <>
    {traces('M156 34L204 10L252 34', 'M132 57L156 34L180 57M228 57L252 34L276 57',
      repeat(4, i => `M${120 + 48 * i} 81l12 -24l12 24l-12 24Z`), 'M144 81L156 105L168 81M240 81L252 105L264 81')}
    {nodes([[204, 10], [156, 34], [252, 34], [132, 57], [180, 57], [228, 57], [276, 57],
      [120, 81], [144, 81], [168, 81], [192, 81], [216, 81], [240, 81], [264, 81], [288, 81],
      [132, 105], [156, 105], [180, 105], [228, 105], [252, 105], [276, 105]])}
  </>,
  dept_isu: <>
    <circle {...traceProps(0)} cx="139" cy="45" r="12" />
    {traces('M103 45H127l-6 -4M127 45l-6 4M151 45H175l-6 -4M175 45l-6 4', 'M175 24H232V66H175ZM232 45H298l-7 -5M298 45l-7 5',
      'M266 45V99H225M180 99H139V57l-4 6M139 57l4 6', 'M180 85H225V113H180ZM134 45h10M139 40v10M145 71h7',
      'M184 55h10V35h28M189 99h27m-7 -5l7 5l-7 5')}
    {nodes([[266, 45], [194, 35]])}
  </>,
  dept_kts: <>
    {traces(['M143 22H233V108H143Z', 1.7], 'M155 34H194V74H155ZM203 34H221V74H203ZM155 83H221V96H155Z',
      repeat(7, i => `M${158 + i * 10} 22V11M${158 + i * 10} 108v11M143 ${35 + i * 10}h-16`),
      [repeat(3, i => `M${165 + 10 * i} 34V74M155 ${44 + 10 * i}h39M203 ${44 + 10 * i}h18`), 1],
      repeat(4, i => `M233 ${42 + i * 12}h${17 + i * 5}l17 17H304`), 'M233 90H255L274 109H291')}
    {nodes([[127, 35], [127, 95], [267, 59], [272, 71], [277, 83], [282, 95], [291, 109]], 2.3)}
  </>,
  dept_mmad: <>
    {traces(['M115 13V109H300', 1], ['M122 99C154 96 176 49 206 46S256 54 295 16', 1.8],
      [repeat(8, i => `M${129 + 22 * i} 109v5`) + repeat(4, i => `M110 ${24 + i * 22}h5`), 1])}
    {nodes([[129, 87], [140, 76], [143, 98], [152, 85], [160, 62], [166, 76], [176, 54], [183, 71], [191, 45],
      [205, 56], [212, 35], [222, 60], [231, 40], [242, 53], [253, 33], [264, 48], [273, 23], [288, 36]], 2.6)}
  </>,
  dept_mou: <>
    {traces('M113 103C130 40 147 12 191 12S244 37 296 20', 'M113 103C173 90 191 123 230 109S274 78 296 20',
      ['M113 103C136 95 145 46 173 39S214 83 244 74S269 39 296 20', 1.8],
      [repeat(7, i => `M173 ${49 + 8 * i}v3M244 ${20 + 8 * i}v3`), 1],
      'M164 37L173 39L166 45M235 72L244 74L238 80')}
    {nodes([[113, 103], [296, 20]], 3.5)}
  </>,
  dept_mss: <>
    {traces(...series(4, i => `M${126 + i * 45} 19V109`), ...series(4, i => `M126 ${19 + i * 30}H261`),
      [repeat(4, j => repeat(4, i => `M${120 + i * 45} ${13 + j * 30}h12v12h-12Z`)), 1.5],
      'M126 19H107M126 49H107M126 79H107M126 109H107M261 19H286V109H261M261 49H286M261 79H286')}
    {nodes([[107, 19], [107, 49], [107, 79], [107, 109], [286, 19], [286, 49], [286, 79], [286, 109]], 2.4)}
  </>,
  dept_tvims: <>
    {traces(...series(5, i => `M112 65C124 ${65 + (i - 2) * 16} 211 ${65 + (i - 2) * 22} 305 ${65 + (i - 2) * 29}`),
      ['M112 65L127 55L142 72L157 60L172 76L187 83L202 62L217 40L232 54L247 35L262 43L277 24L292 37L307 28', 1.8])}
    {nodes([[112, 65], [142, 72], [187, 83], [217, 40], [247, 35], [277, 24]])}
  </>,
  dept_tp: <>
    {traces(['M113 38L172 13L231 38L172 63Z', 1.6], 'M134 47L113 56L172 81L231 56L210 47',
      'M134 65L113 74L172 99L231 74L210 65M134 83L113 92L172 117L231 92L210 83',
      'M250 22V112M250 93C250 78 282 83 282 65V49C282 32 250 37 250 22')}
    {nodes([[250, 22], [250, 58], [282, 49], [282, 65], [250, 93], [250, 112]], 3.7)}
  </>,
  dept_fmiis: <>
    {traces('M118 65L148 13H208L238 65L208 117H148Z', 'M118 65H238M148 13L208 117M148 117L208 13',
      'M133 39L178 13L223 39V91L178 117L133 91Z',
      'M133 39L178 65L223 39M133 91L178 65L223 91M178 13V117',
      'M238 65H257L277 40H301M257 65L277 90H301M277 40V90')}
    {nodes([[118, 65], [148, 13], [148, 117], [178, 65], [208, 13], [208, 117], [238, 65], [257, 65], [277, 40], [277, 90]])}
  </>,
  default: <g transform="translate(287 5)">
    {[54, 73, 108, 137, 143, 169].map((r, i) => <circle key={r} {...traceProps(i)} r={r} />)}
    {Array.from({ length: 31 }, (_, i) => <g key={i} transform={`rotate(${-i * 3})`}>
      <path {...traceProps(i)} strokeWidth="1" d={`M-137 0h${i % 5 ? 5 : 13}`} />
    </g>)}
    {traces('M0 0L-162 96', 'M0 0L-52 187', 'M-200 32L0 0')}
    {nodes([[-93, 55], [-36.7, 132]])}
  </g>,
  topography: <>
    {traces(...series(13, i => `M82 ${32 + i * 10}C140 ${89 + i * 9} 161 ${-50 + i * 12} 213 ${9 + i * 10}S271 ${69 + i * 11} 325 ${5 + i * 12}`))}
  </>,
  blueprint: <g transform="translate(214 108) rotate(-27) translate(-227 -45)">
    {wingSide([3, 2, 3, 2, 3, 3, 4])}
    {wingSide([3, 3, 2, 2, 3, 3, 2, 2], true)}
  </g>,
}

export function CardOrnament({ variant }: { variant: keyof typeof artwork }) {
  return <svg className="card-ornament" data-ornament={variant} viewBox="0 0 304 263" preserveAspectRatio="xMaxYMin slice"
    aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round">
    <g className="orn-drift">{artwork[variant]}</g>
  </svg>
}
