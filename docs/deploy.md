# Production Deployment & Backup Recovery

## 1. Server Setup (`/opt/yavar`)

1. Copy the repository to `/opt/yavar` and create `.env`:

```bash
cp .env.example .env
```

Set `APP_ENV=production`, a strong `SECRET_KEY`, and `DATABASE_URL=sqlite:////opt/yavar/data/yavar.db` in `/opt/yavar/.env`.

2. Build the frontend (bundles Vazirmatn, Recharts, React, and PWA shell locally with zero external requests):

```bash
cd /opt/yavar/frontend
npm ci
npm run build
```

3. Set up the backend, migrate SQLite, and create your user:

```bash
cd /opt/yavar/backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/alembic upgrade head
.venv/bin/python -m app.create_user --username ali
```

## 2. Systemd Service & Nightly Backups

```bash
sudo cp deploy/yavar.service /etc/systemd/system/
sudo cp deploy/yavar-backup.service deploy/yavar-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now yavar.service yavar-backup.timer
```

One `uvicorn` process serves both the API and `frontend/dist` on `127.0.0.1:8000`.

## 3. Reverse Proxy with HTTPS

Use either `deploy/Caddyfile` (automatic Let's Encrypt HTTPS) or `deploy/nginx.conf` (with Certbot). Because `APP_ENV=production`, session cookies automatically use `Secure`, `HttpOnly`, and `SameSite=Lax`, enabling PWA installability on phones over HTTPS.

## 4. Backup & Restore on a Fresh Machine

Create a manual backup anytime (keeps the latest 14 backups in `backups/`):

```bash
cd /opt/yavar/backend
.venv/bin/python -m app.backup create --keep 14
```

To restore on a fresh machine:

```bash
# On the fresh machine (with service stopped)
cd /opt/yavar/backend
.venv/bin/python -m app.backup restore /path/to/yavar-YYYYMMDD-HHMMSS.db --force
.venv/bin/alembic upgrade head
sudo systemctl start yavar.service
```
