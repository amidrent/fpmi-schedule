import hashlib
import json
import sys
from collections import Counter
from pathlib import Path

import pytest

from fpmi_schedule_parser.http_fetch import check_url
from fpmi_schedule_parser.schedule import _assignments, _calendar, _kind_of, _ROOM_RE, parse_schedule_book
from fpmi_schedule_parser.schema import BELLS, documents, identify, normalize, room, rooms
from sync import COURSES, OUTPUT, select_book, semester, sync


def test_standalone():
    assert not any(m.startswith('bsu_cabinet') for m in sys.modules)
    for path in Path(__file__).parents[1].glob('fpmi_schedule_parser/*.py'):
        assert not any(token in path.read_text() for token in ('bsu_cabinet', 'import auth', 'import creds'))
    drive_host = 'drive.google.com'
    for url in (f'http://{drive_host}', f'https://{drive_host}@example.org/', 'file:///etc/hosts'):
        with pytest.raises(ValueError):
            check_url(url)
    assert parse_schedule_book(b'invalid', scope_req={})[1][0]['code'] == 'book-format'


def test_semesters_and_selection():
    assert [semester(c, 'autumn') for c in COURSES] == [1, 3, 5, 7]
    assert [semester(c, 'spring') for c in COURSES] == [2, 4, 6, 8]
    with pytest.raises(ValueError):
        semester(1, 'winter')
    config = {'year': '2026-2027', 'term': 'autumn'}
    common = {'year': config['year'], 'course': 2, 'semester': 3}
    books = [dict(common, id=k, name=k + '.xlsx') for k in ('30-09', '01-10-b', '01-10-a')]
    books.append(dict(common, id='wrong', name='31-12.xlsx', semester=4))
    warnings = []
    assert select_book(books, config, 2, warnings)['id'] == '01-10-b'
    assert len(warnings) == 1 and '01-10-b' in warnings[0]
    assert select_book(list(reversed(books)), config, 2, [])['id'] == '01-10-b'
    with pytest.raises(ValueError):
        select_book(books, config, 1, [])
    assert select_book([], dict(config, bookIds={'1': 'pin'}), 1, [])['id'] == 'pin'


@pytest.mark.parametrize(('raw', 'number', 'building'), [
    ('436', '436', 'ГК'), ('521а', '521а', 'ГК'), ('709 ХФ', '709', 'ХФ'),
    ('105 ГФ', '105', 'ГФ'), ('ФФСН 310', '310', 'ФФСН'), ('с/з', None, 'Спорт'),
    ('онлайн', None, 'Онлайн'), ('8н-4п', None, 'Другое'),
    ('1008 ФМО', '1008', 'ФМО'), ('502 ЮФ', '502', 'ЮФ'),
    ('344 ММФ', '344', 'ММФ'), ('305 ФизФ', '305', 'ФизФ'),
])
def test_room(raw, number, building):
    assert room(raw) == (number, building)
    assert rooms('105 ГФ / 521а') == ['ГК 521а', 'ГФ 105']
    assert rooms('437 15.12 - 400') == ['ГК 400', 'ГК 437']


def test_kind_and_phase():
    raw = dict(weekday='monday', discipline='МА', teachers=[], groups=[], ambiguities=[], phase='unknown',
               bounds={'from': None, 'to': None}, explicitDates=[], room=None, localStart=None, localEnd=None,
               altTime=None, kind=None)
    for kind, expected in [(None, 'other'), ('lecture', 'lecture'), ('practice', 'practice'),
                           ('laboratory', 'lab'), ('usr', 'ksr'), ('consult', 'ksr')]:
        slot = normalize(dict(raw, kind=kind), 2)
        assert slot['kind'] == expected and slot['phaseInferred'] and slot['phase'] == 'every'
    codes = ['kind-conflict', 'phase-conflict']
    slot = normalize(dict(raw, kind='lecture', ambiguities=[{'code': x} for x in codes]), 2)
    assert slot['kind'] == 'other' and slot['phase'] == 'conflict' and not slot['phaseInferred']
    assert slot['ambiguities'] == codes
    assert _kind_of('КСР') == ('usr', False)
    assert _ROOM_RE.search('ауд. 709 ХФ')[1] == '709 ХФ'
    assert _ROOM_RE.search('ауд. ФФСН 310')[1] == 'ФФСН 310'
    assert _ROOM_RE.search('ауд. 1008 ФМО')[1] == '1008 ФМО'
    assert _ROOM_RE.search('ауд. ФМО 1008')[1] == 'ФМО 1008'
    assert _ROOM_RE.search('ауд. 502 ЮФ')[1] == '502 ЮФ'
    pair = normalize(dict(raw, room='436/438'), 2)
    assert (pair['roomNumber'], pair['building'], pair['rooms']) == ('436', 'ГК', ['ГК 436', 'ГК 438'])
    assert normalize(dict(raw, room='с/з'), 1)['building'] == 'Спорт'


