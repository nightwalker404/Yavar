# Yavar (یاور) 💸

> *You just paid 85,000 Toman for coffee on Enghelab Street. You don't want a bloated spreadsheet, a cloud subscription selling your habits, or a slow banking app asking twelve questions. You want two taps, one tag, zero floating-point lies, and a smart helper quietly watching the numbers back home.*

Meet **Yavar** (Persian for *"Helper"*): a self-hosted, Persian RTL, mobile-first personal finance tracker built for speed at the counter and clarity at the end of the Jalali month.

---

## 📖 The Story Behind the Numbers

Most money apps cut corners in three places: they turn `0.1 + 0.2` into pennies from nowhere, they treat Persian dates as an afterthought, and they lock your data on someone else's server.

Yavar takes the opposite bet across five principles:

1. **Every coin is an integer Rial.** Inside PostgreSQL, amounts are always strict integer `amount_rial` (`BigInteger`)—never floats. Display defaults cleanly to Toman (`÷ 10`) or switches on the fly to Rial or foreign currencies (`USD`, `EUR`, `GBP`, `AED`, `TRY`, `CAD`, `CNY`, `JPY`, plus custom ISO codes) scaled `×10,000` with `BigInt` rounding.
2. **UTC in the vault, Tehran on your screen.** Every timestamp saves in UTC (`DateTime(timezone=True)`), then aligns to `Asia/Tehran` midnight and full Jalali calendars (`فروردین` to `اسفند`, leap years included).
3. **Pure SQL first, warm AI second.** A standalone Python worker crunches deterministic SQL and math (spending jumps, deficits, daily burn trends, repeated expenses, payoff projections). Want a human touch? Plug in *any* OpenAI-compatible API (`Base URL` + key) and Yavar pairs a structured **AI-ready report digest** (`today` + `week` + `month` + `debts`) with a custom friend-advisor skill to talk things through warmly.
4. **No extra queue servers.** Instead of running Redis and Celery for a personal server, PostgreSQL itself powers the job queue via `FOR UPDATE SKIP LOCKED`.
5. **Multi-user safe & self-hosted.** Anyone can sign up with self-registration (`ثبت‌نام`, with starter tags ready out of the box), every row is isolated per `user_id`, passwords use Argon2 + `httpOnly` CSRF sessions, and CSV export + `pg_dump` backups keep you in control.

---

## 🎭 Meet the Cast

Yavar runs as four cooperative containers inside [`docker-compose.yml`](docker-compose.yml):

| Service | Role | Under the Hood |
|---|---|---|
| **`proxy`** | The Front Door | `nginx:1.27-alpine` handling gzip, reverse-proxying, and `X-Request-ID` tracing |
| **`app`** | The API & Web Server | Async FastAPI (`uvicorn`), SQLAlchemy 2.0 (`asyncpg`), Alembic, serving both `/api/*` and the compiled React SPA |
| **`db`** | The Ledger Vault | `postgres:16-alpine` persisting users, sessions, tags, transactions, debts, exchange rates, jobs, and insights |
| **`worker`** | The Night Owl | Standalone `python -m app.worker` container polling `jobs` (`SKIP LOCKED`), retrying failures `3×` with exponential backoff (`120s` timeout), computing insights & syncing live FX rates |

---

## ✨ Chapter by Chapter: What Yavar Does

- **⚡ Chapter 1 — Log in 3 Seconds (`ثبت سریع`)**: Keypad-first expense/income entry, Toman/Rial toggle, required primary tag + optional extra tags, Persian/Arabic normalization (`ک`/`ی` and `۰-۹`), quick recent list, and toast Undo (`soft_delete` + `restore`).
- **📒 Chapter 2 — Every Receipt Searchable (`تراکنش‌ها`)**: Filter by Jalali period, type, tag, min/max amount, or search notes cleanly, edit inline, or export UTF-8 BOM CSV with formula-injection protection.
- **📊 Chapter 3 — Jalali Dashboard & Rule-Based Insights (`داشبورد`)**: KPI cards, primary-tag donut chart (grouping tiny `< 3%` tags into `سایر`), daily spending line chart, 6-month income vs. expense bars, plus non-blocking background insights cards refreshed nightly (`02:00` Tehran time), on demand, or debounced (`10 min`) after new transactions.
- **🧾 Chapter 4 — Hunt Down Debts (`بدهی‌ها`)**: Link expense payments to specific debts, automatically block overpayments, mark debts settled when remaining drops to `۰`, and switch between highest-balance and smallest-balance payoff order with projected payoff dates.
- **💱 Chapter 5 — Think Globally (`نرخ ارز` & Live Switcher)**: Switch currency cleanly with a Persian header picker (`تومان`, `ریال`, `USD`, `EUR`, etc.), automatic live API rate fetching (`market_ir` using Wallex open-market `USDTTMN` + `open.er-api.com` / jsDelivr cross-rates, or `er_api`), live monitor windows + quick converter, collapsible manual overrides, and 7-day staleness warnings.
- **🤝 Chapter 6 — A Friend Who Knows Your Numbers (`گفت‌وگو با یاور`)**: Bring your own OpenAI-compatible endpoint (`Base URL`, API key, optional model picker) right inside the Dashboard. Driven by [`yavar_friend_advisor.md`](backend/app/prompts/yavar_friend_advisor.md) and the exact temporal digest exposed in `GET /reports/summary` & `GET /reports/ai-digest`, Yavar greets you based on today's Jalali weekday & day of month, reviews the week you just had, zooms out to your month and debts, and gives warm, practical advice—never lecturing.
- **📱 Epilogue — Install on Your Phone**: Bundled Vazirmatn fonts, web manifest, icons, and a service worker (`sw.js`) caching the app shell as a sleek PWA.

