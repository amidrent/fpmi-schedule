"""Read the public Drive listing and the FPMI merged-cell XLSX grid."""

from __future__ import annotations

import io
import re
import zipfile
from datetime import date
from itertools import pairwise
from xml.etree import ElementTree

import openpyxl
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.cell_range import CellRange

from .http_fetch import MAX_BOOK_BYTES, MAX_UNPACKED_BYTES
from .schema import issue

_YEAR_RE = re.compile(r"20\d\d\s*[-–—/]\s*20\d\d")
_WEEKDAYS = {
    "понедельник": "monday", "пн": "monday",
    "вторник": "tuesday", "вт": "tuesday",
    "среда": "wednesday", "ср": "wednesday",
    "четверг": "thursday", "чт": "thursday",
    "пятница": "friday", "пт": "friday",
    "суббота": "saturday", "сб": "saturday",
    "воскресенье": "sunday", "вс": "sunday",
}
_KIND_MARKS = [
    ("laboratory", re.compile(r"лабораторн|лаб\.?\b", re.IGNORECASE)),
    ("lecture", re.compile(r"лекци|лек\.?\b", re.IGNORECASE)),
    ("practice", re.compile(r"практич|практ\.?\b|семинар|\bпр\.?\b", re.IGNORECASE)),
    ("usr", re.compile(r"\b(?:уср|кср)\b|самостоятельн", re.IGNORECASE)),
    ("consult", re.compile(r"консульт", re.IGNORECASE)),
]

_TEACHER_RE = re.compile(
    r"([А-ЯЁ][а-яё]+(?:-[А-ЯЁ][а-яё]+)?)\s+([А-ЯЁ])\.\s*([А-ЯЁ])\.")
_TIME_RE = re.compile(
    r"(\d{1,2})[.:](\d{2})\s*[-–—]\s*(\d{1,2})[.:](\d{2})")
_TIME_AT_RE = re.compile(r"\bв\s*(\d{1,2})[.:](\d{2})")
_ODD_RE = re.compile(r"не\s*ч[её]тн", re.IGNORECASE)
_EVEN_RE = re.compile(r"ч[её]тн", re.IGNORECASE)
_EVERY_RE = re.compile(r"еженедельн|кажд\w*\s+недел", re.IGNORECASE)

_ENTRY_RE = re.compile(
    r'\[?"([-A-Za-z0-9_]{3,})",\["[^"]*"\],"([^"]+)","([^"]*)","([^"]*)"')
_CARD_TAG_RE = re.compile(r"<[^>]+data-id=\"([^\"]+)\"[^>]*>")
_TOOLTIP_RE = re.compile(r'data-tooltip="([^"]*)"')
_XLSX_NAME_RE = re.compile(r"[^\"—<>]*?\.xlsx?", re.IGNORECASE)

_COURSE_RE = re.compile(r"(\d)\s*курс|курс\s*(\d)", re.IGNORECASE)
_SEMESTER_RE = re.compile(r"(\d)\s*семестр|семестр\s*(\d)", re.IGNORECASE)


def _norm(value: object) -> str:
    return " ".join(str(value).lower().split()) if value is not None else ""


def _value_grid(sheet, archive):
    """Keep values and merge geometry, without expanding thousands of styled borders."""
    grid = openpyxl.Workbook().active
    grid.title = sheet.title
    if (sheet.max_row or 0) * (sheet.max_column or 0) > 500_000:
        raise ValueError('Unexpected sheet dimensions')
    for row in sheet.iter_rows():
        for cell in row:
            if cell.value is not None:
                grid.cell(cell.row, cell.column, cell.value)
    # openpyxl's streaming reader omits merge information. Read just the ranges.
    area = 0
    with archive.open(sheet._worksheet_path) as stream:
        for _, node in ElementTree.iterparse(stream):
            if node.tag.endswith('}mergeCell'):
                span = CellRange(node.attrib['ref'])
                area += span.size['rows'] * span.size['columns']
                if area > 500_000:
                    raise ValueError('Unexpected merged cell area')
                grid.merged_cells.ranges.add(span)
            node.clear()
    return grid


def _merged_map(ws) -> dict:
    return {cell: (m.min_row, m.min_col, m.max_row, m.max_col)
            for m in ws.merged_cells.ranges for cell in m.cells}


def _eff(ws, merges, r: int, c: int) -> str:
    return _norm(_eff_label(ws, merges, r, c))


def _hint_course(name: str) -> int | None:
    m = _COURSE_RE.search(name)
    return int(m.group(1) or m.group(2)) if m else None


def _hint_semester(name: str) -> int | None:
    m = _SEMESTER_RE.search(name)
    return int(m.group(1) or m.group(2)) if m else None


def _hint_year(name: str) -> str | None:
    m = _YEAR_RE.search(name)
    return re.sub(r"\s+", "", m.group(0)).replace("—", "-").replace("–", "-").replace("/", "-") if m else None


