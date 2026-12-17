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

APP_ID="${FASTAPI_CLOUD_APP_ID:-}"
if [ -z "$APP_ID" ] && [ -f .fastapicloud/cloud.json ]; then
  APP_ID="$(python3 -c 'import json; print(json.load(open(".fastapicloud/cloud.json"))["app_id"])')"
fi
export FASTAPI_CLOUD_APP_ID="$APP_ID"

if [ -n "$(git status --porcelain 2>/dev/null || true)" ]; then
  echo "Note: the working tree has uncommitted changes. They will be deployed."
fi

if [ "$SKIP_BUILD" -eq 0 ]; then
  step "Building extension packages"
  bash extension/build.sh >/dev/null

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

step "Running backend tests"
if [ -x backend/.venv/bin/python ]; then
  (cd backend && .venv/bin/python -m unittest discover tests -q)
else
  echo "  (backend/.venv is missing — skipping tests)"
fi

if [ "$DRY_RUN" -eq 1 ]; then
  step "Dry run — would deploy with: $FASTAPI_BIN deploy ."
  exit 0
fi

BUILD_SHA="$(git rev-parse HEAD 2>/dev/null || date +%s)"
if [ -n "$(git status --porcelain 2>/dev/null || true)" ]; then
  BUILD_SHA="${BUILD_SHA}-dirty"
fi
BUILD_INFO="backend/app/build_info.py"
BUILD_INFO_BACKUP="$(mktemp)"
cp "$BUILD_INFO" "$BUILD_INFO_BACKUP"
DEPLOY_JSON=""
cleanup() {
  if [ -f "${BUILD_INFO_BACKUP:-}" ]; then
    cp "$BUILD_INFO_BACKUP" "$BUILD_INFO"
    rm -f "$BUILD_INFO_BACKUP"
  fi
  if [ -n "${DEPLOY_JSON:-}" ]; then
    rm -f "$DEPLOY_JSON"
  fi
}
trap cleanup EXIT
printf 'BUILD_SHA = "%s"\n' "$BUILD_SHA" > "$BUILD_INFO"

step "Deploying to FastAPI Cloud (build $BUILD_SHA)"
DEPLOY_JSON="$(mktemp)"
"$FASTAPI_BIN" deploy . --no-wait --json | tee "$DEPLOY_JSON"

IFS=$'\t' read -r LIVE_URL DASHBOARD_URL < <(
  python3 - "$DEPLOY_JSON" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    data = json.load(handle)["data"]
print(
    data.get("url", ""),
    data.get("dashboard_url", ""),
    sep="\t",
)
PY
)
rm -f "$DEPLOY_JSON"
LIVE_URL="${LIVE_URL:-https://liveit.site}"

ASSET="$(grep -o '/assets/index-[^"]*\.js' backend/dist/index.html | head -1 || true)"
if [ -z "$ASSET" ]; then
  echo "Could not find the built JavaScript asset in backend/dist/index.html." >&2
  exit 1
fi

step "Waiting for build $BUILD_SHA to go live"
LIVE=0
for attempt in $(seq 1 60); do
  health="$(curl -fsS --max-time 20 "$LIVE_URL/api/health" || true)"
  live_build="$(printf '%s' "$health" | python3 -c '
import json, sys
try:
    print(json.load(sys.stdin).get("build") or "")
except Exception:
    print("")
' 2>/dev/null || true)"
  if [ "$live_build" = "$BUILD_SHA" ] \
    && curl -fsS --max-time 20 "$LIVE_URL/" | grep -q "$ASSET"; then
    LIVE=1
    break
  fi
  printf '  waiting… build=%s\n' "${live_build:-unknown}"
  sleep 10
done

if [ "$LIVE" -ne 1 ]; then
  echo "Timed out waiting for build $BUILD_SHA on $LIVE_URL." >&2
  if [ -n "$DASHBOARD_URL" ]; then
    echo "Check the deployment: $DASHBOARD_URL" >&2
  fi
  exit 1
fi

printf '\n\033[32m✓ Liveit is live at %s (build %s, %s)\033[0m\n' \
  "$LIVE_URL" "$BUILD_SHA" "$ASSET"
