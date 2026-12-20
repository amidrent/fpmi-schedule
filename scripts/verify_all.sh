#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

test -s web/public/data/schedule.json
test -s artifacts/widget-screenshots/prod-graphite-dark.png
if [[ ! -x parser/.venv/bin/python || ! -x web/node_modules/.bin/vite ]]; then
  echo 'Install the local dependencies first (README.md, Quick start).' >&2
  exit 1
fi

# Live requests write a fresh, isolated pytest snapshot, never the tracked baseline.
(cd parser && .venv/bin/python -m pytest -q)
(cd web && npm run typecheck && npm test && npm run build)
node --check scripts/visual_audit.mjs
node --check scripts/verify_widget_prod.mjs
PYTHONPATH=parser parser/.venv/bin/python scripts/browser_gate.py
