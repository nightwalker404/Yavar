# Production Deployment, Migration & Backup Recovery

## 1. Docker Compose Stack (PostgreSQL 16 + FastAPI + Nginx Gateway)

1. Copy `.env.example` to `.env` and set strong secrets (`SECRET_KEY`, `POSTGRES_PASSWORD`):

```bash
cp .env.example .env
```

2. Optional (recommended in regions with unreliable Docker Hub access): mirror base images once to a local or mirror registry:

```bash
./deploy/mirror-images.sh localhost:5000
# then set REGISTRY_PREFIX=localhost:5000/ in .env
```

3. Build and start the stack (`db`, `app`, `proxy`):

```bash
docker compose up -d --build
```

4. Create your user account:

```bash
docker compose exec app python -m app.create_user --username ali
```

Check health and readiness:

- Liveness: `GET /healthz`
- Readiness (PostgreSQL check): `GET /readyz`

All application logs are emitted as single-line JSON with `request_id` (`X-Request-ID`).

## 2. Migrating Existing SQLite Data to PostgreSQL 16

If you have an existing `data/yavar.db` from earlier phases:

1. Ensure PostgreSQL schema is migrated (`alembic upgrade head`).
2. Run the one-off migration script (reads SQLite read-only and leaves `data/yavar.db` untouched):

```bash
cd backend
.venv/bin/python -m app.migrate_sqlite_to_pg --sqlite ../data/yavar.db
```

The script verifies equal row counts for every table and equal total Rial for `income` and `expense` (active and deleted), and resets PostgreSQL serial sequences. Keep `data/yavar.db` untouched until you have verified the app.

## 3. Nightly `pg_dump` Backups & Clean Restore

Create a backup manually (keeps the latest 14 `.dump` files in `backups/`):

```bash
chmod +x deploy/pg-backup.sh deploy/pg-restore.sh
./deploy/pg-backup.sh
```

Schedule nightly via systemd timer (`deploy/yavar-backup.service` + `deploy/yavar-backup.timer`):

```bash
sudo cp deploy/yavar-backup.service deploy/yavar-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now yavar-backup.timer
```

Restore onto a clean machine / clean database:

```bash
docker compose up -d db
./deploy/pg-restore.sh backups/yavar-pg-YYYYMMDD-HHMMSS.dump
docker compose up -d app proxy
```

## 4. HTTPS Reverse Proxy

Put TLS termination in front of the Nginx gateway (`deploy/Caddyfile` or `deploy/nginx.conf` with Let's Encrypt). When `APP_ENV=production`, session cookies use `Secure`, `HttpOnly`, and `SameSite=Lax`.
