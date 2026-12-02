.PHONY: up down logs clean build-ui run deploy check-storage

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

run: build-ui
	cd backend && ../backend/.venv/bin/python -c "import sys" 2>/dev/null || python3 -m venv backend/.venv
	backend/.venv/bin/pip install -q -r backend/requirements.txt
	API_PORT=8180 backend/.venv/bin/uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port 8180

# Build the UI, mirror it into backend/dist, then deploy the linked
# FastAPI Cloud app from the repository root.
deploy: build-ui
	rsync -a --delete frontend/dist/ backend/dist/
	backend/.venv/bin/fastapi deploy .

check-storage:
	cd backend && .venv/bin/python -m unittest tests.test_storage_isolation -v