def test_calendar_clauses_and_teacher_handover():
    year = '2026-2027'
    bounds, dates, invalid, masked = _calendar('с 14.09 по 31.10 (21,28.09) 14:30–16:00', year)
    assert not invalid and '14:30–16:00' in masked
    assert (bounds['from'], bounds['to']) == ('2026-09-14', '2026-10-31')
    assert dates == ['2026-09-21', '2026-09-28']
    assert _calendar('(32.09)', year)[2]
    split = _assignments('Первый А.А. (01.09-03.10), Второй Б.Б. (05.10-28.11)', year)
    assert len(split) == 2 and not any(ambiguous for _, _, ambiguous in split)
    assert _assignments('Первый А.А., Второй Б.Б. с 05.10', year)[0][2]


@pytest.fixture(scope='module')
def live(tmp_path_factory):
    output = tmp_path_factory.mktemp('public') / 'data'
    result = sync(output, refresh=True)
    for name, doc in result.items():
        assert json.loads((output / f'{name}.json').read_text()) == doc
    return result


def test_live_four_books_and_public_snapshot(live):
    schedule = live['schedule']
    counts = Counter(s['course'] for s in schedule['slots'])
    assert sorted(counts) == list(COURSES) and sum(counts.values()) >= 900
    assert sum(1 for sl in schedule['slots'] if not sl['roomRaw']) <= 5
    assert sum(1 for sl in schedule['slots'] if sl['kind'] == 'lecture') >= 85
    assert {'ГК', 'ФМО', 'ГФ', 'ХФ', 'ЮФ'} <= set(schedule['facets']['buildings'])
    assert [b['semester'] for b in schedule['books']] == [semester(i, schedule['semesterConfig']['term']) for i in COURSES]
    assert live['version']['slotCount'] == len(schedule['slots']) and schedule['bells'] == BELLS
    assert live['version']['diffCount'] == 0 and live['diff']['previousHash'] is None
    assert not any(live['diff'][k] for k in ('added', 'removed', 'changed'))
    for data in (schedule, json.loads((OUTPUT / 'schedule.json').read_text())):
        fields = {k: data[k] for k in ('semesterConfig', 'books', 'slots')}
        blob = json.dumps(fields, sort_keys=True, separators=(',', ':')).encode()
        assert hashlib.sha256(blob).hexdigest() == data['contentHash']
        assert len({s['id'] for s in data['slots']}) == len(data['slots']) >= 900


def test_scope_mismatch_leaves_baseline_untouched(live, tmp_path):
    data = live['schedule']
    ids = {str(b['course']): b['id'] for b in data['books']}
    ids['1'] = ids['2']  # Real, valid workbook, wrong course.
    config = tmp_path / 'semester.json'
    config.write_text(json.dumps(dict(data['semesterConfig'], bookIds=ids)))
    original = {name: json.dumps(doc) for name, doc in live.items()}
    for name, text in original.items():
        (tmp_path / f'{name}.json').write_text(text)
    with pytest.raises(ValueError, match='scope-mismatch'):
        sync(tmp_path, refresh=False, config_path=config)
    assert all((tmp_path / f'{name}.json').read_text() == text for name, text in original.items())


