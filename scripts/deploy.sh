#!/usr/bin/env bash
#
# One-command live deploy for Liveit.
#
#   ./scripts/deploy.sh              # build the UI and deploy
#   ./scripts/deploy.sh --skip-build # deploy the existing UI build
#   ./scripts/deploy.sh --dry-run    # print the steps without deploying
#
# The script uses the FastAPI Cloud link in .fastapicloud/cloud.json. If this
# machine is not linked yet, run:
#
#   backend/.venv/bin/fastapi cloud link
#
# Pushing to main also triggers .github/workflows/deploy.yml, which runs the
# same build-and-deploy flow in GitHub Actions.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

SKIP_BUILD=0
DRY_RUN=0
for arg in "$@"; do
  case "$arg" in
    --skip-build)
      SKIP_BUILD=1
      ;;
    --dry-run)
      DRY_RUN=1
      ;;
    -h|--help)
      sed -n '2,19p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Try: ./scripts/deploy.sh --help" >&2
      exit 2
      ;;
  esac
done

step() {
  printf '\n\033[1m▸ %s\033[0m\n' "$1"
}

if [ ! -f frontend/package.json ]; then
  echo "frontend/package.json is missing. Run this from the Liveit repository." >&2
  exit 1
fi

if [ ! -f backend/pyproject.toml ]; then
  echo "backend/pyproject.toml is missing. Run this from the Liveit repository." >&2
  exit 1
fi

if [ ! -f .fastapicloud/cloud.json ] && [ -z "${FASTAPI_CLOUD_APP_ID:-}" ]; then
  echo "This checkout is not linked to a FastAPI Cloud app." >&2
  echo "Run: backend/.venv/bin/fastapi cloud link" >&2
  exit 1
fi

if [ -n "$(git status --porcelain 2>/dev/null || true)" ]; then
  echo "Note: the working tree has uncommitted changes. They will be deployed."
fi

if [ "$SKIP_BUILD" -eq 0 ]; then
  step "Installing UI dependencies (only when node_modules is missing)"
  if [ ! -d frontend/node_modules ]; then
    (cd frontend && npm ci --no-audit --no-fund)
  fi

  step "Building the UI"
  (cd frontend && npm run build)

  step "Mirroring frontend/dist into backend/dist"
  rsync -a --delete frontend/dist/ backend/dist/
else
  step "Skipping the UI build"
  if [ ! -f backend/dist/index.html ]; then
    echo "backend/dist/index.html is missing. Remove --skip-build first." >&2
    exit 1
  fi
fi

if [ -x backend/.venv/bin/fastapi ]; then
  FASTAPI_BIN="backend/.venv/bin/fastapi"
elif command -v fastapi >/dev/null 2>&1; then
  FASTAPI_BIN="$(command -v fastapi)"
else
  step "Creating the backend virtualenv and installing the FastAPI Cloud CLI"
  python3 -m venv backend/.venv
  backend/.venv/bin/pip install -q -r backend/requirements.txt "fastapi[standard]"
  FASTAPI_BIN="backend/.venv/bin/fastapi"
fi

step "Checking backend syntax"
python3 -m compileall -q backend/app

if [ "$DRY_RUN" -eq 1 ]; then
  step "Dry run — would deploy with: $FASTAPI_BIN deploy ."
  exit 0
fi

step "Deploying to FastAPI Cloud"
"$FASTAPI_BIN" deploy .

printf '\n\033[32m✓ Liveit is live.\033[0m\n'
