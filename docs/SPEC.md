# Architecture & Data Contract: FPMI BSU Schedule PWA + Telegram Mini App (`fpmi-schedule`)

- **Repository:** `amidrent/fpmi-schedule` (standalone zero-secret static PWA + daily GitHub Actions schedule parser).
- **Real Data Source (Live-Verified HTTP 200, Zero API Key):**
  - Official FPMI BSU Google Drive folder: `https://drive.google.com/drive/folders/1VBpxem-8KE3CBgEG5l0AI9PGAuojAl_P`
  - Live 2026–2027 books verified (`0` parse errors across `975` canonical deduplicated slots, merged from `1,083` pre-merge stream rows): Course 1 (`267`), Course 2 (`251`), Course 3 (`261`), Course 4 (`196`).
  - Official FPMI bell schedule (`Europe/Minsk`, 8 pairs):
    `1: 08:15–09:40`, `2: 09:50–11:15`, `3: 11:25–12:50`, `4: 13:15–14:40`, `5: 14:50–16:15`, `6: 16:25–17:50`, `7: 18:10–19:35`, `8: 19:45–21:10`.

---

## 1. Standalone Data Pipeline & Daily Sync (`parser/` + `.github/workflows/sync-deploy.yml`)

### 1.1. Self-Contained Zero-Secret Parser Package (`P1-3`)
- Create `parser/fpmi_schedule_parser/` containing:
  - `schedule.py` + `schema.py`: standalone workbook parser and wire-format normalizer (zero authentication or private cabinet dependencies).
  - `http_fetch.py`: tiny clean stdlib (`urllib`/`http.client`) public HTTP/Drive fetcher with local cache dir under `parser/.cache` (gitignored) — only external Python dependency is **`openpyxl`** (`parser/requirements.txt`).
- Verify clean import and live fetch in a fresh virtual environment with only `openpyxl`.

### 1.2. Semester Config, Book Selection, Normalization & Stable Identity (`P0-2`, `P1-1`, `P1-2`, `P1-4`, `P1-7`)
- **`config/semester.json`:**
  - `year`: `"2026-2027"`
  - `term`: `"autumn" | "spring"` — exact numeric semester formula: `semester = 2 * course - 1` (`1, 3, 5, 7`) for `"autumn"`, `2 * course` (`2, 4, 6, 8`) for `"spring"` (`P0-2`).
  - `evenWeekStart`: `"2026-09-07"`, `semesterStart`: `"2026-09-01"`, `semesterEnd`: `"2026-12-31"`
  - `folderUrl`: `"https://drive.google.com/drive/folders/1VBpxem-8KE3CBgEG5l0AI9PGAuojAl_P"`
  - `bookIds`: optional `{ "1": "<drive_id>", ... }` explicit pinning overrides (`P1-1`).
- **Edition Selection Policy (`P1-1`):** If `bookIds[str(course)]` is pinned, use it directly. Otherwise filter by exact `(year, course, semester)`; if >1 edition matches, tie-break deterministically by latest `DD-MM` prefix date in filename (then lexicographical filename) and record a warning in `schedule.json` `syncWarnings[]` (never silently drop!).
- **Exact `kind` & `phase` Mapping (`P1-4`):**
  - `kind`: `lecture -> "lecture"`, `practice -> "practice"`, `laboratory -> "lab"`, `usr -> "ksr"`, `consult -> "ksr"`, `None` or `"kind-conflict"` -> `"other"`. When a merged multi-group (`>= 2` groups) stream teacher cell carries an academic rank (`Профессор`/`Доцент`/`Ст. пр.`/`Зав. каф.`), has no explicit/conflicting kind mark, and is not a non-lecture stream service (`Англ.`, `Физкультура`, `Кураторский час`, `Инф. час`), the parser classifies it as `lecture` (removing `kind-unknown`). Preserve remaining raw `ambiguities[]` codes on each slot.
  - **Merged stream-row propagation:** Within a multi-column merged teacher span (`next_t is None`) grouped by non-empty `discipline`, if exactly 1 unique room appears in the bottom row across columns, propagate that room (and its cell ref only) to empty sibling columns; if `clause` has no date bounds and exactly 1 unique date bound exists across columns, propagate that date bound to unbound sibling columns (never clobbering conflicting dates or rooms).
  - `phase`: `"odd" -> "odd"`, `"even" -> "even"`, `"every" -> "every"`. When `phase == "unknown"` and `"phase-conflict"` is NOT in `ambiguities` -> set `phase: "every"`, `phaseInferred: true`. When `"phase-conflict"` IS in `ambiguities` -> set `phase: "conflict"` (treated conservatively as potentially busy in both parities and shown as `"Уточнить неделю"` in UI).
