# US Foods VQA & Microsoft Teams Integration (`USF_VQA`)

Complete end-to-end workspace integrating **Wipro Live Workspace (VQA & CQA)**, **Wipro Desktop Audio Streamer**, **Real ServiceNow Incidents**, **Post-Chat Quality Analysis (.xlsx)**, and the **US Foods ACT FAST IT HELP Microsoft Teams Channel & 1:1 Teams Chat Bridge**.

---

## Architecture & Ports

| Service | Directory | Port | Purpose |
| :--- | :--- | :--- | :--- |
| **VQA / CQA Frontend** | `src/` | `5173` | Agent Live Workspace dashboard (`/frontend_vqa_live/`) |
| **VQA Python Backend** | `backend copy/` | `5989` | Voice/sentiment analysis, Audio Streamer Socket.IO server (`5989`), STT & AI insights |
| **Wipro Audio Streamer** | `audio-streamer-app/` | `4545` | Desktop Electron audio capture & playback (`http://localhost:4545` -> `http://localhost:5989`) |
| **Teams VQA Bridge** | `TeamsVQA/` | `3002` | US Foods Teams Channel (`ACT FAST IT HELP`), ServiceNow ticket sync, CQA audit `.xlsx`, Microsoft Graph 1:1 Teams Chat, and managed public tunnel |

---

## Quick Start After Cloning (For New Users)

### 1. Clone & Configure Environment Files
```bash
git clone https://github.com/Subbu75795/US-Foods-Integration-with-VQA.git
cd US-Foods-Integration-with-VQA
```

Copy each `.env.example` to `.env` and fill in your tenant/API keys (never commit `.env` files):
- `.env.example` -> `.env`
- `backend copy/.env.example` -> `backend copy/.env`
- `TeamsVQA/.env.example` -> `TeamsVQA/.env`

### 2. Install Dependencies
```bash
npm install
npm --prefix TeamsVQA install
```

### 3. One-Time Permanent Teams Tunnel Setup (Per PC — Sign In With Microsoft Account Once)
Creates your own permanent Microsoft Dev Tunnel URL (`https://<id>-3002.<region>.devtunnels.ms`), saves `DEVTUNNEL_ID` and `LOCK_TEAMS_ZIP=true` in `TeamsVQA/.env`, and builds your permanent `US-Foods-IT-Help.zip` once so you never need to re-upload `.zip` after restarts:
```bash
npm run teams:permanent-tunnel
```
Upload the generated `US-Foods-IT-Help.zip` once in Microsoft Teams (`Apps -> Manage your apps -> Upload a custom app`).

*(Optional Cloud Hosting: Deploy `TeamsVQA/` via `render.yaml` or Azure App Service and lock one shared URL with `npm run teams:lock-zip -- https://your-permanent-url`.)*

### 4. Activate & Run the Application
Start the complete VQA workspace (Python Backend `5989` + Wipro Audio Streamer `4545` + VQA UI `5173`):
```bash
./run.bat
```

Activate the US Foods Teams bridge server (`port 3002` + your permanent tunnel):
```bash
node TeamsVQA/server.mjs
# or:
npm run teams
```

---

## Core Workflows Included
- **VQA Voice & Audio Streaming:** `backend copy/app.py` (`5989`) pairs with `audio-streamer-app` (`4545`) for real-time audio streaming, live transcription, and sentiment graphs.
- **US Foods Teams Channel (`ACT FAST IT HELP`):** Employees post IT queries directly in Teams -> ServiceNow incident created (`INC...`) -> First-Come First-Served call/queue alert in VQA (supports multiple simultaneous calls in `Live Call Queue`) -> opens in CQA.
- **CQA Corporate Chat Shortcuts:** Type `/` or exact commands in the CQA chat box (`/gm`, `/ga`, `/ge`, `/greet`, `/wait`, `/resolved`) or click the shortcut pills to auto-expand full corporate responses.
- **1:1 Microsoft Teams Chat <-> CQA Sync:** Click **Connect Teams 1:1** in VQA (or open `http://localhost:3002/api/auth/login` once) using an authorized `@lwpcoe.com` account to store the Graph `access_token` + `refresh_token`. On request accept, VQA opens the 1:1 Teams chat automatically and refreshes tokens 5 minutes before expiry (with a 30-second auto-accept confirmation banner fallback) without interrupting active chats.
- **Multi-Call Queue & Accept/Decline:** Multiple posts in `ACT FAST IT HELP` enter the FIFO `Live Call Queue`; agents can accept or decline from the top capsule, left `Tickets` panel, or right `Live Call Queue` panel (including switching to the queue while inside CQA).
- **Post-Chat Quality Analysis:** Evaluates closed CQA sessions across 44 QA parameters with one-click `<TICKET_ID>.xlsx` report export and interactive Excel Sheet View.