def parse_index_html(blob: bytes) -> tuple[list[dict], bool]:
    """Записи файлов из разметки публичной папки.

    Возвращает (entries, markup_recognized): каждая запись —
    {id,name,mime,modified}; markup_recognized=False, если разметка
    не содержит ни одной распознанной записи (изменившийся формат —
    блокировка, а не «пустая папка»).
    """
    text = blob.decode("utf-8", errors="replace")
    by_id: dict[str, dict] = {}
    for m in _ENTRY_RE.finditer(text):
        fid, name, mime, modified = m.groups()
        by_id.setdefault(fid, {"id": fid, "name": name, "mime": mime,
                               "modified": modified or None})
    # карточки файлов: div data-id + data-tooltip («имя — тип файла»);
    # двойные элементы UI сливаются по ID
    for tag in _CARD_TAG_RE.finditer(text):
        fid = tag.group(1)
        tip = _TOOLTIP_RE.search(tag.group(0))
        name = ""
        if tip:
            nm = _XLSX_NAME_RE.search(tip.group(1))
            name = nm.group(0).strip() if nm else ""
        prev = by_id.get(fid)
        if prev is None or (name and not prev["name"]):
            by_id[fid] = {"id": fid, "name": name or (prev or {}).get("name", ""),
                          "mime": (prev or {}).get("mime"), "modified": None}
    return list(by_id.values()), bool(by_id)


def index_books(blob: bytes) -> list[dict]:
    entries, recognized = parse_index_html(blob)
    if not recognized:
        raise ValueError('Unrecognized Drive listing')
    return [dict(id=e['id'], name=e['name'], year=_hint_year(e['name']),
                 course=_hint_course(e['name']), semester=_hint_semester(e['name']))
            for e in entries if e['name'].lower().endswith('.xlsx')]


def _find_scope(ws) -> tuple[dict | None, list[dict]]:
    """Единственная ячейка области с курсом и семестром; год — из неё
    или из названия листа."""
    issues: list[dict] = []
    cands: list[tuple[str, int, int, str | None]] = []
    for row in ws.iter_rows(min_row=1, max_row=min(ws.max_row or 1, 25)):
        for cell in row:
            t = _norm(cell.value)
            if not t:
                continue
            cm, sm = _COURSE_RE.search(t), _SEMESTER_RE.search(t)
            if cm and sm:
                cands.append((cell.coordinate,
                              int(cm.group(1) or cm.group(2)),
                              int(sm.group(1) or sm.group(2)),
                              _hint_year(t)))
    if not cands:
        issues.append(issue(
            "scope-unknown", source=ws.title,
            expected="ячейка с курсом и семестром (напр. C8)",
            next="шапка книги не содержит области — квалифицировать формат"))
        return None, issues
    distinct = {(c, s) for _, c, s, _ in cands}
    if len(distinct) > 1:
        issues.append(issue(
            "scope-ambiguous", source=";".join(c[0] for c in cands),
            expected="одна область год/курс/семестр",
            actual=[{"cell": c, "course": co, "semester": s}
                    for c, co, s, _ in cands],
            next="несколько противоречивых шапок — проверить книгу"))
        return None, issues
    cell, course, semester, year = cands[0]
    if year is None:
        year = _hint_year(ws.title)
    if year is None:
        issues.append(issue(
            "year-unknown", source=f"'{ws.title}'!{cell}",
            expected="учебный год в шапке или названии листа",
            next="добавить год в книгу или указать явно"))
        return None, issues
    return {"year": year, "course": course, "semester": semester,
            "cell": cell}, issues


# ---------------------------------------------------------------------------
# Структура сетки расписания
# ---------------------------------------------------------------------------

def _cellref(ws, r: int, c: int) -> str:
    return f"'{ws.title}'!{get_column_letter(c)}{r}"


def _value_row_end(ws) -> int:
    """Последняя строка с реальным значением, игнорируя formatting-only хвост.

    `ws.max_row` в XLSX раздувается от пустых стилей и бордюров. Внутренний
    индекс openpyxl уже материализован при чтении книги, поэтому фильтр по
    нему не обходит миллионы пустых строк и не обрезает строки с данными.
    """
    rows = []
    for (r, _), cell in getattr(ws, "_cells", {}).items():
        value = cell.value
        if value is not None and (not isinstance(value, str) or value.strip()):
            rows.append(r)
    return max(rows, default=0)


