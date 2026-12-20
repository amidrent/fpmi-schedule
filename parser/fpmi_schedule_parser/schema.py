"""Boundary between workbook metadata and the public schedule v1 wire format."""

import hashlib
import json
import re
from collections import defaultdict

DAYS = ('monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday')
KINDS = {'lecture': 'lecture', 'practice': 'practice', 'laboratory': 'lab', 'usr': 'ksr', 'consult': 'ksr'}
BELLS = [
    {'pair': i, 'start': start, 'end': end}
    for i, (start, end) in enumerate([
        ('08:15', '09:40'), ('09:50', '11:15'), ('11:25', '12:50'), ('13:15', '14:40'),
        ('14:50', '16:15'), ('16:25', '17:50'), ('18:10', '19:35'), ('19:45', '21:10'),
    ], 1)
]
MUTABLE = ('start', 'end', 'altTime', 'roomRaw', 'building', 'teachers')


def issue(code, **details):
    return {'code': code, **details}


def canonical(value) -> str:
    return json.dumps(value, sort_keys=True, separators=(',', ':'))


def digest(value) -> str:
    return hashlib.sha256(canonical(value).encode()).hexdigest()


def room(raw: str | None) -> tuple[str | None, str]:
    text = (raw or '').strip().upper()
    if re.search(r'С\s*/\s*З|СПОРТ', text):
        return None, 'Спорт'
    if re.search(r'ОНЛАЙН|ONLINE|ДИСТАНЦ', text):
        return None, 'Онлайн'
    number = re.search(r'\b\d{3,4}[А-ЯA-Z]?\b', text)
    building = re.search(r'\b(ГК|ХФ|ГФ|ФФСН|ФМО|ЮФ|ММФ|ФИЗФ)\b', text)
    if building:
        code = 'ФизФ' if building[0] == 'ФИЗФ' else building[0]
        return number[0].lower() if number else None, code
    if re.fullmatch(r'\d{3}[А-ЯA-Z]?', text):
        return text.lower(), 'ГК'
    return number[0].lower() if number else None, 'Другое'


# Keep sports notation «с/з» and address fractions intact.
ROOM_SEPARATOR = re.compile(r'\s*/\s*(?=\d{3}|(?:ХФ|ГФ|ГК|ФФСН|ФМО|ЮФ|ММФ|ФИЗФ)\s)|\s+\d{1,2}\.\d\d\s*[-–—]\s*', re.I)


def rooms(raw: str | None) -> list[str]:
    # A cell can list two candidate rooms, or a dated substitution. Neither is free.
    result = set()
    for piece in ROOM_SEPARATOR.split(raw or ''):
        number, building = room(piece)
        if number and building != 'Другое':
            result.add(f'{building} {number}')
    return sorted(result)


def normalize(raw: dict, course: int) -> dict:
    codes = sorted({a['code'] for a in raw['ambiguities']})
    inferred = raw['phase'] == 'unknown' and 'phase-conflict' not in codes
    phase = 'conflict' if 'phase-conflict' in codes else 'every' if inferred else raw['phase']
    kind = 'other' if 'kind-conflict' in codes else KINDS.get(raw['kind'], 'other')
    groups = sorted(raw['groups'], key=canonical)
    group_keys = sorted({'-'.join(filter(None, (str(course), g['group'], g['subgroup']))) for g in groups})
    alt = raw['altTime']
    raw_room = raw['room']
    number, building = room(ROOM_SEPARATOR.split(raw_room or '')[0])
    return {
        'course': course, 'weekday': DAYS.index(raw['weekday']) + 1,
        'discipline': raw['discipline'] or 'Без названия',
        'groups': groups, 'groupKeys': group_keys,
        'kind': kind, 'phase': phase, 'phaseInferred': inferred, 'ambiguities': codes,
        'bounds': {key: raw['bounds'][key] for key in ('from', 'to')},
        'explicitDates': sorted(raw['explicitDates']),
        'start': raw['localStart'], 'end': raw['localEnd'],
        'altTime': {'start': alt['localStart'], 'end': alt['localEnd']} if alt else None,
        'roomRaw': raw_room, 'roomNumber': number, 'building': building, 'rooms': rooms(raw_room),
        'teachers': sorted({' '.join(name.split()).replace('. ', '.') for name in raw['teachers']}),
    }


def identity(slot: dict) -> str:
    return digest([slot['course'], slot['weekday'], slot['discipline'], sorted(slot['groupKeys']),
                   slot['kind'], slot['phase'], slot['bounds']['from'], slot['bounds']['to'],
                   sorted(slot['explicitDates'])])[:12]


def identify(slots: list[dict]) -> list[dict]:
    collisions = defaultdict(list)
    for slot in slots:
        collisions[identity(slot)].append(slot)

    def order(s):
        # Canonical last tie-break covers e.g. different alternative clock ranges.
        return s['start'] or '', s['end'] or '', s['roomRaw'] or '', sorted(s['teachers']), canonical(s)

    result = []
    for key in sorted(collisions):
        for i, slot in enumerate(sorted(collisions[key], key=order), 1):
            result.append(dict(slot, id=key if i == 1 else f'{key}#{i}'))
    return result


def facets(slots: list[dict]) -> dict:
    groups = [g for slot in slots for g in slot['groups']]
    return {
        'courses': sorted({s['course'] for s in slots}),
        'groups': sorted({g['group'] for g in groups}, key=int),
        'subgroups': sorted({g['subgroup'] for g in groups if g['subgroup']}),
        'streams': sorted({g['stream'] for g in groups if g['stream']}),
        'departments': sorted({g['department'] for g in groups if g.get('department')}),
        'teachers': sorted({t for s in slots for t in s['teachers']}),
        'disciplines': sorted({s['discipline'] for s in slots}),
        'kinds': sorted({s['kind'] for s in slots}),
        'buildings': sorted({s['building'] for s in slots}),
        'rooms': sorted({r for s in slots for r in s['rooms']}),
    }


def documents(config, books, slots, warnings, generated_at, previous=None):
    slots = identify(slots)
    payload = {'semesterConfig': config, 'books': sorted(books, key=lambda b: b['course']), 'slots': slots}
    common = {'schemaVersion': 1, 'contentHash': digest(payload), 'generatedAt': generated_at}
    schedule = dict(payload, **common, bells=BELLS, syncWarnings=warnings, facets=facets(slots))
    old = {s['id']: s for s in previous['slots']} if previous else {}
    new = {s['id']: s for s in slots}
    diff = {'previousHash': previous['contentHash'] if previous else None, 'currentHash': common['contentHash'],
            'generatedAt': generated_at, 'added': [], 'removed': [], 'changed': []}
    if previous:
        diff['added'] = [new[k] for k in sorted(new.keys() - old.keys())]
        diff['removed'] = [old[k] for k in sorted(old.keys() - new.keys())]
        for key in sorted(old.keys() & new.keys()):
            fields = [f for f in MUTABLE if old[key][f] != new[key][f]]
            if fields:
                diff['changed'].append({'id': key, 'fields': fields, 'before': old[key], 'after': new[key]})
    count = sum(len(diff[k]) for k in ('added', 'removed', 'changed'))
    version = dict(common, slotCount=len(slots), diffCount=count)
    return {'schedule': schedule, 'diff': diff, 'version': version}
