# Deployment Guide (Render + Aiven)

Deploy **Wai Badminton Tracker v2** in ~10 minutes on the free tier using **Aiven** (PostgreSQL) and **Render** (single 2-stage Docker container that builds the React frontend and serves both `/api/*` and the SPA via Django + Whitenoise).

---

## 1. Set Up PostgreSQL on Aiven

1. Sign up or log in at [Aiven Console](https://console.aiven.io/).
2. Create a workspace if needed (`Workspace > + New Workspace > Hobby`).
3. Create a project (`Projects > Create Project`), e.g. `badminton-tracker`.
4. Create a database service (`Services > Create Service > PostgreSQL`):
   - **Service tier:** Free
   - **Cloud & Region:** Choose the region closest to you (e.g. Europe / UK)
   - **Plan:** `Free-1-1gb`
   - **Service name:** e.g. `badminton-v2-db`
5. Wait for the service status to become **Running**, then open **Overview > Connection information** and copy the **Service URI** (starts with `postgres://avnadmin:...`). You will paste this as `DATABASE_URL` in Render.

---

## 2. Deploy the Web App on Render

1. Sign up or log in at [Render Dashboard](https://dashboard.render.com/).
2. Click **New + > Web Service** and connect the repository:
   - `https://github.com/Waiwait/wai-badminton-tracker-v2` (or your fork)
3. Configure the service:
   - **Name:** e.g. `wai-badminton-tracker-v2`
   - **Language / Runtime:** `Docker`
   - **Branch:** `main`
   - **Region:** Pick the region closest to your Aiven database
   - **Instance Type:** `Free`
   - **Root Directory:** *(leave blank)*
   - **Health Check Path:** `/api/health`
4. Under **Environment Variables**, add the following:

```env
DATABASE_URL=postgres://...                 # Service URI copied from Aiven
DJANGO_DEBUG=False
DJANGO_SECRET_KEY=...                       # Generate a 50+ char random secret (see below)
PORT=10000

# Optional — only needed if you want to access internal Django Admin (/admin/)
DJANGO_SUPERUSER_EMAIL=you@example.com
DJANGO_SUPERUSER_PASSWORD=use-a-strong-password
```

> **Generate a strong `DJANGO_SECRET_KEY` locally:**
> ```bash
> python3 -c "import secrets; print(secrets.token_urlsafe(50))"
> ```

> **Hosts & CSRF:** Render automatically injects `RENDER_EXTERNAL_HOSTNAME`, and [`backend/config/settings.py`](backend/config/settings.py) automatically adds it to `ALLOWED_HOSTS` and `CSRF_TRUSTED_ORIGINS` — so your first deploy works immediately with no extra redeploy step.
>
> If you attach a **custom domain** later, add these two variables:
> ```env
> DJANGO_ALLOWED_HOSTS=yourclub.com,www.yourclub.com
> DJANGO_CSRF_TRUSTED_ORIGINS=https://yourclub.com,https://www.yourclub.com
> ```

5. Click **Create Web Service**.
   - Stage 1 (`node:22-alpine`) builds the React SPA (`frontend/dist/`).
   - Stage 2 (`python:3.12-slim`) installs Python dependencies via `uv`, runs `migrate` and `collectstatic`, optionally creates your superuser, and starts Gunicorn on `$PORT`.

---

## 3. First-Time Walkthrough After Deploy

Once the deploy shows **Live**, open `https://<your-service>.onrender.com`:

1. **Create an account** at `/signup` (regular club owners sign up directly in the app — no Django Admin required).
2. **Create your club** on the `/onboarding` screen (sets your club name, join code/slug, and max courts).
3. **Add players** in **Roster**, tune weights in **Settings**, and click **Start session** in **Sessions** to launch the **Live Board** (`/s/<uuid>`).
4. **Share the Live Board link** (`/s/<uuid>`) with players — anyone with the link can view live courts, timers, and the queue read-only without logging in.
5. **Internal Django Admin** (for platform-level debugging) is available at `/admin/` using `DJANGO_SUPERUSER_EMAIL` and `DJANGO_SUPERUSER_PASSWORD`, and interactive API docs live at `/api/docs`.

---

## 4. Keeping the Free Tier Warm for Demos

Render's Free web service spins down after 15 minutes of inactivity (causing a ~30–60s cold start on the next request).

To keep your app warm before or during a demo/club night:
- Set up a free cron ping (e.g. via [cron-job.org](https://console.cron-job.org/)) hitting:
  ```text
  GET https://<your-service>.onrender.com/api/health
  ```
  every **14 minutes**.

---

## Troubleshooting

- **Build fails during `npm ci`:** Ensure `frontend/package-lock.json` is committed and up to date.
- **CSRF 403 on login/signup:** Verify you're accessing the site over `https://` (not `http://`), and if using a custom domain, make sure `DJANGO_CSRF_TRUSTED_ORIGINS` includes the `https://` scheme.
- **Database SSL error:** Aiven requires SSL, which is enabled by default (`DATABASE_SSL_REQUIRE=True`). Verify your `DATABASE_URL` matches the full Aiven Service URI.
- **Need to inspect logs:** Check **Render > Logs** (note: `docker-entrypoint.sh` intentionally never prints superuser passwords to logs).