def test_reordered_rows_and_timestamp_do_not_change_hash(live):
    s = live['schedule']
    repeat = documents(s['semesterConfig'], s['books'][::-1], s['slots'][::-1], [], 'later', s)
    assert repeat['version']['diffCount'] == 0
    assert repeat['version']['contentHash'] == s['contentHash']
    assert repeat['schedule']['slots'] == s['slots']


def test_collision_order_and_mutable_diff(live):
    s = live['schedule']
    slot = dict(s['slots'][0], start='08:15', end='09:40', altTime=None, weekday=1, building='ГК', roomRaw='436')
    changed = dict(slot, start='06:00', end='07:00', roomRaw='709 ХФ', building='ХФ', teachers=[],
                   altTime={'start': '06:10', 'end': '07:10'})
    ordered = identify([slot, changed])
    assert ordered == identify([changed, slot])
    assert ordered[0]['start'] == '06:00' and ordered[1]['id'] == ordered[0]['id'] + '#2'
    before = documents({}, [], [slot], [], 'a')['schedule']
    after = documents({}, [], [changed], [], 'b', before)
    assert after['version']['diffCount'] == 1
    assert after['version']['contentHash'] != before['contentHash']
    change, = after['diff']['changed']
    assert change['before']['id'] == change['after']['id'] == change['id']
    assert change['fields'] == ['start', 'end', 'altTime', 'roomRaw', 'building', 'teachers']
    replacement = documents({}, [], [dict(changed, weekday=7)], [], 'c', before)
    assert len(replacement['diff']['removed']) == len(replacement['diff']['added']) == 1


def test_merged_stream_room_date_propagation_and_lecture_kind():
    import io
    import openpyxl

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = '2026-2027'
    ws['C2'] = '1 семестра 2026/2027 учебного года 1 курс'
    ws.merge_cells('C4:F4')
    ws['C4'] = '1 поток Прикладная информатика'
    ws['A5'], ws['B5'] = 'день недели', 'время занятий'
    ws.merge_cells('C5:D5'); ws['C5'] = '11 группа'
    ws.merge_cells('E5:F5'); ws['E5'] = '12 группа'
    ws['C6'], ws['D6'], ws['E6'], ws['F6'] = 'А', 'Б', 'А', 'Б'

    # Pair 1: stream lecture with left-edge date bound and right-edge unmerged room
    ws.merge_cells('A7:A14'); ws['A7'] = 'понедельник'
    ws.merge_cells('B7:B10'); ws['B7'] = '9.50 - 11.15'
    ws.merge_cells('C7:F8'); ws['C7'] = 'Математический анализ'
    ws.merge_cells('C9:F9'); ws['C9'] = 'Доцент Иванов И.И.'
    ws['C10'] = 'по 15.12'
    ws['E10'] = '1008 ФМО'

    # Pair 2: English stream with senior lecturer title must NOT be misclassified as lecture
    ws.merge_cells('B11:B14'); ws['B11'] = '14.50 - 16.15'
    ws.merge_cells('C11:F12'); ws['C11'] = 'Английский язык (начинающие)'
    ws.merge_cells('C13:F13'); ws['C13'] = 'Cтарший преподаватель Петрова А.А.'
    ws['E14'] = 400
    ws['A15'] = 'вторник'
    ws['A16'] = 'среда'

    buf = io.BytesIO()
    wb.save(buf)
    parsed, issues = parse_schedule_book(
        buf.getvalue(), scope_req={'year': '2026-2027', 'course': 1, 'semester': 1})
    assert not issues and len(parsed['slots']) == 2
    by_disc = {normalize(sl, 1)['discipline']: normalize(sl, 1) for sl in parsed['slots']}
    ma = by_disc['Математический анализ']
    assert ma['groupKeys'] == ['1-11', '1-12']
    assert ma['roomRaw'] == '1008 ФМО' and ma['building'] == 'ФМО' and ma['rooms'] == ['ФМО 1008']
    assert ma['bounds']['to'] == '2026-12-15' and ma['kind'] == 'lecture'
    eng = by_disc['Английский язык (начинающие)']
    assert eng['groupKeys'] == ['1-11', '1-12'] and eng['roomRaw'] == '400' and eng['building'] == 'ГК'
    assert eng['kind'] == 'other'


