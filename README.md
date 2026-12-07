# Yavar (یاور)

💸 **Yavar** ("Helper" in Persian) — a self-hosted, mobile-first personal money tracker built with FastAPI, SQLite, React, and TypeScript.

## Stack

- **Backend:** Python 3.12+, FastAPI (async), PostgreSQL 16 (`asyncpg`), SQLAlchemy 2.0 Async + Alembic, `pydantic-settings`, Argon2, Ruff, Pytest
- **Frontend:** Node 20+, React, TypeScript, Vite, ESLint, Prettier, Vitest
- **Local-only:** bundled fonts and dependencies, no external CDNs

## Project Layout

```text
yavar/
  backend/    # FastAPI app, Alembic migrations, tests, requirements.txt, pyproject.toml
  frontend/   # React + Vite + TypeScript app
  data/       # SQLite database (gitignored)
  backups/    # Nightly DB backups (gitignored)
  docs/       # Project documentation
  deploy/     # Systemd, Nginx gateway, mirror, and pg_dump backup/restore scripts
```

## Setup

### 1. Environment

```bash
cp .env.example .env
```

Never commit `.env`, `data/`, or `backups/`.

### 2. Backend

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
alembic upgrade head
python -m app.create_user --username ali
uvicorn app.main:app --reload --port 8000
```

Health check: `GET http://127.0.0.1:8000/health`

Login test with `curl` (write requests require `X-Requested-With` and JSON):

```bash
curl -i -c cookies.txt \
  -H "Content-Type: application/json" \
  -H "X-Requested-With: curl" \
  -d '{"username":"ali","password":"your-password"}' \
  http://127.0.0.1:8000/auth/login

curl -i -b cookies.txt http://127.0.0.1:8000/auth/me
```

Lint & test:

```bash
ruff check .
ruff format --check .
pytest
```

### 3. Frontend

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`.

Lint, format & test:

```bash
npm run lint
npm run format:check
npm test
```

### 4. Backups & Production Deploy

See [docs/deploy.md](docs/deploy.md) for systemd, HTTPS reverse proxy (`Caddyfile` / `nginx.conf`), nightly SQLite backups (`python -m app.backup create`), and fresh-machine restore steps.