---

## 🚀 Start Yavar in 2 Minutes

### Option A: Full Stack with Docker Compose (Recommended)

```bash
cp .env.example .env
# Edit SECRET_KEY and POSTGRES_PASSWORD in .env, and set REGISTRY_PREFIX if using a registry mirror

docker compose up -d --build
```

Open the app and sign up directly via the **`ثبت‌نام`** tab (or create an account via CLI / migrate an earlier Phase 1–7 SQLite `data/yavar.db`):

```bash
docker compose exec app python -m app.create_user --username ali --password 'your-strong-password'
```

Open `http://localhost` (or set `PROXY_HTTP_PORT=8080` in `.env`), log in, and check `GET /readyz`.

---

### Option B: Local Development Setup

#### 1. Start PostgreSQL 16

```bash
cp .env.example .env
docker compose up -d db
```

#### 2. Backend & Worker (`backend/`)

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
alembic upgrade head
python -m app.create_user --username ali --password 'your-strong-password'

# Terminal 1: API server
uvicorn app.main:app --reload --port 8000

# Terminal 2: Background worker (insights + nightly FX sync)
python -m app.worker
```

Health & readiness endpoints:
- `GET http://127.0.0.1:8000/healthz`
- `GET http://127.0.0.1:8000/readyz`

#### 3. Frontend (`frontend/`)

```bash
cd frontend
npm install
npm run dev
```

Open `http://127.0.0.1:5173` (Vite proxies `/api/*` directly to `127.0.0.1:8000`).

---

## 🧪 Tests & Quality Checks

CI runs all backend and frontend checks on PostgreSQL 16 (see [`.github/workflows/ci.yml`](.github/workflows/ci.yml)):

```bash
# Backend
cd backend
ruff check .
ruff format --check .
pytest -v

# Frontend
cd frontend
npm run lint
npm run format:check
npm run build
npm test
```

---

## 🗺️ Repository Map

```text
yavar/
├── backend/
│   ├── alembic/              # PostgreSQL schema migrations (0001 -> 0006)
│   ├── app/
│   │   ├── auth/             # Argon2 hashing, httpOnly sessions, CSRF & rate limiter
│   │   ├── models/           # SQLAlchemy 2.0 models (users, tags, transactions, debts, rates, settings, jobs, insights, ai_advices)
│   │   ├── prompts/          # Advisor skill markdown prompt (yavar_friend_advisor.md)
│   │   ├── routes/           # FastAPI async endpoints (/auth, /tags, /transactions, /reports, /debts, /rates, /insights, /ai)
│   │   ├── services/         # Jalali dates, normalization, debts math, FX APIs, SKIP LOCKED worker, AI digest & client
│   │   └── worker.py         # Standalone background job runner & nightly scheduler
│   └── tests/                # Pytest integration & concurrency suite on PostgreSQL 16
├── frontend/
│   ├── public/               # PWA manifest, icons, service worker
│   └── src/
│       ├── components/       # AiAdvisorPanel, CurrencySwitcher, InsightsPanel, LoginForm, TagAutocomplete, InlineEditor, UndoToast
│       ├── lib/              # Rial/Toman & BigInt FX conversion, Jalali math, report transforms, API client
│       └── pages/            # QuickAddPage, TablePage, DashboardPage, DebtsPage, RatesPage
├── deploy/                   # Nginx configs, systemd units, mirror script, pg_dump backup & restore scripts
├── docs/                     # Architecture conventions and deployment runbook
├── docker-compose.yml        # db + app + proxy + worker orchestration
└── Dockerfile                # Multi-stage Node 20 build -> Python 3.12 runtime
```

---

## 🛡️ Operations, Backups & More

For production HTTPS reverse proxy (`Caddyfile` / `nginx.conf`), systemd services, image mirroring (`deploy/mirror-images.sh`), PostgreSQL nightly `pg_dump` backups (`deploy/pg-backup.sh` / `deploy/pg-restore.sh`), and SQLite-to-PostgreSQL migration (`python -m app.migrate_sqlite_to_pg`), see [docs/deploy.md](docs/deploy.md) and [docs/architecture.md](docs/architecture.md).