def _find_day_spans(ws, merges) -> tuple[int | None, list[dict]]:
    """Колонка дней и объединённые диапазоны (weekday, r0, r1)."""
    best_col, best_hits = None, 0
    row_end = _value_row_end(ws)
    for c in range(1, min(ws.max_column or 1, 8) + 1):
        hits = sum(1 for r in range(1, row_end + 1)
                   if _norm(ws.cell(r, c).value) in _WEEKDAYS)
        if hits > best_hits:
            best_col, best_hits = c, hits
    if best_col is None or best_hits < 2:
        return None, []
    spans: list[dict] = []
    covered: set[int] = set()
    for mr in sorted(ws.merged_cells.ranges, key=lambda x: x.min_row):
        if mr.min_col <= best_col <= mr.max_col:
            label = _norm(ws.cell(mr.min_row, mr.min_col).value)
            if label in _WEEKDAYS:
                spans.append({"weekday": _WEEKDAYS[label],
                              "r0": mr.min_row, "r1": mr.max_row,
                              "ref": f"'{ws.title}'!{mr.coord}"})
                covered.update(range(mr.min_row, mr.max_row + 1))
    for r in range(1, row_end + 1):
        if r in covered:
            continue
        label = _norm(ws.cell(r, best_col).value)
        if label in _WEEKDAYS:
            spans.append({"weekday": _WEEKDAYS[label], "r0": r, "r1": r,
                          "ref": _cellref(ws, r, best_col)})
    spans.sort(key=lambda s: s["r0"])
    return best_col, spans


def _time_in(text: str) -> tuple[str, str] | None:
    m = _TIME_RE.search(text)
    if not m:
        return None
    return f"{int(m.group(1)):02d}:{m.group(2)}", f"{int(m.group(3)):02d}:{m.group(4)}"


def _find_time_cols(ws, day_col: int, r0: int, r1: int) -> tuple[int | None, int | None]:
    """Базовая и альтернативная колонки времени справа от колонки дней."""
    base = alt = None
    for c in range(day_col + 1, day_col + 4):
        # An assignment containing an interval is not a clock column.
        labels = [_norm(ws.cell(r, c).value) for r in range(r0, r1 + 1)]
        hits = sum(bool(_TIME_RE.fullmatch(t) or _TIME_AT_RE.fullmatch(t)) for t in labels)
        if base is None and hits >= 2:
            base = c
        elif base is not None and hits >= 1:
            nonempty = sum(bool(t) for t in labels)
            if hits == nonempty:  # колонка целиком про время, не текст назначений
                alt = c
                break
    return base, alt


_GROUP_RE = re.compile(r"(\d{1,2})(?:\s*(?:групп[аы]?|гр\.?))?", re.IGNORECASE)
_SUBGROUP_RE = re.compile(r"[АБВГД]", re.IGNORECASE)
_DOCUMENT_RE = re.compile(
    r"выписка|расписани|университет|факультет|очная|форма получения|курс.*семестр", re.IGNORECASE)


def _group_label(text):
    # The last group in live workbooks carries a parenthetical qualifier.
    if re.search(r"гр", text, re.IGNORECASE):
        text = re.sub(r"\s*\([^()]+\)$", "", text)
    return _GROUP_RE.fullmatch(text)


def _short_label(text: str) -> bool:
    t = text.strip()
    return bool(_GROUP_RE.fullmatch(t) or _SUBGROUP_RE.fullmatch(t))


def _area(merges, r, c):
    return merges.get((r, c), (r, c, r, c))


def _ref(ws, merges, r, c):
    r0, c0, r1, c1 = _area(merges, r, c)
    start = _cellref(ws, r0, c0)
    return start if (r0, c0) == (r1, c1) else f"{start}:{get_column_letter(c1)}{r1}"


def _eff_label(ws, merges, r: int, c: int) -> str:
    r0, c0, _, _ = _area(merges, r, c)
    value = ws.cell(r0, c0).value
    return " ".join(str(value).split()) if value is not None else ""


def _resolve_grid(ws, merges, day_col, time_cols, data_start, scope_row=0):
    columns = [c for c in range(day_col + 1, ws.max_column + 1) if c not in time_cols]
    parity_row = groups_row = None
    for r in range(1, data_start):
        labels = [_eff(ws, merges, r, c) for c in columns]
        if parity_row is None and sum(bool(_EVEN_RE.search(t)) for t in labels) >= 2:
            parity_row = r
        if r > scope_row and groups_row is None and sum(
            bool(_group_label(t)) for t in labels
        ) >= 2:
            groups_row = r
    cols = {}
    if groups_row is None:
        return {"cols": cols, "groupsRow": None}

    sub_row = groups_row + 1
    subgroups = {}
    if sub_row < data_start:
        for c in columns:
            label = _eff_label(ws, merges, sub_row, c)
            if _area(merges, sub_row, c)[0] == sub_row and _SUBGROUP_RE.fullmatch(label):
                subgroups[c] = label.upper()
        if len(subgroups) < 2:
            subgroups.clear()

    for c in columns:
        group = _group_label(_eff_label(ws, merges, groups_row, c))
        if not group:
            continue
        refs = [_ref(ws, merges, groups_row, c)]
        if c in subgroups:
            refs.append(_ref(ws, merges, sub_row, c))
        labels = []
        for r in range(scope_row + 1, groups_row):
            t = _eff_label(ws, merges, r, c)
            if (r == parity_row or not t or _DOCUMENT_RE.search(t)
                    or _area(merges, r, c)[0] != r or _short_label(t)
                    or re.match(r"\d{1,2}[.:]\d{2}", t)):
                continue
            labels.append(t)
            refs.append(_ref(ws, merges, r, c))
        band = None
        if parity_row:
            band = _phase_of_cell(_eff(ws, merges, parity_row, c))
            if band:
                refs.append(_ref(ws, merges, parity_row, c))
        cols[c] = {
            "group": str(int(group[1])), "subgroup": subgroups.get(c),
            "stream": labels[0] if labels else None,
            "department": labels[-1] if len(labels) > 1 else None,
            "band": band, "headerRefs": refs,
        }
    return {"cols": cols, "groupsRow": groups_row}