- **Room & Building Normalization:**
  - Parse `roomRaw` (`"436"`, `"709 ХФ"`, `"105 ГФ"`, `"ФФСН 310"`, `"с/з"`, `"онлайн"`): extract `roomNumber` and `building` (`"ГК"` for plain 3-digit FPMI rooms, `"ХФ"`, `"ГФ"`, `"ФФСН"`, `"ФМО"`, `"ЮФ"`, `"ММФ"`, `"ФизФ"`, `"Спорт"`, `"Онлайн"`, or `"Другое"`).
- **Stable Lesson Identity vs Mutable Attributes (`P1-2`):**
  - **Stable `id`:** SHA-256[:12] of canonical JSON tuple `[course, weekday, discipline, sorted(groupKeys), kind, phase, bounds.from, bounds.to, sorted(explicitDates)]`. If multiple distinct slots share that exact tuple (e.g., two consecutive pairs of the same subject on the same day), sort colliding slots deterministically by `(start, end, roomRaw, sorted(teachers))` and append `#2`, `#3`...
  - **Mutable diff fields (`changed[]`):** `start`, `end`, `altTime`, `roomRaw`, `building`, `teachers`. Changing a room (`436 -> 709`), time (`08:15 -> 09:50`), or teacher preserves `id` and emits a `changed[]` entry with before→after badges; workbook row reordering produces **zero diff**!
- **Canonical `contentHash` (`P1-7`):** SHA-256 of canonical sorted JSON (`sort_keys=True, separators=(",",":")`) of `{ semesterConfig, books: [{id, name, course, semester}], slots }` — **strictly EXCLUDING `generatedAt`!** Identical data across consecutive runs produces the exact same `contentHash` and `diffCount == 0`.
- **Outputs in `public/data/`:**
  - `schedule.json` (`schemaVersion: 1`, `contentHash`, `generatedAt`, `semesterConfig`, `bells`, `books[]`, `syncWarnings[]`, `facets`, `slots[]`)
  - `version.json` (`schemaVersion: 1`, `contentHash`, `generatedAt`, `slotCount`, `diffCount`)
  - `diff.json` (`previousHash`, `currentHash`, `generatedAt`, `added[]`, `removed[]`, `changed[]`) — first run against missing prior file writes empty `added/removed/changed` cleanly!

### 1.3. Daily Zero-Cost GitHub Actions Workflow (`.github/workflows/sync-deploy.yml`, `P0-1`)
- Triggers: `schedule: cron: '0 3 * * *'` (`06:00 Europe/Minsk` once daily), `workflow_dispatch`, and `push` to `main`.
- `permissions: { contents: write, pages: write, id-token: write }`.
- Runs `python3 parser/sync.py` comparing against checked-out `public/data/schedule.json`:
  - If `contentHash` changed on a scheduled/manual run, commits updated `public/data/{schedule,version,diff}.json` back to `main` (preserving exact diff baseline across days!).
  - Builds static Vite PWA (`VITE_BASE_PATH` auto-detected for GitHub Pages) and deploys `dist/` via `actions/deploy-pages`.

---

## 2. Mobile-First Offline PWA + Telegram Mini App (`web/`, React 19 + Vite 6 + Strict TS + Tailwind v4)

