"""Verify user-supplied local sources for the optional early modern training runs."""
import hashlib
import json
from pathlib import Path
import sys


def check(root, language):
    sources = json.loads(Path(__file__).with_name('sources.json').read_text(encoding='utf-8'))
    for filename, ref in sources.items():
        if (language == 'de') != filename.endswith('.pq'):
            continue
        with (root / filename).open('rb') as f:
            if hashlib.file_digest(f, 'sha256').hexdigest() != ref['sha256']:
                raise ValueError(f'Incorrect data for {filename}')


if __name__ == '__main__':
    check(Path(sys.argv[1]), sys.argv[2])