_RANK_RE = re.compile(
    r"\b(?:(?:[СC]тарш\w*\s+|[СC]т\.?\s*)преподавател\w*|[СC]т\.?\s*пр(?:еп)?\.?|"
    r"[кд]\.(?:ф\.-м\.|[тпэиюг]\.)?н\.?|и\.?\s*о\.?|"
    r"профессора?|проф\.?|доцента?|доц\.?|ассистент|асс\.?|преподавател\w*|"
    r"преп\.?|зав\.?\s*каф\w*)(?!\w)", re.IGNORECASE)


def _teachers_in(text: str) -> list[dict]:
    """Токены «Фамилия И.И.» в тексте ячейки."""
    return [{"surname": m.group(1), "initials": f"{m.group(2)}.{m.group(3)}.",
             "text": m.group(0)}
            for m in _TEACHER_RE.finditer(text)]


def _kind_of(text: str) -> tuple[str | None, bool]:
    text = _RANK_RE.sub(" ", text)
    hits = {k for k, rx in _KIND_MARKS if rx.search(text)}
    if len(hits) == 1:
        return next(iter(hits)), False
    return (next(iter(sorted(hits))) if hits else None), len(hits) > 1


def _phase_of_cell(text: str) -> str | None:
    if _ODD_RE.search(text):
        return "odd"
    if _EVEN_RE.search(text):
        return "even"
    if _EVERY_RE.search(text):
        return "every"
    return None


def _bound_year(month: int, scope_year: str) -> int:
    y1 = int(scope_year.split("-")[0])
    return y1 if month >= 9 else y1 + 1


_DATE_TOKEN_RE = re.compile(r"\b\d{1,2}\.\d{2}\b")
_DM = r"\d{1,2}\.\d{2}(?:\.(?:\d{4}|\d{2}))?"
_RANGE_RE = re.compile(rf"(?<![\d.])({_DM})\s*[-–—]\s*({_DM})(?![\d.])")
_BOUND_RE = re.compile(rf"\b(с|по)\s*({_DM})(?![\d.])", re.IGNORECASE)
_PAREN_RE = re.compile(r"\(([^()]*)\)")
_TRAILING_RE = re.compile(r"(?<!\d)[–—-]\s*(\d{1,2}(?:[.,;][^\n]*)?)\s*$", re.MULTILINE)
_TRAILING_LIST_RE = re.compile(
    r"(?<![\d.])(\d{1,2}(?:\.\d{1,2})?[ \t]*[,;][ \t]*[^\n]+)$", re.MULTILINE)
_ROOM_RE = re.compile(
    r"\bауд(?:итория)?\.?\s*((?:(?:ФФСН|ГК|ХФ|ГФ|ФМО|ЮФ|ММФ|ФИЗФ)[ \t]+)?[\w/-]+(?:[ \t]+(?:ФФСН|ГК|ХФ|ГФ|ФМО|ЮФ|ММФ|ФИЗФ)\b)?)", re.IGNORECASE)


def _date_of(value: str, year: str) -> str:
    d, m, *years = map(int, value.split("."))
    y = years[0] if years else _bound_year(m, year)
    return date(2000 + y if y < 100 else y, m, d).isoformat()


def _date_list(text: str, year: str) -> list[str]:
    result = []
    for part in text.split(";"):
        suffix = None
        for token in reversed(part.split(",")):
            token = token.strip()
            if re.fullmatch(_DM, token):
                suffix = token[token.index("."):]
            elif suffix and re.fullmatch(r"\d{1,2}", token):
                token += suffix
            else:
                raise ValueError("ambiguous date list")
            result.append(_date_of(token, year))
    return result


def _empty_bounds():
    return {"from": None, "to": None, "source": {}}


