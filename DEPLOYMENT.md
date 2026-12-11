# Nexora — Deployment Guide

This guide covers deploying Nexora to Render (backend) and Vercel (frontend).

## Architecture overview

```
┌─────────────┐      HTTPS/CORS      ┌──────────────┐
│   Vercel    │ ───────────────────> │   Render     │
│  Frontend   │   VITE_API_BASE_URL  │   Backend    │
│  (React)    │      /api/*          │  (Node.js)   │
└─────────────┘                      └──────┬────────┘
                                           │
                              ┌────────────▼────────────┐
                              │   /var/data (disk)      │
                              │  courseStore.json       │
                              │  (file-backed JSON)     │
                              └─────────────────────────┘
```

## Step 1: Deploy backend to Render

### Prerequisites
- GitHub account with the Nexora repository connected to Render
- Render account (Starter plan or higher for persistent disk)

### Steps

1. In the Render dashboard, click **"New +"** → **"Web Service"**
2. Connect the `Shravan2307/Nexora` GitHub repository
3. Configure the service:
   - **Runtime:** Node
   - **Build command:** `npm install`
   - **Start command:** `NODE_ENV=production node server/aiProxy.mjs`
   - **Health check path:** `/api/health`
   - **Plan:** Starter (required for persistent disk)
4. Add a persistent disk:
   - **Disk name:** `nexora-data`
   - **Mount path:** `/var/data`
   - **Size:** 1 GB
5. Add environment variables (see table below):
   - `NODE_ENV=production`
   - `PORT=10000`
   - `DATA_DIR=/var/data`
   - `COURSE_STORE_PATH=/var/data/courseStore.json`
   - `AI_PROVIDER=mock`
   - `AI_SESSION_LIMIT=10`
   - `AI_GLOBAL_LIMIT=30`
   - `GEMINI_MODEL=gemini-3.5-flash-lite`
   - `GEMINI_EMBEDDING_MODEL=gemini-embedding-001`
   - `GEMINI_API_KEY` — set only if using live Gemini mode (keep secret)
   - `ALLOWED_ORIGINS` — comma-separated list, e.g. `https://your-app.vercel.app`
6. Click **"Create Web Service"**
7. Note the Render URL (e.g. `https://nexora-api.onrender.com`)

### Important: Persistent disk

Render's free tier uses an ephemeral filesystem. Any data written to `/var/data` will be lost on redeploy. For durable course session storage, you must use a **paid Render service** with a persistent disk mounted at `/var/data`.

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
5. Verify data persists after refreshing the browser

## Environment variable reference

### Backend (Render dashboard)

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `NODE_ENV` | Yes | — | Set to `production` |
| `PORT` | Yes | `10000` | Render-provided port |
| `DATA_DIR` | Yes | `server/data` | Persistent storage mount path |
| `COURSE_STORE_PATH` | No | `/var/data/courseStore.json` | Session store file path |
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
| Data lost after redeploy | Using Render free tier (ephemeral disk) | Upgrade to paid plan with persistent disk at `/var/data` |
| Health check fails | Backend not starting | Check Render logs; ensure `NODE_ENV=production` and `PORT` are set |
| Live Gemini returns 503 | `GEMINI_API_KEY` not set | Set in Render dashboard, or use `AI_PROVIDER=mock` |

## Security notes

- Authentication is not implemented.
- `GEMINI_API_KEY` must never be added to `VITE_` variables or the frontend.
- All data is stored in a file-backed JSON store under `DATA_DIR`.
- Session isolation is by `x-session-id` header only.
