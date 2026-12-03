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
DEPLOY_JSON="$(mktemp)"
trap 'rm -f "$DEPLOY_JSON"' EXIT
"$FASTAPI_BIN" deploy . --no-wait --json | tee "$DEPLOY_JSON"

DEP_ID="$(python3 - "$DEPLOY_JSON" <<'PY'
import json
import sys

with open(sys.argv[1], encoding="utf-8") as handle:
    print(json.load(handle)["data"]["deployment_id"])
PY
)"
rm -f "$DEPLOY_JSON"

if [ -z "$DEP_ID" ]; then
  echo "Could not read the deployment id from the FastAPI Cloud response." >&2
  exit 1
fi

step "Waiting for the deployment to go live"
LIVE_URL=""
for attempt in $(seq 1 60); do
  deployment="$("$FASTAPI_BIN" cloud deployments get "$DEP_ID" \
    --app-id "$APP_ID" --json)"
  IFS=$'\t' read -r DEP_STATUS DEP_URL < <(
    printf '%s' "$deployment" | python3 -c '
import json, sys
item = json.load(sys.stdin)["data"]["deployment"]
print(item.get("status", ""), item.get("url", ""), sep="\t")
'
  )
  printf '  %s… %s\n' "$DEP_ID" "${DEP_STATUS:-unknown}"
  case "$DEP_STATUS" in
    success)
      LIVE_URL="${DEP_URL:-https://liveit.fastapicloud.dev}"
      break
      ;;
    failed|cancelled)
      echo "The deployment did not succeed. Check the FastAPI Cloud dashboard." >&2
      exit 1
      ;;
  esac
  sleep 10
done

if [ -z "$LIVE_URL" ]; then
  echo "Timed out waiting for the deployment. Check the FastAPI Cloud dashboard." >&2
  exit 1
fi

printf '\n\033[32m✓ Liveit is live at %s\033[0m\n' "$LIVE_URL"
