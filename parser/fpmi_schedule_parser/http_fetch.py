"""Bounded, credential-free downloads from the two public Google Drive hosts."""

import hashlib
import re
import time
from http.client import HTTPException
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

MAX_BOOK_BYTES = 25 * 1024**2
MAX_UNPACKED_BYTES = 256 * 1024**2
CACHE = Path(__file__).resolve().parents[1] / '.cache'


def check_url(url: str) -> str:
    parts = urlsplit(url)
    if parts.scheme != 'https' or parts.netloc not in {'drive.google.com', 'drive.usercontent.google.com'}:
        raise ValueError('Expected a public HTTPS Drive URL')
    return url


class DriveRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, check_url(newurl))


def download(url: str, *, refresh: bool, limit: int = 8 * 1024**2) -> bytes:
    path = CACHE / hashlib.sha256(check_url(url).encode()).hexdigest()
    if not refresh and path.is_file() and 0 <= time.time() - path.stat().st_mtime < 3600:
        if path.stat().st_size <= limit:
            return path.read_bytes()
    request = Request(url, headers={'User-Agent': 'fpmi-schedule/1', 'Accept-Encoding': 'identity'})
    for attempt in range(3):
        try:
            with build_opener(DriveRedirect()).open(request, timeout=20) as response:
                blob = response.read(limit + 1)
                if response.status != 200 or not blob or len(blob) > limit:
                    raise ValueError('Invalid Drive response or size limit exceeded')
                if limit == MAX_BOOK_BYTES and not blob.startswith(b'PK\x03\x04'):
                    raise ValueError('Drive did not return an XLSX workbook')
            break
        except (OSError, HTTPException) as exc:
            if attempt == 2 or isinstance(exc, HTTPError) and exc.code not in (429, 500, 502, 503, 504):
                raise
            time.sleep(2**attempt)
    CACHE.mkdir(exist_ok=True)
    with NamedTemporaryFile(dir=CACHE, delete=False) as pending:
        pending.write(blob)
    Path(pending.name).replace(path)
    return blob


def workbook(book_id: str, *, refresh: bool) -> bytes:
    if not re.fullmatch(r'[-A-Za-z0-9_]+', book_id):
        raise ValueError('Invalid Drive file ID')
    url = f'https://drive.usercontent.google.com/download?id={book_id}&export=download&confirm=t'
    return download(url, refresh=refresh, limit=MAX_BOOK_BYTES)