def test_stream_propagation_negative_and_conflict_guards():
    import io
    import openpyxl

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = '2026-2027'
    ws['C2'] = '1 семестра 2026/2027 учебного года 1 курс'
    ws.merge_cells('C4:F4'); ws['C4'] = '1 поток Прикладная информатика'
    ws['A5'], ws['B5'] = 'день недели', 'время занятий'
    ws.merge_cells('C5:D5'); ws['C5'] = '11 группа'
    ws.merge_cells('E5:F5'); ws['E5'] = '12 группа'
    ws['C6'], ws['D6'], ws['E6'], ws['F6'] = 'А', 'Б', 'А', 'Б'

    ws.merge_cells('A7:A22'); ws['A7'] = 'понедельник'

    # Case A: Room donor carries its own date bound ("436" + "по 15.12"), sibling has different date ("по 20.12").
    # Room MUST propagate (436), but donor date MUST NOT clobber sibling date or trigger dates-ambiguous!
    ws.merge_cells('B7:B11'); ws['B7'] = '8.15 - 9.40'
    ws.merge_cells('C7:F7'); ws['C7'] = 'Алгебра'
    ws.merge_cells('C8:F8'); ws['C8'] = 'Доцент Смирнов С.С.'
    ws['C9'] = '436'
    ws['C10'] = 'по 15.12'
    ws['E10'] = 'по 20.12'

    # Case B: Clause already bounded ("с 01.09 по 15.12") must NOT pull conflicting below date from one col
    ws.merge_cells('B12:B15'); ws['B12'] = '9.50 - 11.15'
    ws.merge_cells('C12:F12'); ws['C12'] = 'Геометрия'
    ws.merge_cells('C13:F13'); ws['C13'] = 'Доцент Орлов О.О. с 01.09 по 15.12'
    ws['C14'] = 'по 20.12'
    ws['E14'] = '440'

    # Case C: Non-lecture stream titles ("Физкультура", "Информационный час") must NOT become lecture
    ws.merge_cells('B16:B18'); ws['B16'] = '11.25 - 12.50'
    ws.merge_cells('C16:F16'); ws['C16'] = 'Физкультура'
    ws.merge_cells('C17:F17'); ws['C17'] = 'Старший преподаватель Козлов К.К.'
    ws['E18'] = 'с/з'

    # Case D: Distinct titles under merged teacher span must NOT cross-propagate rooms
    ws.merge_cells('B19:B22'); ws['B19'] = '13.15 - 14.40'
    ws.merge_cells('C19:D19'); ws['C19'] = 'Предмет А'
    ws.merge_cells('E19:F19'); ws['E19'] = 'Предмет Б'
    ws.merge_cells('C20:F20'); ws['C20'] = 'Волков В.В.'
    ws['C21'] = '438'

    ws['A23'] = 'вторник'
    ws['A24'] = 'среда'

    buf = io.BytesIO()
    wb.save(buf)
    parsed, issues = parse_schedule_book(
        buf.getvalue(), scope_req={'year': '2026-2027', 'course': 1, 'semester': 1})
    assert not issues
    slots = [normalize(sl, 1) for sl in parsed['slots']]

    alg = [sl for sl in slots if sl['discipline'] == 'Алгебра']
    assert all(sl['roomRaw'] == '436' for sl in alg)
    assert all('dates-ambiguous' not in sl['ambiguities'] for sl in alg)
    assert {'2026-12-15', '2026-12-20'} <= {sl['bounds']['to'] for sl in alg}

    geom = [sl for sl in slots if sl['discipline'] == 'Геометрия']
    clean_geom = [sl for sl in geom if 'dates-ambiguous' not in sl['ambiguities']]
    assert clean_geom and all(sl['bounds']['to'] == '2026-12-15' and sl['roomRaw'] == '440' for sl in clean_geom)

    pe, = [sl for sl in slots if sl['discipline'] == 'Физкультура']
    assert pe['kind'] == 'other' and pe['building'] == 'Спорт'

    pa, = [sl for sl in slots if sl['discipline'] == 'Предмет А']
    pb, = [sl for sl in slots if sl['discipline'] == 'Предмет Б']
    assert pa['roomRaw'] == '438' and pb['roomRaw'] is None
