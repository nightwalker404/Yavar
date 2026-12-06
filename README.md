# Yavar (یاور)

💸 **Yavar** ("Helper" in Persian) — a self-hosted, mobile-first personal money tracker built with FastAPI, SQLite, React, and TypeScript.

## Stack

- **Backend:** Python 3.11+, FastAPI, SQLite, SQLAlchemy + Alembic, Ruff, Pytest
- **Frontend:** Node 20+, React, TypeScript, Vite, ESLint, Prettier, Vitest
- **Local-only:** bundled fonts and dependencies, no external CDNs

## Project Layout

```text
yavar/
  backend/    # FastAPI app, tests, requirements.txt, pyproject.toml
  frontend/   # React + Vite + TypeScript app
  data/       # SQLite database (gitignored)
  backups/    # Nightly DB backups (gitignored)
  docs/       # Project documentation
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
uvicorn app.main:app --reload --port 8000
```

Health check: `GET http://127.0.0.1:8000/health`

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
