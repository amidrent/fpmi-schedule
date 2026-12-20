---
version: alpha
name: FPMI Schedule Widget Design System
description: Calm, achromatic-first mobile widget dashboard and grouped settings system for FPMI BSU Schedule PWA, extracted from tactile mobile widget and dark-graphite settings references.
colors:
  ground: "#0E0E0E"
  surface: "#161618"
  surface-elevated: "#242426"
  control-track: "#1C1C1E"
  control-thumb: "#323236"
  ink-primary: "#F2F2F4"
  ink-secondary: "#94949A"
  ink-muted: "#63636A"
  hairline: "rgba(255, 255, 255, 0.07)"
  status-live: "#4CB98F"
  status-date-accent: "#E5889B"
  status-break: "#D99B3C"
  status-lecture: "#7BA4F7"
  status-practice: "#4CB98F"
  status-lab: "#A78BFA"
typography:
  sans:
    fontFamily: "'Onest', -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'Segoe UI', sans-serif"
  mono:
    fontFamily: "'Onest', ui-sans-serif, -apple-system, sans-serif"
  display:
    fontFamily: "'Onest', -apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif"
    fontSize: "21px"
    lineHeight: "26px"
    fontWeight: 700
    letterSpacing: "-0.02em"
  heading:
    fontFamily: "'Onest', -apple-system, BlinkMacSystemFont, 'SF Pro Display', sans-serif"
    fontSize: "19px"
    lineHeight: "24px"
    fontWeight: 600
    letterSpacing: "-0.015em"
  body:
    fontFamily: "'Onest', -apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif"
    fontSize: "16.5px"
    lineHeight: "22px"
    fontWeight: 500
    letterSpacing: "-0.01em"
  caption:
    fontFamily: "'Onest', -apple-system, BlinkMacSystemFont, 'SF Pro Text', sans-serif"
    fontSize: "14px"
    lineHeight: "19px"
    fontWeight: 400
rounded:
  squircle: "32px"
  widget: "32px"
  tile: "26px"
  icon-well: "14px"
  pill: "9999px"
spacing:
  gutter: "16px"
  section-gap: "12px"
  card-pad: "22px"
  row-gap: "16px"
---

## Overview

FPMI Schedule is a mobile-first, offline-capable PWA timetable for FPMI BSU (`975` lessons across courses, subgroups, teachers, and rooms). Its interface is built around calm, monolithic squircle widgets (`32px` radius), horizontal swipeable metric cards with matte surfaces and solid gauge strokes, unified hairline-divided schedule lists, and a dedicated native-feeling Settings & Profile view with recessed full-width segmented pill controls. Color is restrained: neutral charcoal/gray and crisp alabaster light are the default experience, with semantic status accents reserved strictly for live class progress, date markers, and compact kind indicators.

## Colors & Themes

Default theme is **Graphite** (`palette: "graphite"`, `mode: "system"` obeying OS light/dark preference). Users can switch both **Mode** (`Системная` | `Светлая` | `Тёмная`) and **Palette** (`Графит` | `Оникс` | `Камень` | `Сумерки`) inside Settings, persisted in `localStorage`.

| Token | Graphite Dark *(default dark)* | Graphite Light *(default light)* | Onyx Dark *(OLED)* | Onyx Light | Stone Dark | Stone Light | Twilight Dark *(adapted ref)* | Twilight Light |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `ground` | `#0E0E0E` | `#EFEFF2` | `#000000` | `#FFFFFF` | `#17191D` | `#E6E8EC` | `#202D5E` | `#E8EDF7` |
| `surface` | `#161618` | `#FFFFFF` | `#111113` | `#F5F5F7` | `#21242A` | `#F7F8FA` | `#37416E` | `#F7F9FE` |
| `surface-elevated` | `#242426` | `#F2F3F5` | `#1D1D20` | `#ECECEF` | `#2D313A` | `#ECEEF2` | `#465180` | `#E1E8F6` |
| `control-track` | `#1C1C1E` | `#E6E7EB` | `#141416` | `#EAEAEF` | `#1B1E23` | `#DFE2E8` | `#2D3762` | `#DCE3F2` |
| `control-thumb` | `#323236` | `#FFFFFF` | `#2E2E33` | `#141416` | `#3B404B` | `#FFFFFF` | `#4E5A8A` | `#FFFFFF` |
| `control-thumb-ink` | `#F4F4F6` | `#141416` | `#FFFFFF` | `#FFFFFF` | `#F4F5F7` | `#181A1F` | `#FFFFFF` | `#1F2B54` |
| `ink-primary` | `#F2F2F4` | `#141416` | `#F5F5F7` | `#0E0E10` | `#EFF1F5` | `#181A1F` | `#F5F7FC` | `#1B254B` |
| `ink-secondary` | `#94949A` | `#63656C` | `#909098` | `#5E6068` | `#9BA1AE` | `#5D6270` | `#B8C2DC` | `#566388` |
| `ink-muted` | `#63636A` | `#8E9098` | `#606068` | `#8C8E96` | `#6E7482` | `#898F9E` | `#8D99BC` | `#838FAD` |
| `hairline` | `rgba(255,255,255,0.07)` | `rgba(15,23,42,0.07)` | `rgba(255,255,255,0.09)` | `rgba(0,0,0,0.08)` | `rgba(255,255,255,0.07)` | `rgba(15,23,42,0.08)` | `rgba(255,255,255,0.11)` | `rgba(31,43,84,0.09)` |
| `status-live` | `#4CB98F` | `#1B9668` | `#4CB98F` | `#1B9668` | `#4CB98F` | `#1B9668` | `#4CB98F` | `#1B9668` |

