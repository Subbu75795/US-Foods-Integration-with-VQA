# IT Support Copilot & VQA Live Workspace Integration

Native enterprise integration between **Microsoft Teams IT Support Copilot** and the **VQA (Voice & Quality Assurance) Live Workspace** (`http://localhost:5173/frontend_vqa_live/`).

---

## 🏗️ Architecture

```
┌────────────────────────────────────────────────────────┐
│  Microsoft Teams Desktop / Web App                     │
│  IT Support Copilot Personal Tab                       │
│  • Modern Segoe UI Fluent Design                       │
│  • Intelligent Hardware & Network Diagnostics          │
│  • One-Click "Transfer to VQA Live Agent"              │
│  • Auto-resolution message on VQA End Conversation     │
└──────────────────────────┬─────────────────────────────┘
                           │ (Live Sync via Ngrok / HTTPS Tunnel)
                           ▼
┌────────────────────────────────────────────────────────┐
│  Teams-VQA Bridge Server (Port 3002)                   │
│  • Automatic permanent tunnel connection               │
│  • SQLite persistent storage: `teams_copilot.db`       │
│  • Graph API Chat endpoints: `/v1.0/chats/...`         │
│  • Bidirectional CQA API: `/api/cqa/requests/...`      │
│  • Forwarded diagnostic context preservation           │
└──────────────────────────┬─────────────────────────────┘
                           │ (Real-time Live Agent Chat)
                           ▼
┌────────────────────────────────────────────────────────┐
│  VQA Quality Assurance Workspace (Port 5173)           │
│  • Incoming Live Transfer Banner rings                 │
│  • Full Copilot diagnostic transcript visible to agent │
│  • Live two-way text communication                     │
│  • Real-time Acoustic & Sentiment QA Analysis          │
│  • "End Conversation" triggers clean chat closure      │
└────────────────────────────────────────────────────────┘
```

---

## 🚀 Quick Start for Any User / Developer

### 1. Install Dependencies
```bash
npm install
cd TeamsVQA && npm install && cd ..
```

### 2. Configuration (`TeamsVQA/.env`)
Ensure `TeamsVQA/.env` contains your tunnel configuration:
```env
TEAMS_USER_EMAIL=sai.m@LWPCOE.com
TEAMS_USER_NAME=sai.m
TEAMS_USER_DISPLAY_NAME=sai m
TEAMS_USER_ORG=LWPCOE

API_PORT=3002
VITE_VQA_DASHBOARD_URL=http://localhost:5173

# Permanent Tunnel Configuration (optional)
AUTO_CLOUDFLARE=true
DEVTUNNEL_ID=<generated-by-npm-run-teams:permanent-tunnel>

# Microsoft Graph 1:1 Teams Chat
GRAPH_TENANT_ID=<your-entra-tenant-id>
GRAPH_CLIENT_ID=<your-entra-client-id>
GRAPH_CLIENT_SECRET=<your-entra-client-secret>
GRAPH_REDIRECT_URI=http://localhost:3002/api/auth/callback
```

### 3. Run the Services
* **Start Teams Bridge Server & Tunnel**:
  ```bash
  npm run teams
  ```
* **Lock a Permanent Dev Tunnel URL (optional, once)**:
  ```bash
  npm run teams:permanent-tunnel
  ```
* **Start VQA Dashboard**:
  ```bash
  npm run start
  ```
  Open `http://localhost:5173/frontend_vqa_live/`

---

## Microsoft Teams App Package
Run `node TeamsVQA/scripts/pack-usfoods.mjs <public-url>` (automatically triggered when the tunnel comes online) to generate `US-Foods-IT-Help.zip`, then upload it in Microsoft Teams under **Apps -> Manage your apps -> Upload a custom app**.
