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

## Quick Start After Cloning

### 1. Clone & Configure Environment Files
```bash
git clone -b USF_VQA https://github.com/Kodeeswaran-27/myLivaUpdatedUI.git
cd myLivaUpdatedUI
```

Copy each `.env.example` to `.env` and fill in your tenant/API keys (never commit `.env` files):
- `.env.example` -> `.env`
- `backend copy/.env.example` -> `backend copy/.env`
- `TeamsVQA/.env.example` -> `TeamsVQA/.env`

### 2. One-Click Setup & Launch (Windows)
Run `run.bat` to install dependencies (Node + Python venv + Electron), build the frontend, and start all four services (`5989`, `4545`, `3002`, `5173`):
```cmd
run.bat
```

Or start just the Teams Bridge + VQA Frontend after setup:
```cmd
start_teams.bat
```

### 3. Permanent Static Teams Tunnel URL (Optional One-Time Setup)
By default `TeamsVQA` runs a detached Cloudflare tunnel (`TeamsVQA/scripts/tunnel-manager.mjs`) that survives Node restarts while the PC stays on. To lock a **permanent static URL** (`*.devtunnels.ms`) that never changes across laptop reboots:
```cmd
npm run teams:permanent-tunnel
```
Then upload the generated `US-Foods-IT-Help.zip` once in Microsoft Teams.

---

## Core Workflows Included
- **VQA Voice & Audio Streaming:** `backend copy/app.py` (`5989`) pairs with `audio-streamer-app` (`4545`) for real-time audio streaming, live transcription, and sentiment graphs.
- **US Foods Teams Channel (`ACT FAST IT HELP`):** Employees post IT queries directly in Teams -> ServiceNow incident created (`INC...`) -> First-Come First-Served call/queue alert in VQA -> opens in CQA.
- **1:1 Microsoft Teams Chat <-> CQA Sync:** Signing into VQA with an authorized Microsoft account automatically connects the Microsoft Graph chat bridge so CQA messages and employee replies sync bi-directionally in Microsoft Teams 1:1 Chat, including resolution confirmation on End Conversation.
- **Post-Chat Quality Analysis:** Evaluates closed CQA sessions across 44 QA parameters with one-click `<TICKET_ID>.xlsx` report export and interactive Excel Sheet View.