- Never use saturated blue or neon fills as the primary background in `Graphite`, `Onyx`, or `Stone`.
- Use `#4CB98F` (`#1B9668` in light) strictly for the active progress ring, live status dot, and positive availability metrics.
- Use `#E5889B` (`#C8556F` in light) strictly as a quiet editorial date accent on Today / Weekend headers (never as a full card background).

## Typography & Russian Microcopy Discipline

- Primary typeface is self-hosted OFL **`Onest`** (`400–700` variable WOFF2 bundled in `web/public/fonts/` for 100% offline PWA rendering) — chosen specifically for its soft, warm humanist Cyrillic letterforms matching Russian flagship mobile apps (replacing stiff mechanical `Inter`).
- Use `font-variant-numeric: proportional-nums` globally across all headings, group codes (`8А..15А`, `1 курс, 12А`), room numbers (`1008 ФМО`), dates (`21 декабря`), clock times (`18:10`, `21:10`), pills, badges, dials, and buttons — in `Onest`, `tabular-nums` gives digit `1` excessive right sidebearing (`1 2А`, `1 1А`, `1 0м`, `21:1 0`). Keep `.times` vertically aligned via its fixed-width grid column rather than `tabular-nums`.
- **ZERO AI-slop middot chaining (`·`) and ZERO Unicode arrows (`→`) in visible UI copy:** write natural Russian phrases or separate metadata spatially onto clean lines/columns (`1 курс, 12А`, `Васильков Д.М., лекция`, `09:50–11:15`, `Перерыв 25 мин`, `5 пар, до 16:15`, `Дальше в 11:25 — Математический анализ`). Never glue 3 unrelated fields together with `·` or prefix lines with `→`.
- Never exceed `700` weight; keep headings at `600–700` with `-0.015em` tracking and secondary metadata at `400–500`.

## Elevation & Depth

- On dark palettes (`Graphite Dark`, `Onyx Dark`, `Stone Dark`, `Twilight Dark`), rely strictly on clean matte tonal surface stepping (`ground` → `surface` → `surface-elevated`) and `1px` `hairline` borders — **ZERO neon radial glow, ZERO colored halos bleeding behind progress rings or cards, ZERO muddy drop shadows.**
- The circular progress ring uses a clean, flat, calm solid stroke (`#4CB98F` dark / `#1B9668` light) on a subtle neutral track — crisp and architectural, never glowing neon.
- On light palettes, use whisper-soft neutral elevation (`0 2px 10px rgba(15, 23, 42, 0.04)`) on `surface` panels and (`0 1px 3px rgba(15, 23, 42, 0.08)`) on active segmented thumbs.

## Layout