def _calendar(text: str, year: str):
    """Collect bounds and explicit dates, masking them before clock detection."""
    bounds = _empty_bounds()
    dates = set()
    invalid = False

    def set_bound(key, value, source):
        nonlocal invalid
        try:
            parsed = _date_of(value, year)
            if bounds[key] and bounds[key] != parsed:
                invalid = True
            bounds[key] = parsed
            bounds["source"][key] = source
        except ValueError:
            invalid = True

    def bound(m):
        key = "from" if m[1].lower() == "с" else "to"
        set_bound(key, m[2], m[0])
        return " "

    def interval(m):
        set_bound("from", m[1], m[0])
        set_bound("to", m[2], m[0])
        return " "

    def explicit(m):
        nonlocal invalid
        t = m[1].strip()
        if not _DATE_TOKEN_RE.search(t):
            return m[0]
        if match := _RANGE_RE.fullmatch(t):
            return bare_range(match)
        if not re.match(r"\d", t) and not re.search(r"[,;]\s*\d", t):
            return m[0]
        try:
            dates.update(_date_list(t, year))
        except ValueError:
            invalid = True
        return " "

    def bare_range(m):
        return interval(m) if _calendar_range(m) else m[0]

    def trailing(m):
        if re.search(r"\d[.:]\d\d[ \t]*$", text[:m.start()]):
            return m[0]
        return explicit(m)

    text = _PAREN_RE.sub(explicit, text)
    if any(_DATE_TOKEN_RE.search(m[0]) for m in re.finditer(r"\(\s*\d[^()\n]*(?:\n|$)", text)):
        invalid = True
    text = _RANGE_RE.sub(bare_range, text)
    text = _BOUND_RE.sub(bound, text)
    text = _TRAILING_RE.sub(trailing, text)
    text = _TRAILING_LIST_RE.sub(explicit, text)
    if bounds["from"] and bounds["to"] and bounds["from"] > bounds["to"]:
        invalid = True
    return bounds, [] if invalid else sorted(dates), invalid, text


def _clock_interval(m):
    h1, m1, h2, m2 = map(int, m.groups())
    if "." in m[0] and 1 <= m1 <= 12 and 1 <= m2 <= 12:
        return False  # A plausible calendar interval has priority.
    return (7 <= h1 <= 22 and 7 <= h2 <= 23 and m1 < 60 and m2 < 60
            and 30 <= (h2 - h1) * 60 + m2 - m1 <= 240)


def _calendar_range(match):
    clock = _TIME_RE.fullmatch(match[0])
    return clock is None or not _clock_interval(clock)


def _has_bounds(text):
    return bool(_BOUND_RE.search(text)) or any(_calendar_range(m) for m in _RANGE_RE.finditer(text))


def _alt_time_of(text: str) -> dict | None:
    for m in _TIME_RE.finditer(text):
        if _clock_interval(m):
            h1, m1, h2, m2 = map(int, m.groups())
            return {"localStart": f"{h1:02}:{m1:02}", "localEnd": f"{h2:02}:{m2:02}",
                    "source": m[0]}
    m = _TIME_AT_RE.search(_TIME_RE.sub("", text))
    if m and 7 <= int(m[1]) <= 22 and int(m[2]) < 60:
        return {"localStart": f"{int(m[1]):02}:{m[2]}", "localEnd": None, "source": m[0]}
    return None


def _discipline_of(text: str) -> str | None:
    for line in text.splitlines():
        # A single-cell assignment can have a title before the teacher.
        line = _TEACHER_RE.split(line, maxsplit=1)[0]
        line = _RANK_RE.sub(" ", line)
        line = _ROOM_RE.sub("", line)
        line = _TIME_AT_RE.sub("", _TIME_RE.sub("", line))
        line = re.sub(r"\b(?:не\s*)?ч[её]тн\w*\.?\s*(?:нед\w*\.?)?|еженедельн\w*|"
                      r"кажд\w*\s+недел\w*|(?:^|,)\s*поток\b.*", "", line, flags=re.IGNORECASE)
        line = re.sub(r"\b(?:лабораторн\w*(?:\s+работ\w*)?|лаб|лекци\w*|лек|"
                      r"практич\w*(?:\s+занят\w*)?|практ|семинар|пр|уср|консультаци\w*)\b\.?",
                      "", line, flags=re.IGNORECASE)
        line = " ".join(re.sub(r"\(\s*\)", "", line).split()).strip(" ,;.-–—")
        if re.search(r"[а-яёa-z]", line, re.IGNORECASE):
            return line
    return None


def _assignments(text, year):
    """Pair complete intervals locally. Never borrow a bound from another clause."""
    teachers = [t["text"] for t in _teachers_in(text)]
    if len(teachers) > 1 and _has_bounds(text):
        shared = [line for line in text.splitlines() if not _TEACHER_RE.search(line)]
        local = "\n".join(line for line in text.splitlines() if _TEACHER_RE.search(line))
        names = list(_TEACHER_RE.finditer(local))
        if len(names) != len(teachers):
            return [(teachers, text, True)]
        start = names[0].start()
        prefix = local[:start]
        if _has_bounds(prefix) or _ROOM_RE.search(prefix):
            start = 0
        else:
            shared.append(prefix)
        # A comma before a room belongs to that teacher. Split only at the
        # last separator before the next name, keeping each interval intact.
        clauses = []
        for prev, following in pairwise(names):
            split = max(local.rfind(sep, prev.end(), following.start()) for sep in ",;\n")
            if split < 0:
                return [(teachers, text, True)]
            clauses.append(local[start:split])
            start = split + 1
        clauses.append(local[start:])
        paired = []
        for teacher, clause in zip(teachers, clauses, strict=True):
            bounds, _, invalid, _ = _calendar(clause, year)
            if invalid or not bounds["from"] or not bounds["to"]:
                return [(teachers, text, True)]
            paired.append(([teacher], "\n".join([*shared, clause]), False))
        return paired
    return [(teachers, text, False)]


