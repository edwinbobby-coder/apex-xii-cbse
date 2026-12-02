# Deploying APEX XII to the Public Web

APEX XII is pre-configured for multi-user public web hosting (`PUBLIC_MODE=true`):
- Every student's profile, bookmarks, scores, notes, timer logs, and uploaded PDFs stay private in their own browser (`localStorage` + `IndexedDB`).
- Students can also use **Export/Restore Backup (.json)** or a **Private Sync Key** to move their info across devices.
- Official CBSE Question Papers (`2,099` items) and 4-language YouTube Video Classes (`249` classes) load immediately from `data/catalog.json` and `data/videos-cache.json`.

---

## Option 1: Deploy Free on Render (Recommended — includes `render.yaml`)
1. Push `C:\Users\edwin\.gemini\antigravity\scratch\cbse-class12-hub` to a GitHub repository.
2. Go to [render.com](https://render.com) → **New +** → **Blueprint** → select your GitHub repo.
3. Render automatically reads `render.yaml` + `Dockerfile` and gives you a live `https://apex-xii-cbse-arena.onrender.com` URL for all students.

## Option 2: Deploy on Railway
1. Install the **Railway** plugin (or connect your GitHub repo on [railway.app](https://railway.app)).
2. Railway detects `Dockerfile` (or `npm start`) and automatically exposes a public `https://*.up.railway.app` URL.

## Option 3: Instant Temporary Public Link from Your PC
If you want to share directly from your Windows PC right now:
1. Install Cloudflare Tunnel (`winget install Cloudflare.cloudflared`).
2. Run:
   ```bash
   cloudflared tunnel --url http://127.0.0.1:3012
   ```
   Cloudflare prints a live `https://*.trycloudflare.com` link you can share with any student immediately.
