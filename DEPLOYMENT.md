# Nexora — Deployment Guide

This guide covers deploying Nexora to Render (backend) and Vercel (frontend).

## Architecture overview

```
┌─────────────┐      HTTPS/CORS      ┌──────────────┐
│   Vercel    │ ───────────────────> │   Render     │
│  Frontend   │   VITE_API_BASE_URL  │   Backend    │
│  (React)    │      /api/*          │  (Node.js)   │
└─────────────┘                      └──────────────┘
                                              │
                              Free tier: in-memory session store
                              (temporary — lost on restart/redeploy)
                              Paid tier only: /var/data/courseStore.json
```

## Step 1: Deploy backend to Render

### Prerequisites
- GitHub account with the Nexora repository connected to Render
- Render account (Free plan is supported; see the storage note below)

### Steps

1. In the Render dashboard, click **"New +"** → **"Web Service"**
2. Connect the `Shravan2307/Nexora` GitHub repository
3. Configure the service:
   - **Runtime:** Node
   - **Build command:** `npm install`
   - **Start command:** `NODE_ENV=production node server/aiProxy.mjs`
   - **Health check path:** `/api/health`
   - **Plan:** Free
4. Do **not** add a persistent disk on the Free plan (Free services have no
   disk; the backend runs its in-memory session store instead — see below).
5. Add environment variables (see table below):
   - `NODE_ENV=production`
   - `PORT=10000`
   - `AI_PROVIDER=mock`
   - `AI_SESSION_LIMIT=10`
   - `AI_GLOBAL_LIMIT=30`
   - `GEMINI_MODEL=gemini-3.5-flash-lite`
   - `GEMINI_EMBEDDING_MODEL=gemini-embedding-001`
   - `GEMINI_API_KEY` — set only if using live Gemini mode (keep secret)
   - `ALLOWED_ORIGINS` — comma-separated list, e.g. `https://your-app.vercel.app`
6. Click **"Create Web Service"**
7. Note the Render URL (e.g. `https://nexora-api.onrender.com`)

### Important: Render Free storage is temporary

Render's Free tier has **no persistent disk** and an ephemeral filesystem.
With `DATA_DIR` and `COURSE_STORE_PATH` unset (the default in `render.yaml`),
the backend keeps course/session state in an **in-memory store**:

- Uploads, analyzed courses, approved plans, diagnostics, lessons, and
  progress work normally while the instance is running (including across
  browser refreshes — state is keyed by the browser session ID).
- **All course/session data is lost on every restart, redeployment, or
  Free-tier spin-down.** Students must re-upload their course afterwards.
- Because no disk path is configured, course analysis never attempts to
  create `/var/data` (doing so on Free throws
  `EACCES: permission denied, mkdir '/var/data'`).

If you previously deployed with `/var/data` variables set, **delete
`DATA_DIR` and `COURSE_STORE_PATH` from the Render dashboard Environment
settings** (and remove any disk) — editing `render.yaml` alone does not
unset variables already saved in the dashboard, and leaving them keeps the
`EACCES` crash.

For durable storage, upgrade to a **paid Render service** with a persistent
disk mounted at `/var/data`, then set `DATA_DIR=/var/data` and
`COURSE_STORE_PATH=/var/data/courseStore.json` in the dashboard.

## Step 2: Deploy frontend to Vercel

### Prerequisites
- Vercel account connected to GitHub
- Render backend URL from Step 1

### Steps

1. In the Vercel dashboard, click **"Add New"** → **"Project"**
2. Import the `Shravan2307/Nexora` GitHub repository
3. Configure the project:
   - **Framework preset:** Vite
   - **Build command:** `npm run build`
   - **Output directory:** `dist`
   - **Install command:** `npm install`
   - **Development command:** `npm run dev`
4. Add environment variable:
   - `VITE_API_BASE_URL` = `https://your-render-api.onrender.com`
   - Do NOT add `GEMINI_API_KEY` or any server-side secrets
5. Click **"Deploy"**
6. Note the Vercel URL (e.g. `https://nexora.vercel.app`)

## Step 3: Configure CORS

After both services are deployed, add the Vercel frontend URL to the backend's `ALLOWED_ORIGINS` environment variable in the Render dashboard:

```
ALLOWED_ORIGINS=https://nexora.vercel.app
```

Multiple origins can be comma-separated:
```
ALLOWED_ORIGINS=https://nexora.vercel.app,https://nexora-git-main.vercel.app
```

Redeploy the backend after changing `ALLOWED_ORIGINS`.

## Step 4: Verify deployment

1. Open the Vercel frontend URL in a browser
2. The health indicator should show **Mock backend (no live AI)**
3. Upload a `.txt` or `.md` course file
4. Complete the upload → analyze → approve plan → diagnostic flow
5. Verify data persists after refreshing the browser (same running instance;
   on Render Free it will **not** survive a restart/redeploy — see above)

## Environment variable reference

### Backend (Render dashboard)

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `NODE_ENV` | Yes | — | Set to `production` |
| `PORT` | Yes | `10000` | Render-provided port |
| `DATA_DIR` | No | (unset) | Paid plans only: persistent storage mount path (e.g. `/var/data`). Leave unset on Render Free. |
| `COURSE_STORE_PATH` | No | (empty = in-memory) | Paid plans only: session store file path (e.g. `/var/data/courseStore.json`). Leave unset on Render Free. |
| `AI_PROVIDER` | No | `mock` | `mock` or `gemini` |
| `AI_SESSION_LIMIT` | No | `10` | Max requests per session |
| `AI_GLOBAL_LIMIT` | No | `30` | Max global requests |
| `GEMINI_MODEL` | No | `gemini-3.5-flash-lite` | Gemini generation model |
| `GEMINI_EMBEDDING_MODEL` | No | `gemini-embedding-001` | Gemini embedding model |
| `GEMINI_API_KEY` | No | (empty) | Server-only, for live Gemini mode |
| `ALLOWED_ORIGINS` | No | (all origins) | Comma-separated CORS origins |

### Frontend (Vercel dashboard)

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `VITE_API_BASE_URL` | Yes | (empty) | Deployed Render backend URL |

## Troubleshooting

| Symptom | Likely cause | Fix |
|---------|-------------|-----|
| Frontend shows "Backend unavailable" | `VITE_API_BASE_URL` not set or wrong | Set in Vercel dashboard, redeploy frontend |
| CORS error in browser console | `ALLOWED_ORIGINS` missing frontend URL | Add Vercel URL to Render `ALLOWED_ORIGINS`, redeploy backend |
| Data lost after restart/redeploy | Render Free uses an in-memory, temporary store | Expected on Free; upgrade to a paid plan with persistent disk at `/var/data` for durable storage |
| `EACCES: permission denied, mkdir '/var/data'` in backend logs | `DATA_DIR`/`COURSE_STORE_PATH` still set in the Render dashboard on a Free service (no disk to write to) | Delete both variables (and any disk) in the dashboard on Free, or upgrade to paid + persistent disk |
| Health check fails | Backend not starting | Check Render logs; ensure `NODE_ENV=production` and `PORT` are set |
| Live Gemini returns 503 | `GEMINI_API_KEY` not set | Set in Render dashboard, or use `AI_PROVIDER=mock` |

## Security notes

- Authentication is not implemented.
- `GEMINI_API_KEY` must never be added to `VITE_` variables or the frontend.
- Data is stored in a file-backed JSON store only when `COURSE_STORE_PATH` is configured (paid Render disk); on Render Free it is kept in memory and lost on restart/redeployment.
- Session isolation is by `x-session-id` header only.