def _groups(cols, covered):
    grouped = {}
    for c in covered:
        col = cols[c]
        key = col["group"], col["stream"], col["department"]
        grouped.setdefault(key, set()).add(col["subgroup"])
    result = []
    for (group, stream, dept), subgroups in grouped.items():
        complete = {col["subgroup"] for col in cols.values()
                    if col["group"] == group and col["stream"] == stream and col["subgroup"]}
        if len(complete) > 1 and subgroups - {None} == complete:
            subgroups = {None}
        for sub in sorted(subgroups, key=lambda x: x or ""):
            entry = {"group": group, "subgroup": sub, "stream": stream}
            if dept is not None:
                entry["department"] = dept
            result.append(entry)
    return result


def _neighbors(ws, merges, rows, c):
    seen = set()
    for r in rows:
        ref = _ref(ws, merges, r, c)
        if ref in seen:
            continue
        seen.add(ref)
        r0, c0, _, _ = _area(merges, r, c)
        raw = ws.cell(r0, c0).value
        # Excel may store a standalone lesson date as a native date in the room row.
        value = f"({raw:%d.%m.%Y})" if isinstance(raw, date) else _eff_label(ws, merges, r, c)
        if _TEACHER_RE.search(value):
            break
        if value:
            yield value, ref


_NON_LECTURE_STREAM_RE = re.compile(
    r"\bангл(?:ийск|\.|\b)|иностранн|физическ\w*\s+культур|физкульт|физ-?ра|кураторск|инф(?:\.|ормационн\w*)?\s*час",
    re.IGNORECASE)


def _column_context(ws, merges, area, block, c, text, year, next_t):
    r0, _, r1, _ = area
    t0, _, t1, _ = block
    title = _discipline_of(_calendar(text, year)[3])
    room_match = _ROOM_RE.search(text)
    room = room_match[1] if room_match else None
    above_parts, below_items, refs = [], [], []
    room_ref = None
    if t1 > t0 and not title:
        for value, ref in _neighbors(ws, merges, range(r0 - 1, t0 - 1, -1), c):
            above_parts.append(value)
            refs.append(ref)
            title = _discipline_of(_calendar(value, year)[3])
            if title:
                break
    if t1 > t0:
        for value, ref in _neighbors(ws, merges, range(r1 + 1, next_t or t1 + 1), c):
            _, _, invalid, masked = _calendar(value, year)
            rest = masked.strip()
            if next_t:
                # The next lesson can start with a discipline above its teacher.
                # Only an unambiguous room or date belongs to the current lesson.
                room_only = re.fullmatch(r"(?:ауд(?:итория)?\.?\s*)?\d+[\w/-]*", rest, re.IGNORECASE)
                if invalid or (rest and not room_only):
                    break
            below_items.append((value, ref))
            refs.append(ref)
            if room_match:
                continue
            match = _ROOM_RE.search(rest)
            if match:
                room = match[1]
                room_ref = ref
            elif _phase_of_cell(rest):
                if number := re.match(r"^(\d+[а-яА-Я]?)(?:\s|,|$)", rest):
                    room = number[1]
                    room_ref = ref
            elif not room and rest and not _alt_time_of(rest) and not re.match(r"^\d{1,2}\.\d\d\b", rest):
                room = rest
                room_ref = ref
    return title, room, above_parts, below_items, refs, room_ref


def _metadata(text, extra, year, band, cell, ambiguous_handover, multiple):
    combined = text + "\n" + extra
    bounds, dates, invalid, masked = _calendar(combined, year)
    ambiguities = []

    def flag(code, detail):
        ambiguities.append({"code": code, "source": cell, "detail": detail})

    if ambiguous_handover or (multiple and _has_bounds(extra)):
        bounds = _empty_bounds()
        flag("bounds-ambiguous",
             "несколько преподавателей с неоднозначной датой передачи — даты не развёрнуты")
    elif invalid:
        flag("dates-ambiguous", "некорректные или неоднозначные даты")
    kind, conflict = _kind_of(masked)
    if kind is None:
        flag("kind-unknown", "вид занятия не обозначен")
    elif conflict:
        flag("kind-conflict", "несколько меток вида")
    phases = {p for part in masked.splitlines() if (p := _phase_of_cell(part))}
    if band:
        phases.add(band)
    phase = next(iter(phases)) if len(phases) == 1 else "unknown"
    if len(phases) > 1:
        flag("phase-conflict", "метки чётности не согласованы")
    if phase == "unknown":
        flag("phase-unknown", "нет однозначной метки чётности")
    return {"kind": kind, "phase": phase, "bounds": bounds, "explicitDates": dates,
            "altTime": _alt_time_of(masked), "ambiguities": ambiguities}


