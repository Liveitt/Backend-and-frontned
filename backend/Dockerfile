# Single image for FastAPI Cloud / production: builds the React UI with
# Node, then serves it from FastAPI (same port, no separate frontend server).
FROM node:22-alpine AS ui
WORKDIR /ui
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    DATABASE_URL=sqlite:////data/liveit.db

WORKDIR /app

COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/app ./app
COPY --from=ui /ui/dist ./frontend_dist

# Run as an unprivileged user. The app only reads its code and writes the
# database/audit files under /data; a compromise cannot modify the image or
# reach host resources as root.
RUN groupadd --system --gid 10001 liveit \
    && useradd --system --uid 10001 --gid liveit --home-dir /app liveit \
    && mkdir -p /data \
    && chown -R liveit:liveit /data
USER liveit

VOLUME ["/data"]

EXPOSE 8000
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--no-server-header", "--no-access-log"]