### 2.1. Design System
- **Visual Direction:** Calm editorial typography (Things / iA Writer feel). ZERO purple/indigo AI-SaaS glows, ZERO pill-badge soup, ZERO horizontal overflow at `390px`.
- **Typography:** Max 2 font families (clean humanist sans + monospace for times, countdowns, pair indices, rooms) with mandatory `font-variant-numeric: tabular-nums` on every time/countdown/number.
- **3-Plane Optical Elevation:** Plane `-1` (recessed search/filter wells), Plane `0` (matte chassis canvas), Plane `+1` (elevated active card / bottom nav / pressable buttons with subtle top catchlight + soft shadow; `115–220ms cubic-bezier(0.23, 1, 0.32, 1)`, `prefers-reduced-motion`).
- **6 Curated Themes** (persisted in `localStorage`, updates `<meta name="theme-color">` + Telegram header color):
  1. `paper` (**Бумага** — warm editorial off-white `#F7F5F0`, ink `#1B1917`, contrast `>= 12:1`)
  2. `graphite` (**Графит** — matte dark charcoal `#16171A`, ink `#EDEBE6`)
  3. `oled` (**OLED** — pure `#000000` background + `#111214` raised cards)
  4. `indigo` (**Индиго** — cool slate paper with classic muted ink-indigo `#3B5B8C` accent, NOT neon purple)
  5. `emerald` (**Изумруд** — serene matte neutral with muted botanical emerald `#1F6E5C` accent)
  6. `terracotta` (**Терракота** — warm stone neutral with editorial terracotta `#B4533C` accent)
- **Lesson Type Indicator:** Clean `3px` vertical left accent bar per lesson type (Lecture / Practice / Lab / KSR / Other).
- **One-Handed Mobile Ergonomics:** Compact bottom bar (`Сегодня`, `Фильтры`, `Окна`, `Ещё`), `>= 44×44px` tap targets, swipeable day strip (Пн–Сб), smooth bottom sheets.

### 2.2. Bulletproof Offline PWA + Telegram Mini App (`P1-7`)
- **Workbox Strategy (`vite-plugin-pwa`):**
  - Precache static app shell (`**/*.{js,css,html,svg,png,woff2}`, `maximumFileSizeToCacheInBytes: 5 * 1024 * 1024`) — do NOT lock `data/version.json` or `data/schedule.json` behind stale cache-first precache!
  - Bundle initial `data/schedule.json` fallback in runtime cache (`NetworkFirst`, 3s timeout -> cache fallback) AND persist confirmed payload in `IndexedDB` (`src/lib/syncStore.ts`).
  - Update check fetches `data/version.json?t=<ts>` (`cache: "no-store"`), compares `contentHash`; if changed, fetches `data/schedule.json?v=<contentHash>` + `data/diff.json?v=<contentHash>`, **verifies `schedule.contentHash === version.contentHash`** BEFORE committing to `IndexedDB`, and shows a discreet banner `"Расписание обновилось · Изменения (N)"`. Works 100% offline in airplane mode!
- **Telegram Mini App Bridge (`src/lib/telegram.ts`):** Graceful detection of `window.Telegram?.WebApp` (`ready()`, `expand()`, `BackButton` wired to active sheets, light `HapticFeedback.selectionChanged()`, safe-area insets), clean zero-op in normal browser.

### 2.3. All 4 Owner-Approved v1 Capabilities
1. **Живой экран «Сегодня / Сейчас»:**
   - Live status banner (`Europe/Minsk` clock): active lesson progress bar (`«Идёт 2-я пара · осталось 18 мин»`) OR countdown to next lesson OR `"На сегодня пары закончились"`.
   - Swipeable 6-day bar (`Пн–Сб`) with lesson count indicators, automatic current week parity computed strictly from `semesterConfig.evenWeekStart` (NEVER ISO week mod 2), parity switcher (`Все | Чёт | Нечёт`) + date context.
   - Tap lesson card → detail bottom sheet (discipline, kind, tappable teachers, all groups/subgroups/streams, tappable room + building, date bounds/explicit dates, any parser ambiguity notice, `"Найти окно"` shortcut).
2. **Избранные профили + Богатые мульти-фильтры + Шаринг ссылкой:**
   - Top instant search bar (teachers, disciplines, groups, rooms).
   - Multi-facet bottom sheet: **Курс (1–4)**, **Поток / Специальность**, **Группа + Подгруппа (А/Б)**, **Кафедра**, **Преподаватель**, **Предмет**, **Тип занятия**, **Корпус + Аудитория**, **Неделя**.
   - Saved 1-tap profile chips (`«Мои пары»`, `«2к · 12А»`, `«Ауд. 436»`) persisted in `localStorage` with default home profile.
   - Clean shareable URL query state (`?t=...&c=2&g=12&sg=А&p=even` etc.) + 1-tap copy / `navigator.share`.
