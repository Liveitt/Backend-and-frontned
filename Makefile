.PHONY: up down logs clean build-ui run deploy live check-storage check

# Run every correctness and security check: backend API/endpoint smoke,
# stats reconciliation, cross-user isolation + IDOR + rate limiting,
# storage isolation, and the extension's tracking-accounting tests.
check:
	cd backend && .venv/bin/python -m unittest discover tests
	cd frontend && npm test
	cd extension && for t in tests/*.test.js; do node "$$t"; done

# Docker single-service image (backend serves the built UI on API_PORT).
up:
	docker compose up --build

down:
	docker compose down

logs:
	docker compose logs -f

clean:
	docker compose down -v

# Local run without building Docker images on the laptop:
# builds the UI once into frontend/dist, then serves it from FastAPI
# on http://localhost:8180 (API + UI on one port).
build-ui:
	cd frontend && npm install && npm run build

# Local run without building Docker images on the laptop:
# builds the UI once, then serves Liveit at http://localhost:8180
# (API + UI on one port). Runs from backend/ so a SQLite fallback lands
# on backend/data/liveit.db, and --env-file loads .env — the DATABASE_URL
# (Neon) and the Google OAuth credentials live there. Without --env-file
# the app sees no OAuth client and an unrelated database, so sign-in
# reports "not configured" and the workspace looks empty.
run: build-ui
	test -x backend/.venv/bin/python || python3 -m venv backend/.venv
	backend/.venv/bin/pip install -q -r backend/requirements.txt
	cd backend && if [ -f ../.env ]; then .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8180 --env-file ../.env --no-server-header --no-access-log; else .venv/bin/uvicorn app.main:app --host 0.0.0.0 --port 8180 --no-server-header --no-access-log; fi

# Build the UI, mirror it into backend/dist, then deploy the linked
# FastAPI Cloud app from the repository root. `make live` is an alias.
deploy:
	./scripts/deploy.sh

live: deploy

check-storage:
	cd backend && .venv/bin/python -m unittest tests.test_storage_isolation -v
