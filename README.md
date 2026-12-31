# Wai Badminton Tracker v2

Multi-club badminton session tracker, matchmaking engine, and mobile-first club console.

## Stack

- **Backend:** Django 5 + [Django Ninja](https://django-ninja.dev/) + PostgreSQL + OpenSkill
- **Frontend:** React + TypeScript + Vite + Tailwind CSS v4 + TanStack Query (ready for shadcn/ui)
- **Deployment:** Single 2-stage Docker container (Vite build served by Django + Whitenoise) — see [DEPLOYMENT.md](DEPLOYMENT.md) for Render + Aiven setup.

## Project Structure

```text
├── backend/
│   ├── config/          # Django settings, Ninja API root (/api/health, /api/docs), SPA fallback
│   ├── accounts/        # Auth, Club, ClubMembership (multi-tenant layer)
│   ├── tracker/         # Sessions, Courts, Matches, Queue, Player Profiles, Payments
│   ├── engine/          # Pure Python matchmaking & OpenSkill (framework-agnostic)
│   └── tests/           # Cross-app API smoke tests
├── frontend/
│   └── src/
│       ├── api/         # Same-origin API client (CSRF-aware)
│       ├── components/  # Shared UI primitives (shadcn/ui)
│       ├── pages/       # auth/, console/, live/, summary/
│       └── lib/         # Utilities (cn)
├── Dockerfile           # 2-stage production build (Node -> Python)
├── docker-compose.yml   # Local dev (backend + Vite HMR + Postgres 16)
└── docker-entrypoint.sh
```

## Local Development

### Option 1: Docker Compose

```bash
cp .env.example .env
docker compose up --build
```

- Frontend (Vite HMR): `http://localhost:5173`
- Backend API & Swagger docs: `http://localhost:8000/api/docs`
- Internal Django Admin: `http://localhost:8000/admin/`

### Option 2: Direct (no Docker required)

**Backend** (falls back to SQLite automatically if Postgres env vars aren't set):

```bash
cd backend
uv sync --group dev
uv run python manage.py migrate
DJANGO_DEBUG=True uv run python manage.py runserver
```

**Frontend:**

```bash
cd frontend
npm install
npm run dev
```

## Running Tests

**Backend (pytest + pytest-django):**

```bash
cd backend
uv run pytest
```

**Frontend (Vitest + TypeScript check):**

```bash
cd frontend
npm test
npm run build
```
