"""Fetch all four editions, validate their scopes and publish one complete snapshot."""

import argparse
import json
import re
from collections import Counter
from datetime import UTC, datetime
from pathlib import Path
from tempfile import TemporaryDirectory

from fpmi_schedule_parser.http_fetch import download, workbook
from fpmi_schedule_parser.schedule import index_books, parse_schedule_book
from fpmi_schedule_parser.schema import documents, normalize

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'web/public/data'
CONFIG = ROOT / 'config/semester.json'
COURSES = range(1, 5)


def semester(course: int, term: str) -> int:
    if course not in COURSES or term not in {'autumn', 'spring'}:
        raise ValueError('Invalid course or term')
    return 2 * course - (term == 'autumn')


def edition_order(entry: dict) -> tuple:
    match = re.match(r'^(\d\d)-(\d\d)', entry['name'])
    try:
        stamp = datetime.strptime(match[0] + '-2000', '%d-%m-%Y') if match else datetime.min
    except ValueError:
        stamp = datetime.min
    return stamp, entry['name'], entry['id']


def select_book(entries: list[dict], config: dict, course: int, warnings: list[str]) -> dict:
    number = semester(course, config['term'])
    pinned = config.get('bookIds', {}).get(str(course))
    if pinned:
        name = next((e['name'] for e in entries if e['id'] == pinned), f'{course} курс · {number} семестр')
        return {'id': pinned, 'name': name, 'course': course, 'semester': number}
    matches = [e for e in entries if (e['year'], e['course'], e['semester']) == (config['year'], course, number)]
    if not matches:
        raise ValueError(f'No matching workbook: {config["year"]}, course {course}, semester {number}')
    latest = max(matches, key=edition_order)
    if len(matches) > 1:
        warnings.append(f'{course} курс: из {len(matches)} редакций выбрана «{latest["name"]}» ({latest["id"]})')
    return {k: latest[k] for k in ('id', 'name', 'course', 'semester')}


def sync(output: Path = OUTPUT, *, refresh: bool = True, config_path: Path = CONFIG) -> dict:
    config = json.loads(config_path.read_text(encoding='utf-8'))
    pinned = config.get('bookIds', {})
    entries = [] if all(pinned.get(str(i)) for i in COURSES) else index_books(
        download(config['folderUrl'], refresh=refresh))
    warnings = []
    books = [select_book(entries, config, course, warnings) for course in COURSES]
    slots = []
    for book in books:
        data, issues = parse_schedule_book(workbook(book['id'], refresh=refresh), scope_req={
            'year': config['year'], 'course': book['course'], 'semester': book['semester']})
        if issues or not data['slots']:
            raise ValueError(f'Invalid course {book["course"]}: {issues or "empty sheet"}')
        slots.extend(normalize(s, book['course']) for s in data['slots'])
    if len(slots) < 900:
        raise ValueError(f'Incomplete faculty snapshot: {len(slots)} lessons')

    prior = output / 'schedule.json'
    previous = json.loads(prior.read_text(encoding='utf-8')) if prior.is_file() else None
    stamp = datetime.now(UTC).isoformat(timespec='seconds').replace('+00:00', 'Z')
    snapshot = documents(config, books, slots, warnings, stamp, previous)
    output.mkdir(parents=True, exist_ok=True)
    # Stage all files before replacement. Version is the final publication marker.
    with TemporaryDirectory(dir=output) as temp:
        for name, doc in snapshot.items():
            (Path(temp) / f'{name}.json').write_text(
                json.dumps(doc, ensure_ascii=False, separators=(',', ':')) + '\n', encoding='utf-8')
        for name in ('schedule', 'diff', 'version'):
            (Path(temp) / f'{name}.json').replace(output / f'{name}.json')
    return snapshot


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--cached', action='store_true', help='reuse public downloads for up to one hour')
    snapshot = sync(refresh=not cli.parse_args().cached)
    print('Slots per course:', dict(sorted(Counter(s['course'] for s in snapshot['schedule']['slots']).items())))
    print(json.dumps(snapshot['version']))
