"""Exercise a publication transition using the four real books pinned by their Drive IDs."""

import json
import os
import shutil
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from sync import OUTPUT, ROOT, sync


def main():
    baseline = json.loads((OUTPUT / 'schedule.json').read_text(encoding='utf-8'))
    with TemporaryDirectory(dir=ROOT / 'parser/.cache') as folder:
        config = dict(baseline['semesterConfig'])
        if config.get('bookIds'):
            config.pop('bookIds')
        else:
            config['bookIds'] = {str(b['course']): b['id'] for b in baseline['books']}
        path = Path(folder) / 'semester.json'
        path.write_text(json.dumps(config), encoding='utf-8')
        candidate = Path(folder) / 'data'
        candidate.mkdir()
        shutil.copyfile(OUTPUT / 'schedule.json', candidate / 'schedule.json')
        published = sync(candidate, refresh=False, config_path=path)
        assert published['diff']['previousHash'] == baseline['contentHash']
        subprocess.run(['node', 'scripts/visual_audit.mjs', '--smoke'], cwd=ROOT, check=True,
                       env={**os.environ, 'AUDIT_CANDIDATE': str(candidate)})


if __name__ == '__main__':
    main()
