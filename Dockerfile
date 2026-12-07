ARG REGISTRY_PREFIX=""

FROM ${REGISTRY_PREFIX}node:20-alpine AS frontend-builder
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

FROM ${REGISTRY_PREFIX}python:3.12-slim AS app
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /opt/yavar/backend
RUN useradd --system --create-home --home-dir /opt/yavar yavar

COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/ ./
COPY --from=frontend-builder /src/frontend/dist /opt/yavar/frontend/dist

RUN chown -R yavar:yavar /opt/yavar
USER yavar

EXPOSE 8000
CMD ["sh", "-c", "alembic upgrade head && exec uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers --forwarded-allow-ips=*"]