3. **Поиск общих окон и свободных аудиторий (`«Окна»` tab, `P1-5`):**
   - Pick `>= 2` targets (any combination of **Groups/Subgroups** AND **Teachers**) + mode:
     - **Регулярная неделя (`Обе недели` = strict intersection free in BOTH odd & even weeks | `Чётная` | `Нечётная`)**, OR
     - **Конкретная дата / неделя** (filters strictly by slot `bounds` + `explicitDates` + parity!).
   - Subgroup overlap rule: whole-group (`2-12`) conflicts with `2-12-А` & `2-12-Б`, while `2-12-А` does NOT conflict with `2-12-Б`.
   - **Time-interval overlap blocking:** compares each slot's effective `[startMin, endMin)` interval (`altTime` if present, else `start..end`; full-day block if time unknown) against all 8 bell intervals via `slotStart < bellEnd && slotEnd > bellStart` (so an `altTime` 14:30–16:00 slot accurately blocks Pair 5!). `phase: "conflict"` blocks both parities conservatively.
   - Tap any mutually free slot → lists all **free rooms** grouped by building (`ГК / ХФ / ГФ`) computed across the full canonical faculty dataset!
4. **Экспорт `.ics` + Просмотр изменений (`diff`, `P1-6`):**
   - **Strict RFC 5545 `.ics` (`src/lib/ics.ts`):**
     - `VTIMEZONE` (`Europe/Minsk`, `UTC+03:00` permanent offset).
     - Weekly/biweekly (`INTERVAL=2` respecting `evenWeekStart`): `DTSTART;TZID=Europe/Minsk` = first matching weekday+parity `>= max(bounds.from, semesterStart)`; `UNTIL` in **UTC `Z`** for `min(bounds.to, semesterEnd)` (`235959Z`).
     - Explicit dates clamped to `[bounds.from, bounds.to]` emitted as individual `VEVENT`s; `bounds-ambiguous`/`dates-ambiguous` slots excluded from fake RRULE with warning count shown to user.
     - Mandatory deterministic `UID`, `DTSTAMP`, `DTEND`, CRLF (`\r\n`), and **strict 75-OCTET (UTF-8 byte length) line folding** (never splitting a multi-byte Cyrillic UTF-8 character!).
   - **Diff Sheet:** displays `diff.json` (`Только мой профиль` vs `Весь факультет`), exact before→after badges for room/time/teacher changes, last sync timestamp & source books.

---

## 3. Verification & Acceptance Gates

1. **Parser L1 (`pytest`):** tests standalone import (zero `bsu-cabinet` auth deps), course→semester mapping, duplicate-edition tie-break + warning, room/building parsing, stable ID & row-reorder zero-diff invariance, room/time change `changed[]` diff, canonical `contentHash` excluding `generatedAt`, ambiguity/conflict handling, and **live parse of all 4 real 2026–2027 FPMI Drive books** (`>= 900` canonical deduplicated slots, `<= 5` missing rooms, `>= 85` stream lectures, `0` crashes) writing `public/data/{schedule,version,diff}.json`.
2. **Frontend L1 (`npm run typecheck && npm test && npm run build`):** Vitest tests for filter/URL round-trip, free-windows (subgroup + `Обе недели` intersection + `altTime` overlap + bounds/explicitDate + `phase:conflict`) & free-rooms, live Now/Next & `evenWeekStart` parity, RFC 5545 `.ics` (per-slot bounds clamping, UTC `UNTIL`, required `UID`/`DTSTAMP`/`DTEND`, 75-octet UTF-8 Cyrillic folding), and Workbox/syncStore hash-verified update without stale precache trap.
3. **Visual & Browser Gate:** Headless Chromium script (`scripts/visual_audit.mjs`, `scripts/browser_gate.py`) captures PNGs at **`390×844` (mobile)** and **`1440×900` (desktop)** across `Сегодня`, `Фильтры`, `Окна`, and `Бумага / Графит / OLED` themes using the live 2026–2027 data, verifying `0` console errors, `0` page errors, `0px` horizontal overflow at `390px`, offline reload/search, and atomic version updates.