def _cell_slots(ws, merges, cols, day, r, c, text, year, base_col, alt_col):
    area = _area(merges, r, c)
    block = _area(merges, r, base_col) if base_col else (r, c, r, c)
    # A later assignment can overlap just part of a merged teacher's span.
    next_t = next((
        row for row in range(area[2] + 1, block[2] + 1)
        if any(_TEACHER_RE.search(_eff_label(ws, merges, row, col)) for col in range(c, area[3] + 1))
    ), None)
    cell = _cellref(ws, r, c)
    refs = [day["ref"], _ref(ws, merges, r, c)]
    times = None
    if base_col:
        times = _time_in(_eff_label(ws, merges, r, base_col))
        refs.append(_ref(ws, merges, r, base_col))
    alt = None
    if alt_col:
        alt = _alt_time_of(_eff_label(ws, merges, r, alt_col))
        if alt:
            alt["source"] = _ref(ws, merges, r, alt_col)
            refs.append(alt["source"])
    for teachers, clause, handover in _assignments(text, year):
        col_rows = []
        for cc in range(c, area[3] + 1):
            if cc not in cols:
                continue
            title, room, above_p, below_items, sources, room_ref = _column_context(
                ws, merges, area, block, cc, clause, year, next_t)
            col_rows.append([cc, title, room, above_p, below_items, sources, room_ref])

        # FPMI stream blocks often place a shared room in one unmerged right-edge cell
        # and/or a shared date bound (e.g. "по 15.12") in one unmerged left-edge cell.
        if len(col_rows) > 1 and next_t is None:
            by_title: dict[str, list[list]] = {}
            for row_item in col_rows:
                if row_item[1] is not None:
                    by_title.setdefault(row_item[1], []).append(row_item)
            clause_has_bounds = _has_bounds(clause)
            for group_rows in by_title.values():
                # 1) Shared room propagation: copy ONLY room + its own cell ref (never donor dates).
                room_donors = [row_item for row_item in group_rows if row_item[2]]
                unique_rooms = {row_item[2] for row_item in room_donors}
                if len(unique_rooms) == 1 and any(row_item[2] is None for row_item in group_rows):
                    donor = room_donors[0]
                    for row_item in group_rows:
                        if row_item[2] is None:
                            row_item[2] = donor[2]
                            if donor[6] and donor[6] not in row_item[5]:
                                row_item[5] = row_item[5] + [donor[6]]
                # 2) Shared date propagation: inspect clause + above + below; only share if unambiguous.
                if not clause_has_bounds:
                    bound_donors = []
                    for row_item in group_rows:
                        above_dates = tuple(p for p in row_item[3] if _has_bounds(p))
                        below_dates = tuple((p, ref) for p, ref in row_item[4] if _has_bounds(p))
                        if above_dates or below_dates:
                            bound_donors.append((above_dates + tuple(p for p, _ in below_dates), below_dates))
                    unique_bounds = {lines for lines, _ in bound_donors}
                    if len(unique_bounds) == 1 and any(
                        not _has_bounds("\n".join([*row_item[3], *(p for p, _ in row_item[4])]))
                        for row_item in group_rows
                    ):
                        _, donor_below_dates = bound_donors[0]
                        if donor_below_dates:
                            for row_item in group_rows:
                                existing = "\n".join([*row_item[3], *(p for p, _ in row_item[4])])
                                if not _has_bounds(existing):
                                    existing_texts = {p for p, _ in row_item[4]}
                                    new_items = [(p, ref) for p, ref in donor_below_dates if p not in existing_texts]
                                    row_item[4] = row_item[4] + new_items
                                    row_item[5] = row_item[5] + [
                                        ref for _, ref in new_items if ref not in row_item[5]
                                    ]

        partitions = {}
        for cc, title, room, above_p, below_items, sources, _ in col_rows:
            extra = "\n".join(above_p + [p for p, _ in below_items])
            meta = _metadata(clause, extra, year, cols[cc]["band"], cell, handover, len(teachers) > 1)
            meta["altTime"] = meta["altTime"] or alt
            a = meta["altTime"] or {}
            b = meta["bounds"]
            key = (title, room, meta["kind"], meta["phase"], b["from"], b["to"],
                   tuple(meta["explicitDates"]), a.get("localStart"), a.get("localEnd"),
                   tuple(x["code"] for x in meta["ambiguities"]))
            slot, covered = partitions.setdefault(key, ({
                "cell": cell, "row": r, "assignment": None, "teachers": teachers,
                "discipline": title, "room": room, "weekday": day["weekday"],
                "localStart": times[0] if times else None, "localEnd": times[1] if times else None,
                "sourceRanges": refs.copy(), "instances": [], **meta,
            }, []))
            covered.append(cc)
            slot["sourceRanges"].extend(sources + cols[cc]["headerRefs"])
        has_rank = bool(_RANK_RE.search(clause))
        for slot, covered in partitions.values():
            slot["groups"] = _groups(cols, covered)
            if (slot["kind"] is None and has_rank
                    and len({g["group"] for g in slot["groups"]}) >= 2
                    and not _NON_LECTURE_STREAM_RE.search(slot["discipline"] or "")):
                slot["kind"] = "lecture"
                slot["ambiguities"] = [a for a in slot["ambiguities"] if a["code"] != "kind-unknown"]
            slot["sourceRanges"] = list(dict.fromkeys(slot["sourceRanges"]))
            if not times:
                slot["ambiguities"].append({"code": "time-unknown", "source": cell,
                                            "detail": "базовое время строки не распознано"})
            yield slot