- Mobile-first single column centered up to `500px` on desktop (`margin: 0 auto`), respecting `env(safe-area-inset-top/bottom/left/right)` and Telegram WebApp safe-area variables (`--tg-top`, `--tg-bottom`).
- **ANTI-CRAMPING RULE (CRITICAL — MEASURED DIRECTLY FROM OWNER'S 5 REFERENCE SCREENS):** NEVER compress everything into one `844px` viewport! Both the Main Dashboard and Settings MUST breathe vertically across ~1.6–2.0 natural mobile scroll screens with plush `30–32px` squircles, generous `20–24px` inner padding, larger calm typography (`16.5–17px` body/row labels, `20–21px` widget headlines), and crisp `10–12px` dark/light isolation gaps between grouped blocks.
- Outer horizontal margin `16px`; vertical gap between monolithic squircle sections `12px`.
- **Main Dashboard Stack (natural ~1.7-screen vertical scroll — top to bottom):**
  1. **Floating Calm Header (`padding: 12px 0 14px`):** left circular `46×46px` `⚙️` Settings button (`surface-elevated`), right wide flexible pill (`46px` height, `pill` radius) showing active profile (`1 курс, 12А`) + embedded `🔍` search trigger (`46×46px` hit target).
  2. **Horizontal Peeking Widget Carousel (`scroll-snap-type: x mandatory`, `12px` gap):**
     - **Card 1 (`78%` viewport width = `~304px` on `390px`, `min-height: 224–236px`, `32px` squircle radius, `22px` inner padding):** Live / Next Class metric widget. Flat matte surface with a BIG **`68×68px`** circular SVG progress ring (`50м` in `22px` bold proportional numerals), frosted/elevated top-right pill (`1008 ФМО`, `14px` weight `500`, generous `8px 14px` padding), generous vertical air before **`20–21px`** bold subject headline (`line-height: 1.24`), relaxed **`15px`** subtitle (`Преподаватель, лекция`) and a quiet separate time line (`09:50–11:15`). Room transitions live in lesson details, not the widget.
     - **Card 2 (`74%` viewport width, `min-height: 224–236px`, `32px` radius, peeks clearly on right edge):** Day Summary & Window widget with BIG `68×68px` 24-tick radial compass dial (`5 пар`), top-right pill (`до 16:15`), `20px` bold break/window headline (`Окно 25 мин в 12:50`), and `15px` muted campus summary (`2 корпуса: ФМО, ГК`).
     - **Card 3 (`74%` viewport width, `min-height: 224–236px`, `32px` radius):** Free Rooms Right Now widget with `68×68px` live count gauge (`18`), top-right pill (`Свободно`), `20px` bold headline (`Свободные аудитории`), and `15px` muted room preview (`400, 438, 521…` for main building `ГК`; non-main buildings appended, e.g. `1008, 1013 ФМО…`).
  3. **6-Day Monolithic Selector Strip (`26px` squircle panel, `padding: 10px 8px`):** 6 equal columns (`Пн`..`Сб`), generous height (`74px`), stacked weekday (`13px`) + bold date (`17px`) + subtle vertical class-load ticks (`|||||`). Active day uses elevated `control-thumb` `18px`-rounded highlight; Today/Saturday date uses quiet rose accent.
  4. **Monolithic Grouped Schedule Panel (`32px` squircle, `padding: 22px 20px`):** ONE unified plush surface containing the selected day's lessons separated by `1px` `hairline` dividers.
     - Panel header row (`padding-bottom: 16px`): quiet date label (`21 декабря`, `14.5px`, rose when Today) above bold weekday (`Понедельник`, `21px`), right-aligned muted summary (`5 пар, до 16:15`, `14px`).
     - Lesson rows (**`min-height: 74px`**, `padding: 16px 0`, tap opens Lesson Detail sheet):
       - Left tabular column (`58px` width): bold start time (`09:50`, `16.5px`) over muted end time (`11:15`, `14px`), plus subtle `6px` emerald dot when live now.
       - Center fluid column: crisp subject title (`16.5px`, `600`, `line-height: 1.28`) over muted `Преподаватель, тип` (`14.5px`), with subtle `3px` semantic accent indicator.
       - Right column (`68px` right-aligned): bold room numeral (`1008`, `16.5px`, proportional numerals) stacked above muted uppercase building (`ФМО`, `13px`) only for non-main buildings; omit the label for main building `ГК` (`438`).
     - Real break row (`>= 20 min` between lessons): quiet centered hairline band `Перерыв 25 мин`, `height: 38px`, `13.5px`.
     - Panel footer CTA (`margin-top: 18px`): full-width soft pill button inside the card (**`52px` height**, `16px` weight `600`, `surface-elevated` fill): **`Вся неделя ›`**.
  5. **3 Equal Quick-Action Squircle Tiles (`grid-template-columns: repeat(3, 1fr)`, `10px` gap, `26px` radius, `104px` height):**
     - `Аудитории` | `Общие окна` | `Фильтры` — centered crisp icon (`26px`) over `14px` relaxed label, subtle dot badge on `Фильтры` when active.
  6. Quiet footer (`Обновлено …` and `Офлайн готов` on separate lines, `padding: 14px 0 28px`) below the tiles. No heavy fixed bottom bar.

- **Dedicated Settings & Profile View (`Настройки`, natural ~1.8-screen vertical scroll — NEVER cramped into 1 screen!):**
  - Top bar (`height: 60px`): left circular `44×44px` back chevron `<`, centered `19px` `600` title `Настройки`.
  - Grouped **`30–32px` squircle sections** (`padding: 22px 20px`) separated by `12px` `ground` isolation gaps:
    1. **Профиль:** top row (`min-height: 64px`) with `48×48px` circular group/role monogram (`12А`) + `17px` bold profile title (`1 курс, группа 12А`) + `14px` muted subtitle + right `surface-elevated` pill button **`Сменить`** (`44px` height, `padding: 0 20px`); `16px` vertical breathing around hairline divider; row **`Сохранённые профили`** (`min-height: 64px`) with `46×46px` `14px`-rounded icon well + `16.5px` label + right muted value + `>`.
    2. **Отображение (generous `26–28px` vertical gap between controls, matching `118px` vertical pitch of reference!):**
       - Each control has `16px` label row (`icon + title`, `margin-bottom: 14px`) above a **`46–48px` tall** full-width recessed pill segmented track (`border-radius: 9999px`, `1px solid hairline`, `padding: 4px`, elevated `control-thumb` active capsule, `15.5px` labels): **`Подгруппа`** (`Все | А | Б`), **`Неделя`** (`Авто | Нечётная | Чётная`), **`Плотность`** (`Стандарт | Компактно`).
    3. **Тема оформления (`padding: 24px 20px`):** `19px` bold header `Тема оформления` (`margin-bottom: 18px`) + `48px` tall recessed segmented track **`Системная | Светлая | Тёмная`** + `22px` gap + `14.5px` label `Палитра` + comfortable 2×2 or airy horizontal pills (`44px` height, `15px` text) for **`Графит | Оникс | Камень | Сумерки`** with miniature swatch dots.
    4. **Инструменты и данные:** generous **`70–74px` tall rows** (`padding: 14px 0`) with **`46×46px`** `14px`-radius `surface-elevated` icon wells, `16.5px` crisp labels, `1px` inner hairlines, right muted value + `>` for `Фильтры предметов`, `Экспорт календаря (.ics)`, `История изменений`, `Режим времени`, and `О приложении`.

## Optional room views

- `Аудитории` opens `Список` by default. `Общие окна` keeps the compact list only. `План этажа` and `Кампус` load on demand, using the same tokens and offline app shell. A single-room ГК lesson links directly to its room via `Показать на плане`.
- The approximate 77.9 × 15.9 m ФПМИ wing plan places even numbers on the square side and odd numbers on the courtyard side. **There are no elevators in this ГК wing.** Unnumbered space is hatched; 431 is the dean’s office, not a classroom. Availability and later lessons use all courses for the selected Minsk date, week and bell or current minute.
- `Кампус` uses local metre-scale vectors ([© OpenStreetMap contributors, ODbL](https://www.openstreetmap.org/copyright)), a 50 m scale, an accented wing and a directory of addresses and timetable room counts. `ФПМИ (ГК)` returns to the floor plan.

## Shapes & Motion

- All outer containers use plush squircle radii (`30–32px`); inner controls use `9999px` capsules or `14px` rounded-square icon wells.
- Tactile press feedback (`transform: scale(0.985)` on cards/tiles, `120ms cubic-bezier(0.23, 1, 0.32, 1)`), smooth horizontal scroll-snap on the widget carousel, and instant `prefers-reduced-motion` fallback.
- Touch targets are `>= 44×44px` everywhere; `touch-action: manipulation` on interactive controls; zero hover-stuck styles on coarse pointers.

## Do's and Don'ts

- **Do** use self-hosted **`Onest`** for warm, readable Cyrillic typography across every heading, label, and numeral (proportional everywhere; fixed-width grid columns align `.times`).
- **Do** use `DoorOpen` (not `MapPin`) consistently for university rooms across the dashboard tile, search results, and lesson details.
- **Do** omit the main building code (`ГК`) in room labels (`438`, `126`, `400, 438, 521…`) and append the building code only for non-main buildings (`1008 ФМО`, `105 ГФ`). Keep `ГК` in building headings, filters, campus counts (`2 корпуса: ГК, ФМО`), and transition hints (`из ГК в ФМО`).
- **Do** keep neutral `Graphite` as the default palette in both light and dark modes; let `Twilight` be a crisp opt-in palette in Settings.
- **Do** group related rows inside monolithic `30–32px` squircle sections with `1px` hairlines and generous vertical breathing room (~1.7–2.0 scroll screens).
- **Do** preserve all real FPMI schedule features (profile switching, saved profiles, student/teacher mode, subgroup/week/subject/kind filters, live search, common windows, free rooms, `.ics` export, diff history, offline PWA SW) with zero fake data and zero personal names or ads.
- **Don't** add neon radial glow washes or colored halos behind progress rings or dark cards — keep every surface flat, matte, and clean.
- **Don't** chain metadata with middots (`·`) or prefix copy with arrows (`→`) — use natural Russian phrasing, commas, or clean spatial separation on dedicated lines/columns.
- **Don't** render fake OS status bars (clock, battery, signal, home indicator) or hardcoded beige/terracotta/neon-blue defaults.
- **Don't** put arbitrary raw hex values outside the semantic CSS custom property layer.