def _day_of_row(spans: list[dict], r: int) -> dict | None:
    for s in spans:
        if s["r0"] <= r <= s["r1"]:
            return s
    return None


def parse_schedule_book(blob: bytes, *, scope_req: dict) -> tuple[dict, list[dict]]:
    """XLSX → {scope, teachers, slots, conflicts}; чистый разбор, без сети."""
    issues: list[dict] = []
    data: dict = {"scope": None, "teachers": [], "slots": [], "conflicts": []}
    if not blob[:4].startswith(b"PK\x03\x04"):
        issues.append(issue(
            "book-format", expected="XLSX (zip)", actual=blob[:8].hex(),
            next="файл не является книгой Excel"))
        return data, issues
    if len(blob) > MAX_BOOK_BYTES:
        issues.append(issue(
            "book-format", expected=f"≤{MAX_BOOK_BYTES} байт",
            actual=len(blob), next="книга превышает лимит размера"))
        return data, issues
    try:
        with zipfile.ZipFile(io.BytesIO(blob)) as zf:
            unpacked = sum(i.file_size for i in zf.infolist())
        if unpacked > MAX_UNPACKED_BYTES:
            issues.append(issue(
                "book-too-large", expected=f"≤{MAX_UNPACKED_BYTES} байт "
                "в распакованном виде", actual=unpacked,
                next="книга превышает лимит распаковки — не открываем"))
            return data, issues
    except zipfile.BadZipFile:
        issues.append(issue(
            "book-format", expected="валидный zip-архив XLSX",
            next="файл повреждён или не является книгой"))
        return data, issues
    try:
        wb = openpyxl.load_workbook(io.BytesIO(blob), data_only=True, read_only=True, keep_links=False)
        try:
            with zipfile.ZipFile(io.BytesIO(blob)) as archive:
                grids = [_value_grid(sheet, archive) for sheet in wb.worksheets]
        finally:
            wb.close()
    except Exception as exc:  # noqa: BLE001
        issues.append(issue(
            "book-format", actual=type(exc).__name__,
            next="книга не открывается как XLSX"))
        return data, issues

    # лист: содержит колонку дней; несколько кандидатов — блок
    cands = []
    for ws in grids:
        col, spans = _find_day_spans(ws, _merged_map(ws))
        if col is not None and spans:
            cands.append((ws, col, spans))
    if len(cands) != 1:
        issues.append(issue(
            "sheet-not-found" if not cands else "sheet-ambiguous",
            expected="один лист с сеткой расписания",
            actual=[c[0].title for c in cands] or [sheet.title for sheet in grids],
            next="указать книгу с единственной сеткой"))
        return data, issues
    ws, day_col, spans = cands[0]
    merges = _merged_map(ws)

    scope, scope_issues = _find_scope(ws)
    issues.extend(scope_issues)
    if scope is None:
        return data, issues
    data["scope"] = scope
    for key, req in (("year", scope_req["year"]),
                     ("course", scope_req["course"]),
                     ("semester", scope_req["semester"])):
        if scope[key] != req:
            issues.append(issue(
                "scope-mismatch", source=f"'{ws.title}'!{scope['cell']}",
                field=key, expected=req, actual=scope[key],
                next="редакция книги не совпадает с запрошенной областью"))
            return data, issues

    r0_data = spans[0]["r0"]
    base_col, alt_col = _find_time_cols(ws, day_col, r0_data, spans[-1]["r1"])
    grid = _resolve_grid(ws, merges, day_col, (base_col, alt_col), r0_data, ws[scope["cell"]].row)
    if not grid["cols"]:
        issues.append(issue(
            "header-unrecognized", source=ws.title,
            expected="строки групп/подгрупп над сеткой",
            next="шапка групп не распознана — квалифицировать формат"))
        return data, issues

    slots: list[dict] = []
    all_teachers: dict[str, dict] = {}
    for r in range(r0_data, max(s["r1"] for s in spans) + 1):
        day = _day_of_row(spans, r)
        if day is None:
            continue
        for c in grid["cols"]:
            if _area(merges, r, c)[:2] != (r, c):
                continue
            text = str(ws.cell(r, c).value or "").strip()
            teachers = _teachers_in(text)
            if not teachers:
                continue
            for t in teachers:
                all_teachers[t["text"]] = t
            slots.extend(_cell_slots(ws, merges, grid["cols"], day, r, c, text,
                                     scope["year"], base_col, alt_col))
    data["slots"] = slots
    data["teachers"] = sorted(all_teachers)
    return data, issues
