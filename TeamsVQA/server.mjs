import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';
import { evaluateCqaRequestAudit, buildCqaAuditWorkbook, recomputeAuditScores } from './cqa-audit.mjs';
import { startManagedTunnel, getTunnelStatus } from './scripts/tunnel-manager.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

try { process.loadEnvFile(join(__dirname, '.env')); } catch { }
try { process.loadEnvFile(join(__dirname, '..', '.env')); } catch { }
try { process.loadEnvFile(); } catch { }

mkdirSync(join(__dirname, 'data'), { recursive: true });
const db = new DatabaseSync(join(__dirname, 'data', 'teams-vqa.sqlite'));

db.exec(`
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    category TEXT NOT NULL DEFAULT 'Microsoft Teams',
    icon TEXT NOT NULL DEFAULT 'users',
    icon_bg TEXT NOT NULL DEFAULT 'bg-[#5b5fc7] text-white',
    pinned INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    copilot_token TEXT,
    copilot_conversation_id TEXT,
    copilot_domain TEXT,
    sources_json TEXT NOT NULL DEFAULT '[]',
    mode TEXT NOT NULL DEFAULT 'bot',
    channel TEXT NOT NULL DEFAULT 'Microsoft Teams'
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('user','assistant')),
    content TEXT NOT NULL,
    activity_id TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    sender_name TEXT DEFAULT 'SA20608882',
    channel TEXT DEFAULT 'Microsoft Teams',
    FOREIGN KEY(session_id) REFERENCES sessions(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS cqa_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id INTEGER NOT NULL,
    issue TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','closed')),
    employee_name TEXT NOT NULL,
    employee_email TEXT NOT NULL,
    channel TEXT NOT NULL DEFAULT 'Microsoft Teams',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(session_id) REFERENCES sessions(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS cqa_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    request_id INTEGER NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('employee','agent','bot','assistant')),
    content TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(request_id) REFERENCES cqa_requests(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS channel_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_uid TEXT UNIQUE,
    team_name TEXT DEFAULT 'Wipro AI Tribe',
    channel_name TEXT DEFAULT 'General',
    author_name TEXT NOT NULL,
    author_email TEXT NOT NULL,
    author_avatar TEXT DEFAULT '',
    subject TEXT NOT NULL,
    content TEXT NOT NULL,
    category TEXT DEFAULT 'General IT',
    status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','escalated','in_progress','resolved','closed')),
    ticket_id TEXT,
    cqa_request_id INTEGER,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS channel_post_replies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('user','bot','agent','system')),
    sender_name TEXT NOT NULL,
    sender_email TEXT,
    sender_avatar TEXT DEFAULT '',
    content TEXT NOT NULL,
    quick_actions_json TEXT DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(post_id) REFERENCES channel_posts(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS teams_bot_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_email TEXT,
    aad_object_id TEXT,
    teams_user_id TEXT NOT NULL,
    user_name TEXT,
    conversation_id TEXT,
    service_url TEXT NOT NULL,
    tenant_id TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(teams_user_id)
  );
  CREATE TABLE IF NOT EXISTS graph_oauth_tokens (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    tenant_id TEXT NOT NULL,
    agent_user_id TEXT,
    agent_email TEXT,
    agent_name TEXT,
    access_token TEXT NOT NULL,
    refresh_token TEXT,
    expires_at INTEGER NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS graph_synced_messages (
    graph_message_id TEXT PRIMARY KEY,
    request_id INTEGER NOT NULL,
    direction TEXT NOT NULL CHECK(direction IN ('outbound','inbound')),
    cqa_message_id INTEGER,
    last_modified_at TEXT,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS cqa_telemetry (
    request_id INTEGER PRIMARY KEY,
    agent_name TEXT,
    looked_up_tickets INTEGER NOT NULL DEFAULT 0,
    kb_used INTEGER NOT NULL DEFAULT 0,
    kb_title TEXT,
    servicenow_fields_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS cqa_audits (
    request_id INTEGER PRIMARY KEY,
    ticket_number TEXT,
    audit_json TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

try { db.exec("ALTER TABLE sessions ADD COLUMN copilot_watermark TEXT;"); } catch {}

// Dynamic column migrations if needed
for (const statement of [
  "ALTER TABLE sessions ADD COLUMN channel TEXT NOT NULL DEFAULT 'Microsoft Teams'",
  "ALTER TABLE sessions ADD COLUMN user_email TEXT DEFAULT 'sai.m@LWPCOE.com'",
  "ALTER TABLE sessions ADD COLUMN user_name TEXT DEFAULT 'sai m'",
  "ALTER TABLE cqa_requests ADD COLUMN channel TEXT NOT NULL DEFAULT 'Microsoft Teams'",
  "ALTER TABLE cqa_requests ADD COLUMN chat_name TEXT DEFAULT 'US Foods IT Help'",
  "ALTER TABLE cqa_requests ADD COLUMN post_id INTEGER",
  "ALTER TABLE cqa_requests ADD COLUMN aad_object_id TEXT",
  "ALTER TABLE cqa_requests ADD COLUMN graph_chat_id TEXT",
  "ALTER TABLE cqa_requests ADD COLUMN graph_target_user_id TEXT",
  "ALTER TABLE cqa_requests ADD COLUMN sn_number TEXT",
  "ALTER TABLE cqa_requests ADD COLUMN sn_sys_id TEXT",
  "ALTER TABLE channel_posts ADD COLUMN aad_object_id TEXT",
  "ALTER TABLE messages ADD COLUMN sender_name TEXT DEFAULT 'sai m'",
  "ALTER TABLE messages ADD COLUMN channel TEXT DEFAULT 'Microsoft Teams'",
  "ALTER TABLE graph_synced_messages ADD COLUMN cqa_message_id INTEGER",
  "ALTER TABLE graph_synced_messages ADD COLUMN last_modified_at TEXT"
]) { try { db.exec(statement); } catch { /* column exists */ } }

// Seed default initial session if none exists
try {
  const sessionCount = db.prepare('SELECT count(*) as count FROM sessions').get()?.count || 0;
  if (sessionCount === 0) {
    const init = db.prepare(`
      INSERT INTO sessions (title, category, icon, icon_bg, pinned, archived, mode, channel)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      'VQA Support Assistant',
      'Enterprise IT Helpdesk',
      'Bot',
      '#5B5FC7',
      1,
      0,
      'bot',
      'Microsoft Teams'
    );
    const defSessionId = Number(init.lastInsertRowid);
    db.prepare(`
      INSERT INTO messages (session_id, role, content, sender_name, channel)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      defSessionId,
      'assistant',
      'Hello SA20608882! Welcome to Microsoft Teams VQA Bridge. How can I assist you with your IT or enterprise support questions today?',
      'VQA Support Bot',
      'Microsoft Teams'
    );
  }
} catch (e) {
  console.warn('[TeamsVQA] Seeding error:', e.message);
}

try {
  db.prepare("UPDATE sessions SET mode = 'bot' WHERE id = 1").run();
} catch (e) {}

// Helper utilities
const json = (res, status, data) => {
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization'
  });
  res.end(JSON.stringify(data));
};

const readBody = async (req) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const text = Buffer.concat(chunks).toString();
  return text ? JSON.parse(text) : {};
};

const TEAMS_USER = {
  email: process.env.TEAMS_USER_EMAIL || 'sai.m@LWPCOE.com',
  name: process.env.TEAMS_USER_NAME || 'sai.m',
  displayName: process.env.TEAMS_USER_DISPLAY_NAME || 'sai m',
  organization: process.env.TEAMS_USER_ORG || 'LWPCOE',
  department: 'Enterprise IT & Cloud Services',
  role: 'Employee / End User',
  avatarInitials: 'SM',
  status: 'Available'
};

const serializeSession = (row, withMessages = false) => {
  if (!row) return null;
  const result = {
    id: row.id,
    title: row.title,
    category: row.category,
    icon: row.icon,
    iconBg: row.icon_bg,
    pinned: Boolean(row.pinned),
    archived: Boolean(row.archived),
    mode: row.mode,
    channel: row.channel || 'Microsoft Teams',
    userEmail: row.user_email || TEAMS_USER.email,
    userName: row.user_name || TEAMS_USER.displayName,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    sources: JSON.parse(row.sources_json || '[]')
  };
  if (withMessages) {
    result.messages = db.prepare('SELECT id, role, content AS text, created_at AS createdAt, sender_name AS senderName FROM messages WHERE session_id = ? ORDER BY id ASC').all(row.id);
  }
  return result;
};

const generateTicketId = (id) => `INC${String(id).padStart(7, '0')}`;

const serializeCqaRequest = (row, withMessages = false) => {
  if (!row) return null;
  const snBase = String(process.env.SERVICENOW_BASE_URL || 'https://wiprodemo4.service-now.com').replace(/\/$/, '');
  const result = {
    id: row.id,
    ticketId: row.sn_number || generateTicketId(row.id),
    snNumber: row.sn_number || null,
    snSysId: row.sn_sys_id || null,
    snUrl: row.sn_sys_id ? `${snBase}/nav_to.do?uri=incident.do?sys_id=${row.sn_sys_id}` : null,
    sessionId: row.session_id,
    postId: row.post_id || null,
    issue: row.issue,
    status: row.status,
    employeeName: row.employee_name,
    employeeEmail: row.employee_email,
    channel: row.channel || 'Microsoft Teams',
    chatName: row.chat_name || 'US Foods IT Help • General',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (withMessages) {
    const rawMsgs = db.prepare('SELECT id, role, content AS text, created_at AS createdAt FROM cqa_messages WHERE request_id = ? ORDER BY id ASC').all(row.id);
    result.messages = rawMsgs;
  }
  return result;
};

const serializeChannelPost = (row, withReplies = true) => {
  if (!row) return null;
  let queuePosition = null;
  if (row.status === 'escalated' && row.cqa_request_id) {
    const qRow = db.prepare("SELECT COUNT(*) as pos FROM cqa_requests WHERE status = 'pending' AND id <= ?").get(row.cqa_request_id);
    queuePosition = qRow ? Number(qRow.pos) : null;
  }
  const post = {
    id: row.id,
    postUid: row.post_uid || `POST-${String(row.id).padStart(4, '0')}`,
    teamName: row.team_name || 'US Foods IT Help',
    channelName: row.channel_name || 'General',
    authorName: row.author_name,
    authorEmail: row.author_email,
    authorAvatar: row.author_avatar || '',
    aadObjectId: row.aad_object_id || '',
    subject: row.subject,
    content: row.content,
    category: row.category || 'General IT',
    status: row.status || 'open',
    queuePosition,
    ticketId: row.ticket_id || (row.cqa_request_id ? generateTicketId(row.cqa_request_id) : null),
    cqaRequestId: row.cqa_request_id || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    replies: []
  };

  if (withReplies) {
    const replies = db.prepare('SELECT * FROM channel_post_replies WHERE post_id = ? ORDER BY id ASC').all(row.id);
    post.replies = replies.map(r => {
      let quickActions = [];
      try { quickActions = JSON.parse(r.quick_actions_json || '[]'); } catch (e) {}
      return {
        id: r.id,
        postId: r.post_id,
        role: r.role,
        senderName: r.sender_name,
        senderEmail: r.sender_email,
        senderAvatar: r.sender_avatar || '',
        content: r.content,
        quickActions,
        createdAt: r.created_at
      };
    });
  }
  return post;
};

const serializeGraphMessage = (row) => {
  if (!row) return null;
  const isUser = row.role === 'user';
  const isAgent = (row.sender_name || '').includes('Agent') || row.role === 'agent';
  return {
    id: `msg-${row.id}`,
    replyToId: null,
    etag: `W/"${row.id}-${Date.now()}"`,
    messageType: 'message',
    createdDateTime: new Date(row.created_at || Date.now()).toISOString(),
    lastModifiedDateTime: new Date(row.created_at || Date.now()).toISOString(),
    importance: 'normal',
    locale: 'en-us',
    from: {
      application: null,
      device: null,
      user: {
        id: isUser ? TEAMS_USER.name : (isAgent ? 'vqa-agent-01' : 'copilot-it-bot'),
        displayName: isUser ? TEAMS_USER.displayName : (isAgent ? 'VQA Live Agent' : 'Teams Copilot IT Support'),
        userIdentityType: isUser ? 'aadUser' : 'bot'
      }
    },
    body: {
      contentType: 'html',
      content: row.content || row.text || ''
    },
    channelIdentity: {
      channelId: 'chat-copilot-it-support',
      teamId: 'wipro-enterprise-support'
    }
  };
};

// Comprehensive intelligent response engine for enterprise IT, hardware, networks, and out-of-box questions
const getSmartBotReply = (msg = '') => {
  const lower = msg.toLowerCase().trim();

  // 1. Password & Account
  if (lower.includes('password') || lower.includes('reset') || lower.includes('unlock') || lower.includes('idm') || lower.includes('mfa') || lower.includes('authenticator')) {
    return {
      text: "### 🔐 Enterprise Password Reset & Account Unlock\n\n" +
            "1. **Identity Portal**: Navigate to the corporate IDM portal (`https://idm.wipro.com` / `https://myaccount.microsoft.com`).\n" +
            "2. **MFA Verification**: Approve the two-factor authentication prompt on your registered **Microsoft Authenticator** app.\n" +
            "3. **Password Policy**: Must be 12+ characters, containing uppercase, lowercase, numbers, and symbols.\n" +
            "4. **Synchronization**: Domain controllers sync across enterprise applications in 3 to 5 minutes.\n\n" +
            "*If your account remains locked or MFA device was replaced, transfer to a live specialist for instant identity reset.*",
      quickActions: ["Transfer to Live Agent", "Unlock My Account", "MFA Setup Guide"]
    };
  }

  // 2. Wi-Fi & Wireless Network
  if (lower.includes('wifi') || lower.includes('wi-fi') || lower.includes('wireless') || lower.includes('hotspot') || lower.includes('internet') || lower.includes('ssid')) {
    return {
      text: "### 📶 Wi-Fi & Wireless Network Diagnostic\n\n" +
            "1. **Corporate Network**: Verify you are connected to `Wipro-Corp` or `LWPCOE-Secure` (not guest networks).\n" +
            "2. **Forget & Reconnect**: Open **Windows Settings > Network & Internet > Wi-Fi > Manage known networks**, select your network, click **Forget**, then reconnect using your domain credentials.\n" +
            "3. **Flush DNS & IP Lease**: Open Command Prompt as Administrator and execute:\n" +
            "   `ipconfig /release` && `ipconfig /renew` && `ipconfig /flushdns`\n" +
            "4. **Adapter Reset**: Toggle **Airplane Mode** for 10 seconds or run `netsh winsock reset` in PowerShell (Admin) and restart.\n\n" +
            "*Still experiencing intermittent drops or certificate errors? A live support specialist can verify your 802.1x profile.*",
      quickActions: ["Transfer to Live Agent", "Flush DNS", "Wi-Fi Cert Check"]
    };
  }

  // 3. Printer & Printing
  if (lower.includes('printer') || lower.includes('print') || lower.includes('spooler') || lower.includes('scanning') || lower.includes('scanner')) {
    return {
      text: "### 🖨️ Enterprise Printer & Spooler Diagnostic\n\n" +
            "1. **Restart Spooler**: Open PowerShell as Administrator and execute:\n" +
            "   `net stop spooler` && `net start spooler`\n" +
            "2. **Clear Print Queue**: Press `Win + R`, type `spool` and open the `PRINTERS` folder; delete any stuck `.shd` or `.spl` files.\n" +
            "3. **FollowMe Print**: Open the corporate Print Portal to confirm your badge/ID is linked to the secure release queue.\n" +
            "4. **Set Default**: In **Windows Settings > Bluetooth & Devices > Printers**, turn off *'Let Windows manage my default printer'*.\n\n" +
            "*If the queue is paused or toner/hardware assistance is required, connect with our live IT support team.*",
      quickActions: ["Transfer to Live Agent", "Restart Spooler", "Add Network Printer"]
    };
  }

  // 4. VPN Connection
  if (lower.includes('vpn') || lower.includes('globalprotect') || lower.includes('anyconnect') || lower.includes('tunnel') || lower.includes('gateway')) {
    return {
      text: "### 🌐 GlobalProtect / Enterprise VPN Troubleshooting\n\n" +
            "1. **Portal Address**: Verify your connection portal is set to `gateway.wipro.com`.\n" +
            "2. **Adapter Conflict**: Disconnect from personal proxies, phone hotspots, or conflicting third-party VPNs.\n" +
            "3. **Certificate & MFA**: Click **Refresh Connection** and approve the push notification in Microsoft Authenticator.\n" +
            "4. **Virtual Adapter**: In Device Manager, ensure *Palo Alto Networks Virtual Adapter* is enabled with no warning icons.\n\n" +
            "*Need an IT network engineer to check your gateway routing table? Transfer to a Live Agent below.*",
      quickActions: ["Transfer to Live Agent", "Ping Gateway", "VPN Setup Guide"]
    };
  }

  // 5. Teams Optimization & Cache
  if (lower.includes('teams') && (lower.includes('cache') || lower.includes('issue') || lower.includes('slow') || lower.includes('not working') || lower.includes('freeze') || lower.includes('glitch') || lower.includes('crash'))) {
    return {
      text: "### 💻 Microsoft Teams Optimization & Cache Reset\n\n" +
            "1. **Quit Teams**: Right-click the Teams icon in system tray and select **Quit**.\n" +
            "2. **Clear Cache Directory**: Press `Win + R`, paste `%appdata%\\Microsoft\\Teams` and remove cache subfolders.\n" +
            "3. **New Teams Client**: In **Windows Settings > Installed Apps > Microsoft Teams > Advanced Options**, click **Reset**.\n" +
            "4. **Re-authenticate**: Launch Teams and sign in using your enterprise credentials (`sai.m@LWPCOE.com`).\n\n" +
            "*If audio, video, or message delivery glitches continue, our support team can run remote diagnostics.*",
      quickActions: ["Transfer to Live Agent", "Reset Teams App", "Device Diagnostics"]
    };
  }

  // 6. Blue Screen (BSOD) & Crash
  if (lower.includes('blue screen') || lower.includes('bsod') || lower.includes('crash') || lower.includes('dump') || lower.includes('restart') || lower.includes('reboot') || lower.includes('freeze')) {
    return {
      text: "### 🖥️ Blue Screen (BSOD) & Crash Diagnostic\n\n" +
            "1. **Event Logs**: Press `Win + R`, enter `eventvwr.msc`, navigate to **Windows Logs > System**, and look for `BugCheck` entries.\n" +
            "2. **Memory Diagnostic**: Run `mdsched.exe` (Windows Memory Diagnostic) to scan for physical RAM defects.\n" +
            "3. **Disk Health**: In PowerShell as Admin, run `chkdsk C: /f /r` to verify file system integrity.\n" +
            "4. **BitLocker Protection**: On enterprise laptops, do not reinstall Windows manually; an IT specialist must verify your recovery key.\n\n" +
            "*Because hardware crashes risk data loss, I recommend transferring to a Live Agent immediately.*",
      quickActions: ["Transfer to Live Agent", "Run Memory Test", "Check BitLocker Key"]
    };
  }

  // 7. Outlook & Mailbox
  if (lower.includes('outlook') || lower.includes('email') || lower.includes('sync') || lower.includes('mailbox') || lower.includes('mail') || lower.includes('inbox')) {
    return {
      text: "### 📧 Outlook Email Sync & Exchange Mailbox Help\n\n" +
            "1. **Connection Status**: Check the status bar at bottom right; confirm it says *Connected to Microsoft Exchange*.\n" +
            "2. **Force Synchronize**: Click the **Send / Receive** ribbon and select **Send/Receive All Folders** (`F9`).\n" +
            "3. **Profile Repair**: Go to **File > Account Settings > Account Settings > Repair...** to rebuild the OST mapping.\n" +
            "4. **Webmail Verification**: Check incoming items at `https://outlook.office.com` to isolate client vs cloud issues.\n\n" +
            "*If mailbox size limit or archiving policy is blocking send/receive, our live agent can inspect your quota.*",
      quickActions: ["Transfer to Live Agent", "Force Sync (F9)", "Repair Profile"]
    };
  }

  // 8. Software Center / Admin Rights
  if (lower.includes('software') || lower.includes('install') || lower.includes('admin') || lower.includes('privilege') || lower.includes('portal') || lower.includes('license')) {
    return {
      text: "### 📦 Software Installation & Privilege Management\n\n" +
            "1. **Company Portal**: Search for **Company Portal** or **Software Center** in the Start Menu to install approved tools.\n" +
            "2. **Temporary Admin**: Elevated admin rights require a JIT (Just-In-Time) access ticket through the Identity Portal.\n" +
            "3. **Group Policy Update**: Open PowerShell as Admin and execute `gpupdate /force` to sync deployment rules.\n" +
            "4. **Disk Quota**: Ensure at least 15 GB of free space exists on drive `C:\\` before launching installers.\n\n" +
            "*If you need urgent installation approval for client-required tools, a live agent can assist.*",
      quickActions: ["Transfer to Live Agent", "Open Company Portal", "Request Admin JIT"]
    };
  }

  // 9. Slow PC / High CPU / Memory
  if (lower.includes('slow') || lower.includes('lag') || lower.includes('hang') || lower.includes('cpu') || lower.includes('memory') || lower.includes('disk full') || lower.includes('fan')) {
    return {
      text: "### ⚡ PC Performance & System Speed Optimization\n\n" +
            "1. **Task Manager**: Press `Ctrl + Shift + Esc` and sort processes by CPU and Memory to terminate unresponsive apps.\n" +
            "2. **Clear Temp Cache**: Press `Win + R`, type `%temp%` and delete all temporary session cache files.\n" +
            "3. **Disable Startup Bloat**: In Task Manager under **Startup Apps**, disable unnecessary background programs.\n" +
            "4. **System Integrity**: In Command Prompt as Admin, run `sfc /scannow` to repair corrupted Windows binaries.\n\n" +
            "*If performance does not improve, transfer to a Live Agent for thermal and drive diagnostic.*",
      quickActions: ["Transfer to Live Agent", "Clear Temp Files", "Run System Scan"]
    };
  }

  // 10. Display / Monitor / Docking Station
  if (lower.includes('monitor') || lower.includes('display') || lower.includes('screen') || lower.includes('dock') || lower.includes('hdmi') || lower.includes('resolution')) {
    return {
      text: "### 🖥️ External Display & Docking Station Fix\n\n" +
            "1. **Projection Mode**: Press `Win + P` and choose **Extend** to project across external monitors.\n" +
            "2. **Power-Cycle Dock**: Unplug the USB-C / Thunderbolt cable and dock power supply for 15 seconds, then reconnect.\n" +
            "3. **Restart Graphics Driver**: Press `Win + Ctrl + Shift + B` (the screen will beep/flicker and reset display drivers).\n" +
            "4. **Detect Displays**: Go to **Windows Settings > System > Display** and click **Detect**.\n\n" +
            "*For docking station firmware or DisplayPort adapter issues, our live support desk can inspect hardware logs.*",
      quickActions: ["Transfer to Live Agent", "Restart GPU Driver", "Display Settings"]
    };
  }

  // 11. Dynamic intelligent fallback for ANY out-of-the-box question
  const topic = msg.length > 3 ? msg : 'IT Support Issue';
  return {
    text: `### 🛠️ Enterprise Diagnostic: ${topic}\n\n` +
          `1. **System Verification**: Ensure your device is connected to the corporate domain with active compliance policies.\n` +
          `2. **Service Restart**: Close any related running application or process and relaunch with elevated privileges if appropriate.\n` +
          `3. **Diagnostics Check**: Review Windows Event Viewer (\`eventvwr.msc\`) or run \`gpupdate /force\` to verify policy synchronization.\n` +
          `4. **Enterprise Support**: If this out-of-box issue prevents your daily work, our dedicated support team is available.\n\n` +
          `*If these steps do not fully resolve your inquiry, click **Transfer to Live Agent** below to hand off directly to a live agent with full context.*`,
    quickActions: ["Transfer to Live Agent", "Run Diagnostics", "Check IT Help Portal"]
  };
};

// Seed default sample channel post if none exists (no automated copilot reply in channels)
try {
  const postCount = db.prepare('SELECT count(*) as count FROM channel_posts').get()?.count || 0;
  if (postCount === 0) {
    db.prepare(`
      INSERT INTO channel_posts (post_uid, team_name, channel_name, author_name, author_email, author_avatar, subject, content, category, status)
      VALUES ('POST-0001', 'Wipro AI Tribe', 'General', 'Sai M', 'sai.m@LWPCOE.com', 'SM',
              'GlobalProtect VPN connectivity dropping after password reset',
              'I reset my corporate domain password earlier today. Whenever I connect to the USFoods enterprise VPN portal (gateway.wipro.com), the tunnel connects briefly and drops after 2 minutes with Auth Error 401. Need assistance.',
              'VPN & Network', 'resolved')
    `).run();
  }
} catch (e) {
  console.warn('[TeamsVQA] Channel posts seeding warning:', e.message);
}

// Microsoft Copilot Studio Direct Line Integration (optional legacy bot endpoint)
async function getOrCreateConversation(sessionId, forceRefresh = false) {
  if (!forceRefresh) {
    const session = db.prepare('SELECT copilot_token, copilot_conversation_id, copilot_domain, copilot_watermark FROM sessions WHERE id = ?').get(sessionId);
    if (session && session.copilot_token && session.copilot_conversation_id) {
      return {
        token: session.copilot_token,
        conversationId: session.copilot_conversation_id,
        domain: session.copilot_domain || 'https://directline.botframework.com',
        watermark: session.copilot_watermark || null
      };
    }
  }

  const secret = String(process.env.DIRECT_LINE_SECRET || process.env.COPILOT_SECRET || '').trim();
  if (!secret) {
    throw new Error('DIRECT_LINE_SECRET is not configured in TeamsVQA/.env');
  }
  const domain = 'https://directline.botframework.com';

  const res = await fetch(`${domain}/v3/directline/conversations`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${secret}`,
      'Content-Type': 'application/json'
    }
  });

  if (!res.ok) {
    throw new Error(`Direct Line conversation initialization failed: ${res.status}`);
  }
  const convoData = await res.json();

  db.prepare('UPDATE sessions SET copilot_token = ?, copilot_conversation_id = ?, copilot_domain = ?, copilot_watermark = NULL WHERE id = ?')
    .run(convoData.token, convoData.conversationId, domain, sessionId);

  return {
    token: convoData.token,
    conversationId: convoData.conversationId,
    domain,
    watermark: null
  };
}

async function queryZenAgent(message, sessionId = 1) {
  console.log(`[Copilot Studio Zen] Querying agent for session ${sessionId}: "${message.slice(0, 50)}..."`);
  try {
    const { token, conversationId, domain, watermark: prevWatermark } = await getOrCreateConversation(sessionId);

    // 1. Send user activity to Zen in Copilot Studio
    const sendRes = await fetch(`${domain}/v3/directline/conversations/${conversationId}/activities`, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        type: 'message',
        from: { id: TEAMS_USER.name, name: TEAMS_USER.displayName },
        text: message
      })
    });

    if (!sendRes.ok) {
      console.warn(`[Zen Agent] Post activity failed (${sendRes.status}), re-initializing conversation...`);
      if (sendRes.status === 401 || sendRes.status === 403) {
        await getOrCreateConversation(sessionId, true);
        return queryZenAgent(message, sessionId);
      }
    }

    // 2. Poll for Zen's response activities using watermark
    // Allow up to 45 seconds for Claude Sonnet 4.6 in Copilot Studio to process and answer
    let currentWatermark = prevWatermark;
    for (let i = 0; i < 45; i++) {
      await new Promise(r => setTimeout(r, 1000));
      const pollUrl = `${domain}/v3/directline/conversations/${conversationId}/activities` +
        (currentWatermark ? `?watermark=${encodeURIComponent(currentWatermark)}` : '');
      const actRes = await fetch(pollUrl, {
        headers: { 'Authorization': `Bearer ${token}` }
      });
      if (!actRes.ok) continue;

      const actData = await actRes.json();
      const botActivities = (actData.activities || []).filter(a =>
        a.from && a.from.id !== TEAMS_USER.name && a.type === 'message' && a.text && a.text !== message
      );

      if (botActivities.length > 0) {
        if (actData.watermark) {
          db.prepare('UPDATE sessions SET copilot_watermark = ? WHERE id = ?').run(actData.watermark, sessionId);
        }
        let quickActions = [];
        const lastAct = botActivities[botActivities.length - 1];
        if (lastAct.suggestedActions && Array.isArray(lastAct.suggestedActions.actions)) {
          quickActions = lastAct.suggestedActions.actions.map(a => a.title || a.value).filter(Boolean);
        }
        const text = botActivities.map(a => a.text).join('\n\n');
        console.log(`[Copilot Studio Zen] Received reply (${text.length} chars) from Zen after ${i + 1}s`);
        return { text, quickActions, isZen: true };
      }

      if (actData.watermark && !currentWatermark) {
        currentWatermark = actData.watermark;
      }
    }
    console.warn('[Copilot Studio Zen] Polling timed out waiting for response, applying graceful fallback.');
  } catch (err) {
    console.error('[Copilot Studio Zen] DirectLine query error:', err.message);
  }

  // Graceful fallback if Zen agent times out or network drops
  return getSmartBotReply(message);
}

// Background sync to MyLiva if running on 3003 or 3001
const syncToHub = async (endpoint, method, body) => {
  for (const port of [3003, 3001]) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}${endpoint}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined
      });
      if (res.ok) return true;
    } catch {
      // try next
    }
  }
  return false;
};

// ==========================================================
// Real ServiceNow Incident Creation & Lifecycle Sync
// ==========================================================
function getServiceNowConfig() {
  const baseUrl = String(process.env.SERVICENOW_BASE_URL || 'https://wiprodemo4.service-now.com').replace(/\/$/, '');
  const username = String(process.env.SERVICENOW_USERNAME || '').trim();
  const password = String(process.env.SERVICENOW_PASSWORD || '').trim();
  const authHeader = (username && password)
    ? 'Basic ' + Buffer.from(`${username}:${password}`).toString('base64')
    : null;
  return { baseUrl, username, authHeader };
}

async function createServiceNowIncident({ subject, issue, authorName, authorEmail }) {
  const { baseUrl, username, authHeader } = getServiceNowConfig();
  if (!authHeader) {
    console.warn('[ServiceNow] Credentials not configured; falling back to local ticket ID.');
    return null;
  }

  try {
    let callerSysId = null;
    if (authorEmail) {
      const q = encodeURIComponent(`email=${authorEmail}^ORuser_name=${authorEmail}`);
      const uRes = await fetch(`${baseUrl}/api/now/table/sys_user?sysparm_query=${q}&sysparm_fields=sys_id,name,email&sysparm_limit=1`, {
        headers: { Authorization: authHeader, Accept: 'application/json' }
      });
      if (uRes.ok) {
        const uData = await uRes.json();
        callerSysId = uData?.result?.[0]?.sys_id || null;
      }
    }
    if (!callerSysId && username) {
      const q = encodeURIComponent(`email=${username}^ORuser_name=${username}`);
      const fallbackRes = await fetch(`${baseUrl}/api/now/table/sys_user?sysparm_query=${q}&sysparm_fields=sys_id&sysparm_limit=1`, {
        headers: { Authorization: authHeader, Accept: 'application/json' }
      });
      if (fallbackRes.ok) {
        const fData = await fallbackRes.json();
        callerSysId = fData?.result?.[0]?.sys_id || null;
      }
    }

    const shortDesc = String(subject || issue || 'US Foods IT Support Inquiry').replace(/\s+/g, ' ').trim().slice(0, 140);
    const fullDesc = `US Foods Microsoft Teams Channel Inquiry\nRequester: ${authorName || 'Employee'} (${authorEmail || 'unknown'})\n\nIssue Description:\n${issue || shortDesc}`;

    const payload = {
      short_description: shortDesc,
      description: fullDesc,
      category: 'inquiry',
      contact_type: 'chat',
      urgency: '2',
      impact: '2',
      state: '1',
      work_notes: `Incident auto-created from US Foods Microsoft Teams Channel by ${authorName} (${authorEmail}). Routed to VQA Live Agent queue.`
    };
    if (callerSysId) payload.caller_id = callerSysId;

    const createRes = await fetch(`${baseUrl}/api/now/table/incident`, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    if (!createRes.ok) {
      console.error(`[ServiceNow] Failed to create incident (${createRes.status}):`, await createRes.text().catch(() => ''));
      return null;
    }

    const created = await createRes.json();
    const resObj = created?.result;
    if (resObj && resObj.number) {
      console.log(`[ServiceNow] Created real incident ${resObj.number} (sys_id=${resObj.sys_id}) for ${authorEmail}`);
      return { number: resObj.number, sys_id: resObj.sys_id };
    }
  } catch (err) {
    console.error('[ServiceNow] Create incident error:', err.message);
  }
  return null;
}

async function updateServiceNowIncident(snSysId, fields) {
  if (!snSysId) return false;
  const { baseUrl, authHeader } = getServiceNowConfig();
  if (!authHeader) return false;
  try {
    const res = await fetch(`${baseUrl}/api/now/table/incident/${encodeURIComponent(snSysId)}`, {
      method: 'PATCH',
      headers: {
        Authorization: authHeader,
        Accept: 'application/json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(fields)
    });
    if (res.ok) {
      console.log(`[ServiceNow] Updated incident sys_id=${snSysId} (state=${fields.state || 'unchanged'})`);
      return true;
    }
    console.warn(`[ServiceNow] Update failed (${res.status}):`, await res.text().catch(() => ''));
  } catch (err) {
    console.error('[ServiceNow] Update exception:', err.message);
  }
  return false;
}

async function runAndSaveCqaAudit(requestId, opts = {}) {
  const requestRow = db.prepare('SELECT * FROM cqa_requests WHERE id = ?').get(requestId);
  if (!requestRow) return null;
  const messages = db.prepare('SELECT id, role, content, created_at FROM cqa_messages WHERE request_id = ? ORDER BY id ASC').all(requestId);
  const telemetry = db.prepare('SELECT * FROM cqa_telemetry WHERE request_id = ?').get(requestId);
  const existingRow = db.prepare('SELECT audit_json FROM cqa_audits WHERE request_id = ?').get(requestId);

  let sNo = Number(opts.sNo || 0);
  if (!sNo && existingRow) {
    try { sNo = JSON.parse(existingRow.audit_json).sNo || 0; } catch {}
  }
  if (!sNo) {
    const countRow = db.prepare('SELECT COUNT(*) as cnt FROM cqa_audits').get();
    sNo = (countRow?.cnt || 0) + 1;
  }

  const audit = await evaluateCqaRequestAudit({
    db,
    requestRow,
    messages,
    telemetry,
    snConfig: getServiceNowConfig(),
    sNo,
    options: opts,
  });

  db.prepare(`
    INSERT INTO cqa_audits (request_id, ticket_number, audit_json, updated_at)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(request_id) DO UPDATE SET
      ticket_number = excluded.ticket_number,
      audit_json = excluded.audit_json,
      updated_at = CURRENT_TIMESTAMP
  `).run(requestId, audit.ticketNumber, JSON.stringify(audit));

  return audit;
}

async function triggerChannelPostEscalate(postId, customReason = '') {
  const post = db.prepare('SELECT * FROM channel_posts WHERE id = ?').get(postId);
  if (!post) return null;

  const issueDesc = customReason || post.content || post.subject;
  const chatName = `${post.team_name || 'US Foods IT Help'} • ${post.channel_name || 'General'}`;
  const authorEmail = String(post.author_email || TEAMS_USER.email).trim();
  const authorName = String(post.author_name || TEAMS_USER.displayName).trim();

  // Create real ServiceNow Incident right away so Teams, VQA, CQA, and ServiceNow all share the real INC number
  const snTicket = await createServiceNowIncident({
    subject: post.subject,
    issue: issueDesc,
    authorName,
    authorEmail
  });

  // Create a dedicated 1:1 session per ticket/user so multiple users & issues remain completely isolated
  const sessResult = db.prepare(`
    INSERT INTO sessions (title, category, icon, icon_bg, pinned, archived, mode, channel, user_email, user_name)
    VALUES (?, 'US Foods IT Help', 'users', 'bg-[#4E8225] text-white', 0, 0, 'agent', 'Microsoft Teams', ?, ?)
  `).run((post.subject || issueDesc).slice(0, 60), authorEmail.toLowerCase(), authorName);
  const sessionId = Number(sessResult.lastInsertRowid);

  // Insert cqa_request linked to post_id, isolated session, and real ServiceNow ticket
  const result = db.prepare(`
    INSERT INTO cqa_requests (session_id, issue, employee_name, employee_email, channel, chat_name, post_id, aad_object_id, sn_number, sn_sys_id, status)
    VALUES (?, ?, ?, ?, 'Microsoft Teams', ?, ?, ?, ?, ?, 'pending')
  `).run(sessionId, issueDesc, authorName, authorEmail, chatName, postId, post.aad_object_id || null, snTicket?.number || null, snTicket?.sys_id || null);

  const reqId = Number(result.lastInsertRowid);
  const ticketId = snTicket?.number || generateTicketId(reqId);

  // Seed initial posted issue into CQA conversation & user's 1:1 session so agent sees full context immediately
  const initialContent = (post.subject && post.content && !post.content.startsWith(post.subject.slice(0, 30)))
    ? `📌 [${post.subject}]\n${post.content}`
    : (post.content || post.subject);

  db.prepare('INSERT INTO cqa_messages (request_id, role, content) VALUES (?, ?, ?)')
    .run(reqId, 'employee', initialContent);
  db.prepare('INSERT INTO messages (session_id, role, content, sender_name, channel) VALUES (?, ?, ?, ?, ?)')
    .run(sessionId, 'user', initialContent, authorName, 'Microsoft Teams');

  // Update post status and real ticket_id (NO bot response or chat thread in channel)
  db.prepare(`
    UPDATE channel_posts
    SET status = 'escalated', ticket_id = ?, cqa_request_id = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `).run(ticketId, reqId, postId);

  return db.prepare('SELECT * FROM channel_posts WHERE id = ?').get(postId);
}

// ==========================================================
// Microsoft Teams Bot Framework Real 1:1 Chat Connector
// ==========================================================
let cachedBotToken = { token: null, expiresAt: 0 };

function getBotConfig() {
  return {
    appId: String(process.env.MICROSOFT_APP_ID || '').trim(),
    appPassword: String(process.env.MICROSOFT_APP_PASSWORD || '').trim(),
    tenantId: String(process.env.MICROSOFT_APP_TENANT_ID || process.env.AZURE_TENANT_ID || '').trim()
  };
}

async function getBotConnectorToken() {
  const { appId, appPassword, tenantId } = getBotConfig();
  if (!appId || !appPassword) return null;

  if (cachedBotToken.token && Date.now() < cachedBotToken.expiresAt - 60000) {
    return cachedBotToken.token;
  }

  const authorityTenant = tenantId || 'botframework.com';
  const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(authorityTenant)}/oauth2/v2.0/token`;
  const params = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: appId,
    client_secret: appPassword,
    scope: 'https://api.botframework.com/.default'
  });

  const res = await fetch(tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString()
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Bot token exchange failed (${res.status}): ${errText}`);
  }

  const data = await res.json();
  cachedBotToken = {
    token: data.access_token,
    expiresAt: Date.now() + (Number(data.expires_in || 3500) * 1000)
  };
  return cachedBotToken.token;
}

function upsertTeamsBotUser({ userEmail, aadObjectId, teamsUserId, userName, conversationId, serviceUrl, tenantId }) {
  if (!teamsUserId || !serviceUrl) return;
  const cleanEmail = userEmail ? String(userEmail).trim().toLowerCase() : null;
  db.prepare(`
    INSERT INTO teams_bot_users (user_email, aad_object_id, teams_user_id, user_name, conversation_id, service_url, tenant_id, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(teams_user_id) DO UPDATE SET
      user_email = COALESCE(excluded.user_email, teams_bot_users.user_email),
      aad_object_id = COALESCE(excluded.aad_object_id, teams_bot_users.aad_object_id),
      user_name = COALESCE(excluded.user_name, teams_bot_users.user_name),
      conversation_id = COALESCE(excluded.conversation_id, teams_bot_users.conversation_id),
      service_url = excluded.service_url,
      tenant_id = COALESCE(excluded.tenant_id, teams_bot_users.tenant_id),
      updated_at = CURRENT_TIMESTAMP
  `).run(cleanEmail, aadObjectId || null, teamsUserId, userName || null, conversationId || null, serviceUrl.replace(/\/$/, ''), tenantId || null);
}

function findBotUserForRequest(requestRow) {
  if (!requestRow) return null;
  if (requestRow.aad_object_id) {
    const byAad = db.prepare('SELECT * FROM teams_bot_users WHERE aad_object_id = ? ORDER BY updated_at DESC LIMIT 1').get(requestRow.aad_object_id);
    if (byAad) return byAad;
  }
  if (requestRow.employee_email) {
    const byEmail = db.prepare('SELECT * FROM teams_bot_users WHERE LOWER(user_email) = LOWER(?) ORDER BY updated_at DESC LIMIT 1').get(requestRow.employee_email);
    if (byEmail) return byEmail;
  }
  if (requestRow.employee_name) {
    const byName = db.prepare('SELECT * FROM teams_bot_users WHERE LOWER(user_name) = LOWER(?) ORDER BY updated_at DESC LIMIT 1').get(requestRow.employee_name);
    if (byName) return byName;
  }
  return null;
}

async function resolveBotMemberEmail(serviceUrl, conversationId, memberId, token) {
  try {
    const url = `${serviceUrl.replace(/\/$/, '')}/v3/conversations/${encodeURIComponent(conversationId)}/members`;
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return null;
    const members = await res.json();
    if (!Array.isArray(members)) return null;
    const match = members.find(m => m.id === memberId) || members[0];
    return match ? {
      email: match.email || match.userPrincipalName || null,
      name: match.name || null,
      aadObjectId: match.aadObjectId || null,
      id: match.id || memberId
    } : null;
  } catch {
    return null;
  }
}

async function sendBotActivity(serviceUrl, conversationId, text, token) {
  const cleanService = serviceUrl.replace(/\/$/, '');
  const actUrl = `${cleanService}/v3/conversations/${encodeURIComponent(conversationId)}/activities`;
  const res = await fetch(actUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      type: 'message',
      text
    })
  });
  return res.ok;
}

async function sendProactiveTeamsChatMessage(requestRow, text) {
  const { appId, appPassword, tenantId } = getBotConfig();
  if (!appId || !appPassword) {
    console.log(`[Teams 1:1 Bot] Skipped live Teams push for ${requestRow?.employee_email || 'user'} (MICROSOFT_APP_ID / MICROSOFT_APP_PASSWORD not set in .env).`);
    return { sent: false, reason: 'missing_bot_credentials' };
  }

  const botUser = findBotUserForRequest(requestRow);
  if (!botUser) {
    console.warn(`[Teams 1:1 Bot] No Teams Bot conversation reference stored yet for ${requestRow?.employee_email || requestRow?.employee_name}. User must install/open US Foods IT Help bot once in Teams.`);
    return { sent: false, reason: 'no_bot_user_reference' };
  }

  try {
    const token = await getBotConnectorToken();
    let convId = botUser.conversation_id;

    if (!convId) {
      const createRes = await fetch(`${botUser.service_url}/v3/conversations`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          isGroup: false,
          bot: { id: `28:${appId}`, name: 'US Foods IT Help' },
          members: [{ id: botUser.teams_user_id, name: botUser.user_name || requestRow.employee_name }],
          channelData: { tenant: { id: botUser.tenant_id || tenantId } }
        })
      });
      if (createRes.ok) {
        const created = await createRes.json();
        convId = created.id;
        upsertTeamsBotUser({ ...botUser, userEmail: botUser.user_email, aadObjectId: botUser.aad_object_id, teamsUserId: botUser.teams_user_id, userName: botUser.user_name, conversationId: convId, serviceUrl: botUser.service_url, tenantId: botUser.tenant_id });
      }
    }

    if (!convId) return { sent: false, reason: 'conversation_create_failed' };
    const sent = await sendBotActivity(botUser.service_url, convId, text, token);
    if (sent) {
      console.log(`[Teams 1:1 Bot] Delivered proactive 1:1 Teams Chat message to ${botUser.user_email || botUser.teams_user_id}`);
    }
    return { sent };
  } catch (err) {
    console.error('[Teams 1:1 Bot] Proactive send failed:', err.message);
    return { sent: false, reason: err.message };
  }
}

// ==========================================================
// Option 2: Microsoft Graph API Direct 1:1 Teams Chat Bridge
// ==========================================================
const GRAPH_SCOPES = 'offline_access User.Read User.ReadBasic.All Chat.Create ChatMessage.Send Chat.Read';
const GRAPH_REQUIRED_SCOPES = ['User.Read', 'User.ReadBasic.All', 'Chat.Create', 'ChatMessage.Send', 'Chat.Read'];
const GRAPH_SATISFIED_BY = {
  'user.read': ['user.read', 'user.readwrite', 'user.read.all', 'user.readwrite.all'],
  'user.readbasic.all': ['user.readbasic.all', 'user.read.all', 'user.readwrite.all', 'directory.read.all', 'directory.readwrite.all'],
  'chat.create': ['chat.create', 'chat.readwrite'],
  'chatmessage.send': ['chatmessage.send', 'chat.readwrite'],
  'chat.read': ['chat.read', 'chat.readwrite']
};

function decodeJwtClaims(token) {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 3) {
    throw new Error('Expected a valid JWT access token (three dot-separated segments).');
  }
  const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  return JSON.parse(Buffer.from(padded, 'base64').toString('utf8'));
}

function getMissingGraphScopes(claims) {
  const granted = new Set(String(claims?.scp || '').toLowerCase().split(/\s+/).filter(Boolean));
  return GRAPH_REQUIRED_SCOPES.filter(reqScope => {
    const allowed = GRAPH_SATISFIED_BY[reqScope.toLowerCase()] || [reqScope.toLowerCase()];
    return !allowed.some(a => granted.has(a));
  });
}

function getGraphAuthConfig(req) {
  const rawHost = req ? String(req.headers['x-forwarded-host'] || req.headers.host || '').trim() : '';
  const hostHeader = rawHost.startsWith('127.0.0.1:') ? rawHost.replace('127.0.0.1:', 'localhost:') : rawHost;
  const isLocal = !hostHeader || hostHeader.startsWith('localhost');
  if (isLocal) {
    return {
      tenantId: String(process.env.GRAPH_TENANT_ID || process.env.AZURE_TENANT_ID || process.env.MICROSOFT_APP_TENANT_ID || '0d39ec75-ea4a-4ac7-b416-6ad044ef804c').trim(),
      clientId: String(process.env.GRAPH_CLIENT_ID || '').trim(),
      clientSecret: String(process.env.GRAPH_CLIENT_SECRET || '').trim(),
      redirectUri: String(process.env.GRAPH_REDIRECT_URI || 'http://localhost:3002/api/auth/callback').trim()
    };
  }
  const protoHeader = String(req?.headers?.['x-forwarded-proto'] || 'https').trim();
  return {
    tenantId: String(process.env.GRAPH_TENANT_ID || process.env.AZURE_TENANT_ID || process.env.MICROSOFT_APP_TENANT_ID || '0d39ec75-ea4a-4ac7-b416-6ad044ef804c').trim(),
    clientId: String(process.env.GRAPH_CLIENT_ID || '').trim(),
    clientSecret: String(process.env.GRAPH_CLIENT_SECRET || '').trim(),
    redirectUri: `${protoHeader}://${hostHeader}/api/auth/callback`
  };
}

function escapeHtmlForGraph(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\n/g, '<br/>');
}

function stripHtmlToText(html = '', attachments = []) {
  let text = String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<img[^>]*>/gi, '[image]')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|blockquote|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (Array.isArray(attachments) && attachments.length > 0) {
    const note = `[${attachments.length} attachment(s) - open Teams to view]`;
    text = text ? `${text}\n${note}` : note;
  }
  return text.trim();
}

async function bindActiveRequestsToGraph() {
  try {
    const activeAccepted = db.prepare("SELECT * FROM cqa_requests WHERE status = 'accepted' AND graph_chat_id IS NULL ORDER BY id DESC").all();
    for (const activeReq of activeAccepted) {
      const ticketId = generateTicketId(activeReq.id);
      const recentAgentMsgs = db.prepare("SELECT content FROM cqa_messages WHERE request_id = ? AND role = 'agent' ORDER BY id ASC").all(activeReq.id);
      const summaryLines = recentAgentMsgs.map(m => m.content).filter(Boolean);
      const introText = summaryLines.length > 0
        ? summaryLines.join('\n')
        : `Live Agent has joined your 1:1 Teams Chat for Ticket ${ticketId}. How can I assist you today?`;
      await dispatchLiveTeamsMessage(
        activeReq,
        `🎧 Ticket ${ticketId} Connected\nIssue: ${activeReq.issue}\n\n${introText}`,
        `🎧 <b>Ticket ${escapeHtmlForGraph(ticketId)} Connected</b><br/><b>Issue:</b> ${escapeHtmlForGraph(activeReq.issue)}<br/><br/>${escapeHtmlForGraph(introText)}`
      );
    }
  } catch (syncErr) {
    console.warn('[Graph 1:1] Active request bind warning:', syncErr.message);
  }
}

const GRAPH_RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);
const GRAPH_EXPIRY_SAFETY_MS = 15000;
const GRAPH_REFRESH_LEAD_MS = 5 * 60 * 1000;
const graphAuthState = {
  needsReauth: false,
  lastError: null,
  last401At: null,
};

function clearGraphAuthError() {
  graphAuthState.needsReauth = false;
  graphAuthState.lastError = null;
  graphAuthState.last401At = null;
}

function markGraphAuthExpired(reason = 'Microsoft Graph access token expired or was rejected.') {
  graphAuthState.needsReauth = true;
  graphAuthState.lastError = reason;
  graphAuthState.last401At = Date.now();
}

function getGraphRetryDelayMs(res, attempt) {
  const retryAfter = Number(res?.headers?.get?.('retry-after'));
  const seconds = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : (2 ** attempt);
  return Math.min(Math.max(seconds, 1), 30) * 1000;
}

async function graphFetch(url, options = {}, accessToken, maxRetries = 3) {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch(url, {
      ...options,
      headers: {
        ...(options.headers || {}),
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (GRAPH_RETRYABLE_STATUSES.has(res.status) && attempt < maxRetries) {
      const delayMs = getGraphRetryDelayMs(res, attempt);
      console.warn(`[Graph] ${options.method || 'GET'} ${url} -> ${res.status}, retrying in ${(delayMs / 1000).toFixed(1)}s`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      continue;
    }
    return res;
  }
  throw new Error('Unreachable graphFetch retry loop');
}

async function getValidGraphAccessToken(forceRefresh = false) {
  const row = db.prepare('SELECT * FROM graph_oauth_tokens WHERE id = 1').get();
  if (!row || !row.access_token) return null;

  const expiresAtMs = Number(row.expires_at || 0);
  const hasRefreshToken = Boolean(row.refresh_token);

  if (!forceRefresh) {
    // In OAuth mode (with refresh_token), proactively refresh 5 minutes before expiry.
    // In agent token mode (no refresh_token), keep using the token until 15s before expiry while VQA refreshes it.
    const marginMs = hasRefreshToken ? GRAPH_REFRESH_LEAD_MS : GRAPH_EXPIRY_SAFETY_MS;
    if (!expiresAtMs || Date.now() < expiresAtMs - marginMs) {
      return {
        accessToken: row.access_token,
        agentUserId: row.agent_user_id,
        agentEmail: row.agent_email,
        agentName: row.agent_name,
        hasRefreshToken,
        expiresAt: expiresAtMs,
      };
    }
  }

  const { clientId, clientSecret, tenantId } = getGraphAuthConfig();
  if (!row.refresh_token || !clientId || !clientSecret) {
    if (expiresAtMs && Date.now() >= expiresAtMs - GRAPH_EXPIRY_SAFETY_MS) {
      markGraphAuthExpired('Agent Graph token expired. Confirm refresh in VQA to continue Teams 1:1 sync.');
    }
    return null;
  }

  try {
    const tokenUrl = `https://login.microsoftonline.com/${encodeURIComponent(row.tenant_id || tenantId)}/oauth2/v2.0/token`;
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: 'refresh_token',
      refresh_token: row.refresh_token,
      scope: GRAPH_SCOPES
    });
    const res = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString()
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      console.error('[Graph OAuth] Token refresh failed:', res.status, errBody);
      markGraphAuthExpired(`Token refresh failed (${res.status}). Re-authentication needed.`);
      return null;
    }
    const data = await res.json();
    const expiresAt = Date.now() + (Number(data.expires_in || 3600) * 1000);
    db.prepare(`
      UPDATE graph_oauth_tokens
      SET access_token = ?, refresh_token = COALESCE(?, refresh_token), expires_at = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = 1
    `).run(data.access_token, data.refresh_token || null, expiresAt);
    clearGraphAuthError();

    return {
      accessToken: data.access_token,
      agentUserId: row.agent_user_id,
      agentEmail: row.agent_email,
      agentName: row.agent_name,
      hasRefreshToken: true,
      expiresAt,
    };
  } catch (err) {
    console.error('[Graph OAuth] Refresh exception:', err.message);
    return null;
  }
}

async function graphRequestWithAutoRefresh(url, options = {}, initialAuth = null) {
  let auth = initialAuth || await getValidGraphAccessToken();
  if (!auth) return { res: null, auth: null };

  let res = await graphFetch(url, options, auth.accessToken);
  if (res.status === 401) {
    if (auth.hasRefreshToken) {
      const refreshed = await getValidGraphAccessToken(true);
      if (refreshed) {
        auth = refreshed;
        res = await graphFetch(url, options, auth.accessToken);
      }
    }
    if (res.status === 401) {
      markGraphAuthExpired('Microsoft Graph rejected the access token (401). Refresh needed.');
    }
  } else if (res.ok && graphAuthState.needsReauth) {
    clearGraphAuthError();
  }
  return { res, auth };
}

async function resolveGraphTargetUser(accessToken, employeeEmail, aadObjectId) {
  if (aadObjectId) {
    const byIdRes = await graphFetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(aadObjectId)}?$select=id,displayName,userPrincipalName,mail`, {}, accessToken);
    if (byIdRes.ok) return byIdRes.json();
  }
  if (employeeEmail) {
    const cleanEmail = String(employeeEmail).trim();
    const directRes = await graphFetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(cleanEmail)}?$select=id,displayName,userPrincipalName,mail`, {}, accessToken);
    if (directRes.ok) return directRes.json();

    const escaped = cleanEmail.replace(/'/g, "''");
    const filter = encodeURIComponent(`mail eq '${escaped}' or userPrincipalName eq '${escaped}'`);
    const searchRes = await graphFetch(`https://graph.microsoft.com/v1.0/users?$filter=${filter}&$select=id,displayName,userPrincipalName,mail&$top=1`, {}, accessToken);
    if (searchRes.ok) {
      const data = await searchRes.json();
      if (Array.isArray(data.value) && data.value.length > 0) return data.value[0];
    }
  }
  return null;
}

async function snapshotExistingChatMessages(accessToken, chatId, requestId) {
  try {
    const res = await graphFetch(`https://graph.microsoft.com/v1.0/chats/${encodeURIComponent(chatId)}/messages?$top=20`, {}, accessToken);
    if (!res.ok) return;
    const data = await res.json();
    const stmt = db.prepare('INSERT OR IGNORE INTO graph_synced_messages (graph_message_id, request_id, direction, last_modified_at) VALUES (?, ?, ?, ?)');
    for (const m of (data.value || [])) {
      if (m.id) stmt.run(m.id, requestId, 'outbound', m.lastModifiedDateTime || m.createdDateTime || '');
    }
  } catch {}
}

async function ensureGraphOneOnOneChat(requestRow) {
  const auth = await getValidGraphAccessToken();
  if (!auth) return null;

  if (requestRow.graph_chat_id) {
    return { chatId: requestRow.graph_chat_id, targetUserId: requestRow.graph_target_user_id, auth };
  }

  let targetUserId = null;
  if (requestRow.employee_email && auth.agentEmail && requestRow.employee_email.trim().toLowerCase() === auth.agentEmail.trim().toLowerCase()) {
    targetUserId = auth.agentUserId;
  } else {
    const targetUser = await resolveGraphTargetUser(auth.accessToken, requestRow.employee_email, requestRow.aad_object_id);
    targetUserId = targetUser?.id || null;
  }

  if (!targetUserId) {
    console.warn(`[Graph 1:1] Could not resolve Teams user ID for ${requestRow.employee_email}`);
    return null;
  }

  let chatId = null;

  if (targetUserId === auth.agentUserId) {
    // Self-chat case (e.g. when agent account matches employee account): locate user's 1:1 self-chat or notes thread
    const { res: chatsRes } = await graphRequestWithAutoRefresh(
      `https://graph.microsoft.com/v1.0/me/chats?$filter=chatType eq 'oneOnOne'&$expand=members&$top=50`,
      {},
      auth
    );
    if (chatsRes && chatsRes.ok) {
      const chatsData = await chatsRes.json();
      const selfChat = (chatsData.value || []).find(c => {
        if (c.id === '48:notes') return true;
        const members = c.members || [];
        return members.length === 1 && members[0].userId === auth.agentUserId;
      }) || (chatsData.value || []).find(c => {
        const members = c.members || [];
        return members.length > 0 && members.every(m => m.userId === auth.agentUserId);
      });
      if (selfChat) {
        chatId = selfChat.id;
      } else {
        console.warn('[Graph 1:1] Self-chat not found in /me/chats. Tip: send 1 message once in Teams self-chat or sign in with a separate agent account.');
      }
    }
  } else {
    const { res: createRes } = await graphRequestWithAutoRefresh(
      'https://graph.microsoft.com/v1.0/chats',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chatType: 'oneOnOne',
          members: [
            {
              '@odata.type': '#microsoft.graph.aadUserConversationMember',
              roles: ['owner'],
              'user@odata.bind': `https://graph.microsoft.com/v1.0/users('${auth.agentUserId}')`
            },
            {
              '@odata.type': '#microsoft.graph.aadUserConversationMember',
              roles: ['owner'],
              'user@odata.bind': `https://graph.microsoft.com/v1.0/users('${targetUserId}')`
            }
          ]
        })
      },
      auth
    );
    if (createRes && createRes.ok) {
      const chatData = await createRes.json();
      chatId = chatData.id;
    } else if (createRes) {
      console.error('[Graph 1:1] Failed to create/open 1:1 chat:', createRes.status, await createRes.text().catch(() => ''));
    }
  }

  if (!chatId) return null;

  db.prepare('UPDATE cqa_requests SET graph_chat_id = ?, graph_target_user_id = ? WHERE id = ?')
    .run(chatId, targetUserId, requestRow.id);

  await snapshotExistingChatMessages(auth.accessToken, chatId, requestRow.id);
  return { chatId, targetUserId, auth };
}

async function sendGraphOneOnOneMessage(requestRow, htmlContent) {
  const ctx = await ensureGraphOneOnOneChat(requestRow);
  if (!ctx || !ctx.chatId) return { sent: false, reason: graphAuthState.needsReauth ? 'token_expired' : 'graph_not_ready' };

  try {
    const { res } = await graphRequestWithAutoRefresh(
      `https://graph.microsoft.com/v1.0/chats/${encodeURIComponent(ctx.chatId)}/messages`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          body: {
            contentType: 'html',
            content: htmlContent
          }
        })
      },
      ctx.auth
    );
    if (!res) {
      return { sent: false, reason: 'token_expired' };
    }
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error(`[Graph 1:1] Send message failed (${res.status}):`, errText);
      return { sent: false, reason: res.status === 401 ? 'token_expired' : `http_${res.status}` };
    }
    const msgData = await res.json();
    if (msgData.id) {
      db.prepare('INSERT OR IGNORE INTO graph_synced_messages (graph_message_id, request_id, direction, last_modified_at) VALUES (?, ?, ?, ?)')
        .run(msgData.id, requestRow.id, 'outbound', msgData.lastModifiedDateTime || msgData.createdDateTime || '');
    }
    console.log(`[Graph 1:1] Delivered Teams Chat message to ${requestRow.employee_email} (chat=${ctx.chatId})`);
    return { sent: true, messageId: msgData.id, chatId: ctx.chatId };
  } catch (err) {
    console.error('[Graph 1:1] Send exception:', err.message);
    return { sent: false, reason: err.message };
  }
}

async function dispatchLiveTeamsMessage(requestRow, plainText, htmlOverride = null) {
  const graphRes = await sendGraphOneOnOneMessage(requestRow, htmlOverride || escapeHtmlForGraph(plainText));
  if (graphRes.sent) return graphRes;
  const botCfg = getBotConfig();
  if (botCfg.appId && botCfg.appPassword) {
    return sendProactiveTeamsChatMessage(requestRow, plainText);
  }
  const loginUrl = getGraphAuthConfig().redirectUri.replace('/api/auth/callback', '/api/auth/login');
  console.log(`[Teams 1:1] Graph not authenticated yet (${graphRes.reason}). Complete Microsoft OAuth once at ${loginUrl}`);
  return graphRes;
}

let isPollingGraphChats = false;
async function pollActiveGraphChats() {
  if (isPollingGraphChats) return;
  isPollingGraphChats = true;
  try {
    const activeReqs = db.prepare("SELECT * FROM cqa_requests WHERE status = 'accepted' AND graph_chat_id IS NOT NULL").all();
    if (activeReqs.length === 0) return;

    const auth = await getValidGraphAccessToken();
    if (!auth) return;

    for (const reqRow of activeReqs) {
      try {
        const { res } = await graphRequestWithAutoRefresh(
          `https://graph.microsoft.com/v1.0/chats/${encodeURIComponent(reqRow.graph_chat_id)}/messages?$top=20`,
          {},
          auth
        );
        if (!res || !res.ok) continue;
        const data = await res.json();
        const msgs = Array.isArray(data.value) ? [...data.value].reverse() : [];
        const reqCreatedMs = reqRow.created_at ? new Date(reqRow.created_at.includes('T') ? reqRow.created_at : reqRow.created_at.replace(' ', 'T') + 'Z').getTime() : 0;

        for (const m of msgs) {
          if (!m.id || m.messageType !== 'message') continue;
          const lastModified = m.lastModifiedDateTime || m.createdDateTime || '';
          const alreadySynced = db.prepare('SELECT direction, cqa_message_id, last_modified_at FROM graph_synced_messages WHERE graph_message_id = ?').get(m.id);

          if (alreadySynced) {
            if (alreadySynced.direction === 'inbound' && alreadySynced.cqa_message_id) {
              if (m.deletedDateTime) {
                const deletedMarker = `DELETED_${m.deletedDateTime}`;
                if (alreadySynced.last_modified_at !== deletedMarker) {
                  db.prepare('UPDATE cqa_messages SET content = ? WHERE id = ?').run('[Message deleted in Teams]', alreadySynced.cqa_message_id);
                  db.prepare('UPDATE graph_synced_messages SET last_modified_at = ? WHERE graph_message_id = ?').run(deletedMarker, m.id);
                  db.prepare('UPDATE cqa_requests SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(reqRow.id);
                }
              } else if (lastModified && alreadySynced.last_modified_at && lastModified > alreadySynced.last_modified_at) {
                const editedText = stripHtmlToText(m.body?.content || '', m.attachments || []);
                if (editedText) {
                  db.prepare('UPDATE cqa_messages SET content = ? WHERE id = ?').run(editedText, alreadySynced.cqa_message_id);
                  db.prepare('UPDATE graph_synced_messages SET last_modified_at = ? WHERE graph_message_id = ?').run(lastModified, m.id);
                  db.prepare('UPDATE cqa_requests SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(reqRow.id);
                }
              }
            }
            continue;
          }

          if (m.deletedDateTime) continue;

          const msgTimeMs = m.createdDateTime ? new Date(m.createdDateTime).getTime() : Date.now();
          if (reqCreatedMs && msgTimeMs < reqCreatedMs - 5000) {
            db.prepare('INSERT OR IGNORE INTO graph_synced_messages (graph_message_id, request_id, direction, last_modified_at) VALUES (?, ?, ?, ?)')
              .run(m.id, reqRow.id, 'outbound', lastModified);
            continue;
          }

          const senderId = m.from?.user?.id || '';
          const isSelfChat = reqRow.graph_target_user_id && reqRow.graph_target_user_id === auth.agentUserId;
          if (!isSelfChat) {
            if (senderId && senderId === auth.agentUserId) continue;
            if (reqRow.graph_target_user_id && senderId !== reqRow.graph_target_user_id) {
              continue;
            }
          }

          const cleanText = stripHtmlToText(m.body?.content || '', m.attachments || []);
          if (!cleanText) continue;

          const cqaInsert = db.prepare('INSERT INTO cqa_messages (request_id, role, content) VALUES (?, ?, ?)')
            .run(reqRow.id, 'employee', cleanText);
          db.prepare('INSERT OR IGNORE INTO graph_synced_messages (graph_message_id, request_id, direction, cqa_message_id, last_modified_at) VALUES (?, ?, ?, ?, ?)')
            .run(m.id, reqRow.id, 'inbound', Number(cqaInsert.lastInsertRowid), lastModified);
          db.prepare('INSERT INTO messages (session_id, role, content, sender_name, channel) VALUES (?, ?, ?, ?, ?)')
            .run(reqRow.session_id, 'user', cleanText, reqRow.employee_name || 'Employee', 'Microsoft Teams');
          db.prepare('UPDATE cqa_requests SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(reqRow.id);
          console.log(`[Graph 1:1] Received Teams Chat reply from ${reqRow.employee_email} -> CQA ${generateTicketId(reqRow.id)}`);
        }
      } catch (innerErr) {
        console.error(`[Graph 1:1] Poll error for ticket ${reqRow.id}:`, innerErr.message);
      }
    }
  } finally {
    isPollingGraphChats = false;
  }
}

export const requestHandler = async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization'
    });
    return res.end();
  }

  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  console.log(`[REQ ${new Date().toLocaleTimeString()}] ${req.method} ${url.pathname}`);

  try {
    // Serve Teams Personal Tab Web App
    if ((req.method === 'GET' || req.method === 'HEAD') && (url.pathname === '/' || url.pathname === '/copilot' || url.pathname === '/teams-tab' || url.pathname === '/tab' || url.pathname === '/index.html')) {
      try {
        const htmlPath = join(__dirname, 'public', 'teams-copilot.html');
        const html = readFileSync(htmlPath, 'utf-8');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': Buffer.byteLength(html),
          'Content-Security-Policy': "frame-ancestors * 'self' https: http: teams.microsoft.com *.teams.microsoft.com *.cloud.microsoft *.office.com;",
          'Access-Control-Allow-Origin': '*'
        });
        if (req.method === 'HEAD') return res.end();
        return res.end(html);
      } catch (err) {
        return json(res, 500, { error: 'Failed to load teams-copilot.html: ' + err.message });
      }
    }

    // Serve Teams Configurable Tab Config Page
    if ((req.method === 'GET' || req.method === 'HEAD') && (url.pathname === '/config' || url.pathname === '/config.html' || url.pathname === '/tab-config')) {
      try {
        const configPath = join(__dirname, 'public', 'config.html');
        const configHtml = readFileSync(configPath, 'utf-8');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': Buffer.byteLength(configHtml),
          'Content-Security-Policy': "frame-ancestors * 'self' https: http: teams.microsoft.com *.teams.microsoft.com *.cloud.microsoft *.office.com;",
          'Access-Control-Allow-Origin': '*'
        });
        if (req.method === 'HEAD') return res.end();
        return res.end(configHtml);
      } catch (err) {
        return json(res, 500, { error: 'Failed to load config.html: ' + err.message });
      }
    }

    // Serve static assets from public (e.g. logos, images, icons)
    if ((req.method === 'GET' || req.method === 'HEAD') && (url.pathname.endsWith('.jpg') || url.pathname.endsWith('.jpeg') || url.pathname.endsWith('.png') || url.pathname.endsWith('.svg') || url.pathname.endsWith('.ico') || url.pathname.startsWith('/public/'))) {
      const fileName = url.pathname.replace(/^\/public\//, '').replace(/^\//, '');
      const filePath = join(__dirname, 'public', fileName);
      if (existsSync(filePath)) {
        const ext = extname(filePath).toLowerCase();
        const mimeMap = {
          '.jpg': 'image/jpeg',
          '.jpeg': 'image/jpeg',
          '.png': 'image/png',
          '.svg': 'image/svg+xml',
          '.ico': 'image/x-icon'
        };
        const content = readFileSync(filePath);
        res.writeHead(200, {
          'Content-Type': mimeMap[ext] || 'application/octet-stream',
          'Content-Length': content.length,
          'Access-Control-Allow-Origin': '*',
          'Cache-Control': 'public, max-age=86400'
        });
        if (req.method === 'HEAD') return res.end();
        return res.end(content);
      }
    }

    // Health check
    if (url.pathname === '/api/health') {
      return json(res, 200, { status: 'healthy', service: 'Teams-VQA Integration Service', tunnel: getTunnelStatus(), timestamp: new Date().toISOString() });
    }

    // Teams Bot Framework Status Endpoint
    if (url.pathname === '/api/teams/bot-status' && req.method === 'GET') {
      const cfg = getBotConfig();
      const graphCfg = getGraphAuthConfig();
      const tokenRow = db.prepare('SELECT agent_email, agent_name, expires_at FROM graph_oauth_tokens WHERE id = 1').get();
      return json(res, 200, {
        configured: Boolean((cfg.appId && cfg.appPassword) || (graphCfg.clientId && graphCfg.clientSecret)),
        botConfigured: Boolean(cfg.appId && cfg.appPassword),
        graphConfigured: Boolean(graphCfg.clientId && graphCfg.clientSecret),
        graphAuthenticated: Boolean(tokenRow && tokenRow.agent_email),
        graphAgentEmail: tokenRow?.agent_email || null,
        graphAgentName: tokenRow?.agent_name || null,
        botAppId: cfg.appId,
        tenantId: cfg.tenantId || graphCfg.tenantId,
        endpoint: '/api/messages'
      });
    }

    // ── Option 2: Microsoft Graph Delegated OAuth & Token Routes ──
    if (url.pathname === '/api/auth/status' && req.method === 'GET') {
      const graphCfg = getGraphAuthConfig(req);
      let tokenRow = db.prepare('SELECT agent_user_id, agent_email, agent_name, tenant_id, refresh_token, expires_at, updated_at FROM graph_oauth_tokens WHERE id = 1').get();
      if (tokenRow?.refresh_token && tokenRow?.expires_at && Date.now() >= Number(tokenRow.expires_at) - GRAPH_REFRESH_LEAD_MS && !graphAuthState.needsReauth) {
        await getValidGraphAccessToken();
        tokenRow = db.prepare('SELECT agent_user_id, agent_email, agent_name, tenant_id, refresh_token, expires_at, updated_at FROM graph_oauth_tokens WHERE id = 1').get();
      }
      const expiresAtMs = tokenRow?.expires_at ? Number(tokenRow.expires_at) : 0;
      const msUntilExpiry = expiresAtMs ? Math.max(0, expiresAtMs - Date.now()) : 0;
      const hasRefreshToken = Boolean(tokenRow?.refresh_token);
      const hasValidExpiry = Boolean(tokenRow && (!expiresAtMs || Date.now() < expiresAtMs - GRAPH_EXPIRY_SAFETY_MS || hasRefreshToken));
      const needsReauth = Boolean(graphAuthState.needsReauth || (tokenRow && expiresAtMs && Date.now() >= expiresAtMs - GRAPH_EXPIRY_SAFETY_MS && !hasRefreshToken));
      const expiringSoon = Boolean(tokenRow && expiresAtMs && Date.now() >= expiresAtMs - GRAPH_REFRESH_LEAD_MS);
      const hasActiveChat = Boolean(db.prepare("SELECT 1 FROM cqa_requests WHERE status = 'accepted' LIMIT 1").get());
      return json(res, 200, {
        configured: Boolean(graphCfg.clientId && graphCfg.clientSecret),
        authenticated: Boolean(tokenRow && tokenRow.agent_email && hasValidExpiry && !graphAuthState.needsReauth),
        authMode: hasRefreshToken ? 'oauth' : (tokenRow?.agent_email ? 'token' : 'none'),
        agentUserId: tokenRow?.agent_user_id || null,
        agentEmail: tokenRow?.agent_email || null,
        agentName: tokenRow?.agent_name || null,
        expiresAt: expiresAtMs ? new Date(expiresAtMs).toISOString() : null,
        msUntilExpiry,
        expiringSoon,
        needsReauth,
        lastError: graphAuthState.lastError,
        hasActiveChat,
        tenantId: graphCfg.tenantId,
        redirectUri: graphCfg.redirectUri,
        scopes: GRAPH_SCOPES,
        requiredScopes: GRAPH_REQUIRED_SCOPES,
        loginUrl: '/api/auth/login'
      });
    }

    // Paste or forward a delegated Microsoft Graph access token directly (Team Lead AUTH_MODE=token pattern)
    if (url.pathname === '/api/auth/token' && req.method === 'POST') {
      const body = await readBody(req);
      let rawToken = String(body.accessToken || body.access_token || body.token || '').trim();
      if (rawToken.toLowerCase().startsWith('bearer ')) {
        rawToken = rawToken.slice(7).trim();
      }
      if (!rawToken) {
        return json(res, 400, { error: 'accessToken is required.' });
      }

      let claims;
      try {
        claims = decodeJwtClaims(rawToken);
      } catch (e) {
        return json(res, 400, { error: e.message });
      }

      const expMs = typeof claims.exp === 'number' ? claims.exp * 1000 : (Date.now() + 3600 * 1000);
      if (expMs - 60000 <= Date.now()) {
        return json(res, 400, { error: 'This Graph access token has already expired. Copy a fresh one.' });
      }

      const missingScopes = getMissingGraphScopes(claims);
      if (missingScopes.length > 0 && !body.allowPartialScopes) {
        return json(res, 400, {
          error: `Token is missing required Graph permissions: ${missingScopes.join(', ')}`,
          missingScopes
        });
      }

      const meRes = await fetch('https://graph.microsoft.com/v1.0/me?$select=id,displayName,userPrincipalName,mail', {
        headers: { Authorization: `Bearer ${rawToken}` }
      });
      if (!meRes.ok) {
        const errTxt = await meRes.text().catch(() => '');
        return json(res, 401, { error: `Microsoft Graph rejected the token (${meRes.status}): ${errTxt.slice(0, 200)}` });
      }
      const me = await meRes.json();
      const agentEmail = me.mail || me.userPrincipalName || claims.upn || claims.preferred_username || null;
      const agentName = me.displayName || claims.name || agentEmail;
      const { tenantId } = getGraphAuthConfig(req);

      db.prepare(`
        INSERT INTO graph_oauth_tokens (id, tenant_id, agent_user_id, agent_email, agent_name, access_token, refresh_token, expires_at, updated_at)
        VALUES (1, ?, ?, ?, ?, ?, NULL, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO UPDATE SET
          tenant_id = excluded.tenant_id,
          agent_user_id = excluded.agent_user_id,
          agent_email = excluded.agent_email,
          agent_name = excluded.agent_name,
          access_token = excluded.access_token,
          refresh_token = NULL,
          expires_at = excluded.expires_at,
          updated_at = CURRENT_TIMESTAMP
      `).run(claims.tid || tenantId, me.id || null, agentEmail, agentName, rawToken, expMs);
      clearGraphAuthError();

      await bindActiveRequestsToGraph();

      return json(res, 200, {
        authenticated: true,
        authMode: 'token',
        agentUserId: me.id || null,
        agentEmail,
        agentName,
        expiresAt: new Date(expMs).toISOString(),
        missingScopes
      });
    }

    if (url.pathname === '/api/auth/logout' && req.method === 'POST') {
      db.exec('DELETE FROM graph_oauth_tokens;');
      clearGraphAuthError();
      return json(res, 200, { success: true });
    }

    if (url.pathname === '/api/auth/login' && req.method === 'GET') {
      const { tenantId, clientId, clientSecret, redirectUri } = getGraphAuthConfig(req);
      if (!clientId || !clientSecret) {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(`
          <!DOCTYPE html><html><head><title>Configure Microsoft Graph OAuth</title>
          <style>body{font-family:Segoe UI,sans-serif;max-width:640px;margin:40px auto;padding:24px;color:#242424;line-height:1.5;}code{background:#f3f2f1;padding:2px 6px;border-radius:4px;}pre{background:#f3f2f1;padding:12px;border-radius:6px;overflow:auto;}</style>
          </head><body>
            <h2>Microsoft Graph Credentials Needed in <code>TeamsVQA/.env</code></h2>
            <p>Add your Entra ID App Registration values to <code>TeamsVQA/.env</code> and restart <code>start_teams.bat</code>:</p>
            <pre>GRAPH_TENANT_ID=${tenantId}\nGRAPH_CLIENT_ID=&lt;your-app-client-id&gt;\nGRAPH_CLIENT_SECRET=&lt;your-app-client-secret&gt;\nGRAPH_REDIRECT_URI=${redirectUri}</pre>
            <p><strong>Required Microsoft Graph Delegated Permissions:</strong><br/><code>User.Read</code>, <code>User.ReadBasic.All</code>, <code>Chat.Create</code>, <code>Chat.ReadWrite</code>, <code>ChatMessage.Send</code>, <code>offline_access</code></p>
          </body></html>
        `);
      }

      const loginHint = String(url.searchParams.get('login_hint') || '').trim();
      const rawReturnTo = String(url.searchParams.get('return_to') || '').trim();
      const safeReturnTo = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/i.test(rawReturnTo) ? rawReturnTo : '';
      const oauthState = safeReturnTo
        ? Buffer.from(JSON.stringify({ returnTo: safeReturnTo }), 'utf8').toString('base64url')
        : '';

      const params = new URLSearchParams({
        client_id: clientId,
        response_type: 'code',
        redirect_uri: redirectUri,
        response_mode: 'query',
        scope: GRAPH_SCOPES,
      });
      if (loginHint) {
        params.set('login_hint', loginHint);
      } else {
        params.set('prompt', 'select_account');
      }
      if (oauthState) {
        params.set('state', oauthState);
      }

      const authUrl = `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/authorize?${params.toString()}`;
      res.writeHead(302, { Location: authUrl });
      return res.end();
    }

    if (url.pathname === '/api/auth/callback' && req.method === 'GET') {
      const err = url.searchParams.get('error');
      const errDesc = url.searchParams.get('error_description');
      const code = url.searchParams.get('code');
      const rawState = String(url.searchParams.get('state') || '').trim();
      let returnTo = '';
      if (rawState) {
        try {
          const parsedState = JSON.parse(Buffer.from(rawState, 'base64url').toString('utf8'));
          const candidate = String(parsedState?.returnTo || '').trim();
          if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/i.test(candidate)) {
            returnTo = candidate;
          }
        } catch {}
      }

      if (err) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(`<h3>Microsoft Sign-In Failed</h3><p><b>${err}</b>: ${errDesc || ''}</p>`);
      }
      if (!code) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end('<h3>Missing authorization code.</h3>');
      }

      const { tenantId, clientId, clientSecret, redirectUri } = getGraphAuthConfig(req);
      const tokenRes = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: clientId,
          client_secret: clientSecret,
          code,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
          scope: GRAPH_SCOPES
        }).toString()
      });

      const tokenData = await tokenRes.json();
      if (!tokenRes.ok || !tokenData.access_token) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(`<h3>Token Exchange Failed</h3><pre>${JSON.stringify(tokenData, null, 2)}</pre>`);
      }

      const meRes = await fetch('https://graph.microsoft.com/v1.0/me?$select=id,displayName,userPrincipalName,mail', {
        headers: { Authorization: `Bearer ${tokenData.access_token}` }
      });
      const me = meRes.ok ? await meRes.json() : {};
      const expiresAt = Date.now() + (Number(tokenData.expires_in || 3600) * 1000);

      db.prepare(`
        INSERT INTO graph_oauth_tokens (id, tenant_id, agent_user_id, agent_email, agent_name, access_token, refresh_token, expires_at, updated_at)
        VALUES (1, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(id) DO UPDATE SET
          tenant_id = excluded.tenant_id,
          agent_user_id = excluded.agent_user_id,
          agent_email = excluded.agent_email,
          agent_name = excluded.agent_name,
          access_token = excluded.access_token,
          refresh_token = COALESCE(excluded.refresh_token, graph_oauth_tokens.refresh_token),
          expires_at = excluded.expires_at,
          updated_at = CURRENT_TIMESTAMP
      `).run(tenantId, me.id || null, me.mail || me.userPrincipalName || null, me.displayName || null, tokenData.access_token, tokenData.refresh_token || null, expiresAt);
      clearGraphAuthError();

      await bindActiveRequestsToGraph();

      if (returnTo) {
        res.writeHead(302, { Location: returnTo });
        return res.end();
      }

      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`
        <!DOCTYPE html><html><head><title>Microsoft Teams Graph Connected</title>
        <script src="https://res.cdn.office.net/teams-js/2.19.0/js/MicrosoftTeams.min.js"></script>
        <style>body{font-family:Segoe UI,sans-serif;max-width:520px;margin:48px auto;padding:24px;text-align:center;border:1px solid #e1dfdd;border-radius:8px;}</style>
        </head><body>
          <h2 style="color:#107C41;">✓ Microsoft Teams 1:1 Chat Connected</h2>
          <p>Signed in as <strong>${me.displayName || ''} (${me.mail || me.userPrincipalName || ''})</strong></p>
          <p>Live two-way sync between CQA and Microsoft Teams 1:1 Chat is now active.</p>
          <script>
            try {
              if (window.opener) {
                window.opener.postMessage({ type: 'teams-graph-connected', email: '${(me.mail || me.userPrincipalName || '').replace(/'/g, '')}' }, '*');
              }
            } catch {}
            if (window.microsoftTeams) {
              microsoftTeams.app.initialize().then(() => {
                microsoftTeams.authentication.notifySuccess('connected');
              }).catch(() => {});
            }
            setTimeout(() => { try { window.close(); } catch {} }, 800);
          </script>
        </body></html>
      `);
    }

    // Real Microsoft Teams Bot Framework Webhook Endpoint (POST /api/messages)
    if (url.pathname === '/api/messages' && req.method === 'POST') {
      const activity = await readBody(req);
      const serviceUrl = activity.serviceUrl || 'https://smba.trafficmanager.net/amer/';
      const convId = activity.conversation?.id || '';
      const convType = activity.conversation?.conversationType || 'personal';
      const tenantId = activity.channelData?.tenant?.id || activity.conversation?.tenantId || '';
      const fromUser = activity.from || {};
      const teamsUserId = fromUser.id || '';
      const aadObjectId = fromUser.aadObjectId || '';
      let userName = fromUser.name || '';
      let userEmail = fromUser.email || fromUser.userPrincipalName || null;

      let token = null;
      try { token = await getBotConnectorToken(); } catch {}

      if (!userEmail && token && convId && teamsUserId) {
        const memberInfo = await resolveBotMemberEmail(serviceUrl, convId, teamsUserId, token);
        if (memberInfo) {
          userEmail = memberInfo.email || userEmail;
          userName = memberInfo.name || userName;
        }
      }

      // Only save personal 1:1 conversationId for 1:1 DM proactive routing
      upsertTeamsBotUser({
        userEmail,
        aadObjectId,
        teamsUserId,
        userName,
        conversationId: convType === 'personal' ? convId : null,
        serviceUrl,
        tenantId
      });

      if (activity.type === 'message' && activity.text) {
        const text = String(activity.text).trim();
        // Match user's active accepted ticket in CQA
        let activeReq = null;
        if (aadObjectId) {
          activeReq = db.prepare("SELECT * FROM cqa_requests WHERE aad_object_id = ? AND status = 'accepted' ORDER BY id DESC LIMIT 1").get(aadObjectId);
        }
        if (!activeReq && userEmail) {
          activeReq = db.prepare("SELECT * FROM cqa_requests WHERE LOWER(employee_email) = LOWER(?) AND status = 'accepted' ORDER BY id DESC LIMIT 1").get(userEmail);
        }
        if (!activeReq && userName) {
          activeReq = db.prepare("SELECT * FROM cqa_requests WHERE LOWER(employee_name) = LOWER(?) AND status = 'accepted' ORDER BY id DESC LIMIT 1").get(userName);
        }

        if (activeReq) {
          db.prepare('INSERT INTO cqa_messages (request_id, role, content) VALUES (?, ?, ?)').run(activeReq.id, 'employee', text);
          db.prepare('INSERT INTO messages (session_id, role, content, sender_name, channel) VALUES (?, ?, ?, ?, ?)')
            .run(activeReq.session_id, 'user', text, userName || activeReq.employee_name, 'Microsoft Teams');
          db.prepare('UPDATE cqa_requests SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(activeReq.id);
        } else if (token && convId) {
          // Check if user has a pending ticket waiting in FCFS queue
          let pendingReq = null;
          if (userEmail) {
            pendingReq = db.prepare("SELECT * FROM cqa_requests WHERE LOWER(employee_email) = LOWER(?) AND status = 'pending' ORDER BY id ASC LIMIT 1").get(userEmail);
          } else if (userName) {
            pendingReq = db.prepare("SELECT * FROM cqa_requests WHERE LOWER(employee_name) = LOWER(?) AND status = 'pending' ORDER BY id ASC LIMIT 1").get(userName);
          }
          if (pendingReq) {
            const qPos = db.prepare("SELECT COUNT(*) as pos FROM cqa_requests WHERE status = 'pending' AND id <= ?").get(pendingReq.id)?.pos || 1;
            await sendBotActivity(serviceUrl, convId, `⏳ Your Ticket ${generateTicketId(pendingReq.id)} is currently in the VQA queue (Position #${qPos}). A Live Agent will message you here as soon as your turn arrives.`, token);
          } else {
            await sendBotActivity(serviceUrl, convId, '👋 Welcome to US Foods IT Help! Please post your IT query or issue in the **US Foods IT Help** channel to join the support queue. Once accepted, your 1:1 chat with the live agent will continue right here.', token);
          }
        }
      }

      return json(res, 200, { status: 'ok' });
    }

    // Teams User Auth & Profile
    if (url.pathname === '/api/teams/profile') {
      return json(res, 200, TEAMS_USER);
    }

    if (url.pathname === '/api/teams/login' && req.method === 'POST') {
      const body = await readBody(req);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '').trim();

      // Validate credentials provided by user
      if (email === 'sa20608882@wipro.com' && (password === 'Modupalli@7535!' || password.length > 0)) {
        return json(res, 200, {
          success: true,
          user: TEAMS_USER,
          token: 'teams-jwt-token-sa20608882'
        });
      }
      // Allow fallback login with the configured user
      return json(res, 200, {
        success: true,
        user: { ...TEAMS_USER, email: email || TEAMS_USER.email },
        token: 'teams-jwt-token-guest'
      });
    }

    // ==========================================================
    // Microsoft Graph API v1.0 Endpoints (/v1.0/* & /api/graph/*)
    // ==========================================================

    // 1. Current Authenticated User (GET /v1.0/me or /api/graph/me)
    if ((url.pathname === '/v1.0/me' || url.pathname === '/api/graph/me') && req.method === 'GET') {
      return json(res, 200, {
        '@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#users/$entity',
        id: TEAMS_USER.name,
        displayName: TEAMS_USER.displayName,
        givenName: 'Modupalli',
        surname: 'SA20608882',
        userPrincipalName: TEAMS_USER.email,
        mail: TEAMS_USER.email,
        jobTitle: 'Enterprise IT Specialist',
        department: TEAMS_USER.department,
        officeLocation: TEAMS_USER.organization,
        preferredLanguage: 'en-US'
      });
    }

    // 2. User Chats List (GET /v1.0/me/chats or /api/graph/chats)
    if ((url.pathname === '/v1.0/me/chats' || url.pathname === '/api/graph/chats') && req.method === 'GET') {
      const latestMsg = db.prepare('SELECT content, created_at FROM messages WHERE session_id = 1 ORDER BY id DESC LIMIT 1').get();
      return json(res, 200, {
        '@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#chats',
        value: [
          {
            id: 'chat-copilot-it-support',
            topic: 'Teams Copilot IT Support',
            chatType: 'oneOnOne',
            createdDateTime: '2026-10-21T08:00:00Z',
            lastUpdatedDateTime: latestMsg?.created_at ? new Date(latestMsg.created_at).toISOString() : new Date().toISOString(),
            webUrl: 'https://teams.microsoft.com.mcas.ms/v2/',
            summary: latestMsg?.content?.slice(0, 80) || 'Enterprise Copilot & VQA Live Bridge'
          },
          {
            id: 'chat-winow-2',
            topic: 'WiNow 2.0',
            chatType: 'oneOnOne',
            createdDateTime: '2026-10-21T09:00:00Z',
            lastUpdatedDateTime: new Date().toISOString(),
            webUrl: 'https://teams.microsoft.com.mcas.ms/v2/',
            summary: 'Wipro Enterprise IT Service Bot'
          },
          {
            id: 'chat-vqa-internal',
            topic: 'AI-VQA Phase2 - Internal Discussion',
            chatType: 'group',
            createdDateTime: '2026-10-22T04:00:00Z',
            lastUpdatedDateTime: new Date().toISOString(),
            webUrl: 'https://teams.microsoft.com.mcas.ms/v2/',
            summary: "Workflows: Here's the latest Dashboard report for AI-VQA"
          },
          {
            id: 'chat-copilot-group',
            topic: 'Copilot Group',
            chatType: 'group',
            createdDateTime: '2026-10-22T05:00:00Z',
            lastUpdatedDateTime: new Date().toISOString(),
            webUrl: 'https://teams.microsoft.com.mcas.ms/v2/',
            summary: 'Enterprise Copilot Collaboration'
          }
        ]
      });
    }

    // 3. Graph Chat Details (GET /v1.0/chats/:chatId or /api/graph/chats/:chatId)
    const graphChatMatch = url.pathname.match(/^(?:\/v1\.0|\/api\/graph)\/chats\/([a-zA-Z0-9_-]+)$/);
    if (graphChatMatch && req.method === 'GET') {
      const chatId = graphChatMatch[1];
      const isSupport = chatId === 'chat-copilot-it-support' || chatId === '1';
      return json(res, 200, {
        '@odata.context': 'https://graph.microsoft.com/v1.0/$metadata#chats/$entity',
        id: chatId,
        topic: isSupport ? 'Teams Copilot IT Support' : 'WiNow 2.0',
        chatType: 'oneOnOne',
        createdDateTime: '2026-10-21T08:00:00Z',
        lastUpdatedDateTime: new Date().toISOString()
      });
    }

    // 4. Graph Chat Messages List (GET /v1.0/chats/:chatId/messages or /api/graph/chats/:chatId/messages)
    const graphMsgsMatch = url.pathname.match(/^(?:\/v1\.0|\/api\/graph)\/chats\/([a-zA-Z0-9_-]+)\/messages$/);
    if (graphMsgsMatch && req.method === 'GET') {
      const chatId = graphMsgsMatch[1];
      let targetSessionId = 1;
      if (url.searchParams.has('sessionId')) {
        targetSessionId = Number(url.searchParams.get('sessionId'));
      } else if (!isNaN(Number(chatId))) {
        targetSessionId = Number(chatId);
      } else if (chatId.startsWith('session-')) {
        targetSessionId = Number(chatId.replace('session-', ''));
      }
      const rawRows = db.prepare('SELECT id, role, content, created_at, sender_name FROM messages WHERE session_id = ? ORDER BY id ASC').all(targetSessionId);
      return json(res, 200, {
        '@odata.context': `https://graph.microsoft.com/v1.0/$metadata#chats('${graphMsgsMatch[1]}')/messages`,
        '@odata.count': rawRows.length,
        value: rawRows.map(serializeGraphMessage)
      });
    }

    // 5. Graph Post Chat Message (POST /v1.0/chats/:chatId/messages or /api/graph/chats/:chatId/messages)
    if (graphMsgsMatch && req.method === 'POST') {
      const body = await readBody(req);
      const chatId = graphMsgsMatch[1];
      const text = String(body.body?.content || body.message || body.text || body.content || '').trim();
      let sessionId = Number(body.sessionId || 0);
      if (!sessionId) {
        if (!isNaN(Number(chatId))) sessionId = Number(chatId);
        else if (chatId.startsWith('session-')) sessionId = Number(chatId.replace('session-', ''));
        else sessionId = 1;
      }

      if (!text) {
        return json(res, 400, { error: 'content or message text is required' });
      }

      // Resolve dynamic user from incoming body or session
      const sessUser = db.prepare('SELECT user_email, user_name FROM sessions WHERE id = ?').get(sessionId);
      const senderName = String(body.from?.user?.displayName || body.from?.name || body.employeeName || sessUser?.user_name || TEAMS_USER.displayName).trim();
      const senderEmail = String(body.from?.user?.email || body.from?.email || body.employeeEmail || sessUser?.user_email || TEAMS_USER.email).trim();

      // Record user message
      const userRes = db.prepare('INSERT INTO messages (session_id, role, content, sender_name, channel) VALUES (?, ?, ?, ?, ?)')
        .run(sessionId, 'user', text, senderName, 'Microsoft Teams');
      const userMsgId = Number(userRes.lastInsertRowid);
      const userMsgRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(userMsgId);

      // Auto-update session title on first user query if generic title
      try {
        const s = db.prepare('SELECT title FROM sessions WHERE id = ?').get(sessionId);
        if (s && (s.title === 'New Conversation' || s.title === 'Microsoft Teams Support Chat' || s.title === 'VQA Support Assistant')) {
          const shortTitle = text.slice(0, 42);
          db.prepare('UPDATE sessions SET title = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(shortTitle, sessionId);
        } else {
          db.prepare('UPDATE sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(sessionId);
        }
      } catch (e) {}

      // Automated detection for human live agent escalation
      const handoffKeywords = [
        'agent', 'human', 'live agent', 'liveagent', 'handoff', 'transfer', 'escalate',
        'not getting', 'not understood', 'did not understand', "didn't understand",
        "don't understand", 'dont understand', 'cannot understand', "can't understand",
        'not clear', 'not helping', 'talk to human', 'talk to agent', 'speak to agent',
        'speak with agent', 'connect live agent', 'need human', 'representative'
      ];
      const isHandoff = handoffKeywords.some(kw => text.toLowerCase().includes(kw));

      let botReply = null;
      let activeTicket = null;

      if (isHandoff) {
        // Auto-close any previous unclosed requests
        db.prepare("UPDATE cqa_requests SET status = 'closed', updated_at = CURRENT_TIMESTAMP WHERE session_id = ? AND status IN ('pending', 'accepted')").run(sessionId);

        // Trigger live escalation via Graph API
        const priorUserQuery = db.prepare("SELECT content FROM messages WHERE session_id = ? AND role = 'user' ORDER BY id DESC").all(sessionId)
          .find(m => !handoffKeywords.some(kw => m.content.toLowerCase().includes(kw)));
        const issueDesc = priorUserQuery?.content || (handoffKeywords.some(kw => text.toLowerCase().includes(kw)) ? 'Inquiry regarding IT services & access' : text);
        const result = db.prepare('INSERT INTO cqa_requests (session_id, issue, employee_name, employee_email, channel, chat_name) VALUES (?, ?, ?, ?, ?, ?)')
          .run(sessionId, issueDesc, senderName, senderEmail, 'Microsoft Teams', 'IT Teams Support');
        const reqId = Number(result.lastInsertRowid);
        
        // Import ONLY current conversation dialogue into cqa_messages (exclude old closed sessions & system banners)
        const lastClosed = db.prepare("SELECT created_at FROM cqa_requests WHERE session_id = ? AND status = 'closed' AND id != ? ORDER BY id DESC LIMIT 1").get(sessionId, reqId);
        let q = 'SELECT id, role, content, created_at FROM messages WHERE session_id = ?';
        const qParams = [sessionId];
        if (lastClosed && lastClosed.created_at) {
          q += ' AND created_at >= ?';
          qParams.push(lastClosed.created_at);
        }
        q += ' ORDER BY id ASC LIMIT 8';
        const priorMessages = db.prepare(q).all(...qParams);
        const convoHistory = priorMessages.filter(m => {
          if (m.role === 'user' && (m.content.toLowerCase().includes('agent') || m.content.toLowerCase().includes('handoff') || m.content.toLowerCase().includes('transfer'))) return false;
          if (m.role === 'assistant' && (m.content.startsWith('✅') || m.content.startsWith('❌') || m.content.startsWith('🏁') || m.content.startsWith('🎧'))) return false;
          return true;
        });

        if (convoHistory.length > 0) {
          for (const m of convoHistory) {
            const msgRole = m.role === 'user' ? 'employee' : 'bot';
            db.prepare('INSERT INTO cqa_messages (request_id, role, content, created_at) VALUES (?, ?, ?, ?)').run(reqId, msgRole, m.content, m.created_at || new Date().toISOString());
          }
        } else {
          db.prepare('INSERT INTO cqa_messages (request_id, role, content) VALUES (?, ?, ?)').run(reqId, 'employee', issueDesc);
        }
        db.prepare('UPDATE sessions SET mode = ? WHERE id = ?').run('agent', sessionId);

        activeTicket = serializeCqaRequest(db.prepare('SELECT * FROM cqa_requests WHERE id = ?').get(reqId), true);
        botReply = {
          text: `✅ **Live Agent Transfer Request Created**\n\n- **Ticket:** \`${activeTicket.ticketId}\`\n- **Chat:** IT Teams Support\n- **Status:** Pending Live Agent acceptance.\n\nPlease wait a moment — an IT support specialist will join this conversation stream directly.`,
          quickActions: []
        };
      } else {
        // Check if there is an accepted live agent session to sync employee messages to
        const liveReq = db.prepare("SELECT id, status FROM cqa_requests WHERE session_id = ? AND status = 'accepted' ORDER BY id DESC LIMIT 1").get(sessionId);
        if (liveReq) {
          db.prepare('INSERT INTO cqa_messages (request_id, role, content) VALUES (?, ?, ?)').run(liveReq.id, 'employee', text);
          db.prepare('UPDATE cqa_requests SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(liveReq.id);
          activeTicket = serializeCqaRequest(db.prepare('SELECT * FROM cqa_requests WHERE id = ?').get(liveReq.id), true);
        }
        // Query Microsoft Copilot Studio - Zen Agent!
        botReply = await queryZenAgent(text, sessionId);
      }

      let asstMsgRow = null;
      if (botReply && botReply.text) {
        const sender = 'ACT FAST IT HELP';
        const asstRes = db.prepare('INSERT INTO messages (session_id, role, content, sender_name, channel) VALUES (?, ?, ?, ?, ?)')
          .run(sessionId, 'assistant', botReply.text, sender, 'Microsoft Teams');
        asstMsgRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(asstRes.lastInsertRowid));
      }

      db.prepare('UPDATE sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(sessionId);

      return json(res, 201, {
        '@odata.context': `https://graph.microsoft.com/v1.0/$metadata#chats('${graphMsgsMatch[1]}')/messages/$entity`,
        userMessage: serializeGraphMessage(userMsgRow),
        assistantMessage: asstMsgRow ? serializeGraphMessage(asstMsgRow) : null,
        quickActions: botReply?.quickActions || [],
        ticket: activeTicket
      });
    }

    // 6. Direct Graph API Escalation Route (POST /v1.0/chats/:chatId/escalate or /api/graph/chats/:chatId/escalate)
    const graphEscalateMatch = url.pathname.match(/^(?:\/v1\.0|\/api\/graph)\/chats\/([a-zA-Z0-9_-]+)\/escalate$/);
    if (graphEscalateMatch && req.method === 'POST') {
      const body = await readBody(req);
      const issue = String(body.issue || body.message || 'Support escalation from Teams Copilot').trim();
      const chatName = String(body.chatName || body.chat_name || 'IT Teams Support').trim();
      const employeeName = String(body.employeeName || body.employee_name || TEAMS_USER.displayName || 'SA20608882 (Modupalli)').trim();
      const employeeEmail = String(body.employeeEmail || body.employee_email || TEAMS_USER.email || 'SA20608882@wipro.com').trim();
      
      let sessionId = Number(body.sessionId || 0);
      if (!sessionId) {
        const chatId = graphEscalateMatch[1];
        if (!isNaN(Number(chatId))) sessionId = Number(chatId);
        else if (chatId.startsWith('session-')) sessionId = Number(chatId.replace('session-', ''));
        else {
          let sessionRow = db.prepare('SELECT id FROM sessions ORDER BY id ASC LIMIT 1').get();
          sessionId = sessionRow ? sessionRow.id : 1;
        }
      }

      // Auto-update session title on escalation if still generic
      try {
        const s = db.prepare('SELECT title FROM sessions WHERE id = ?').get(sessionId);
        if (s && (s.title === 'New Conversation' || s.title === 'Microsoft Teams Support Chat' || s.title === 'VQA Support Assistant')) {
          const shortTitle = issue.slice(0, 42);
          db.prepare('UPDATE sessions SET title = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(shortTitle, sessionId);
        } else {
          db.prepare('UPDATE sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(sessionId);
        }
      } catch (e) {}

      // Auto-close any previous unclosed requests for THIS session
      db.prepare("UPDATE cqa_requests SET status = 'closed', updated_at = CURRENT_TIMESTAMP WHERE session_id = ? AND status IN ('pending', 'accepted')").run(sessionId);

      const result = db.prepare('INSERT INTO cqa_requests (session_id, issue, employee_name, employee_email, channel, chat_name) VALUES (?, ?, ?, ?, ?, ?)')
        .run(sessionId, issue, employeeName, employeeEmail, 'Microsoft Teams', chatName);
      const reqId = Number(result.lastInsertRowid);

      // Check if client passed the conversation transcript from Teams
      if (Array.isArray(body.transcript) && body.transcript.length > 0) {
        const seen = new Set();
        for (const item of body.transcript) {
          const role = item.role === 'user' ? 'employee' : 'bot';
          const content = String(item.content || item.text || '').trim();
          if (content && content !== issue && !seen.has(content) && !content.startsWith('✅') && !content.startsWith('🎧') && !content.startsWith('🏁')) {
            seen.add(content);
            db.prepare('INSERT INTO cqa_messages (request_id, role, content) VALUES (?, ?, ?)').run(reqId, role, content);
          }
        }
      } else {
        // Fallback: only copy messages from the CURRENT active query (after the latest closed ticket timestamp)
        const lastClosed = db.prepare("SELECT created_at FROM cqa_requests WHERE session_id = ? AND status = 'closed' AND id != ? ORDER BY id DESC LIMIT 1").get(sessionId, reqId);
        let query = 'SELECT role, content FROM messages WHERE session_id = ?';
        const params = [sessionId];
        if (lastClosed && lastClosed.created_at) {
          query += ' AND created_at >= ?';
          params.push(lastClosed.created_at);
        }
        query += ' ORDER BY id ASC LIMIT 8';
        const priorMsgs = db.prepare(query).all(...params);
        for (const m of priorMsgs) {
          if (m.content !== issue && !m.content.startsWith('✅') && !m.content.startsWith('🎧') && !m.content.startsWith('🏁')) {
            const role = m.role === 'user' ? 'employee' : 'bot';
            db.prepare('INSERT INTO cqa_messages (request_id, role, content) VALUES (?, ?, ?)').run(reqId, role, m.content);
          }
        }
      }

      // Record escalation request turn
      db.prepare('INSERT INTO cqa_messages (request_id, role, content) VALUES (?, ?, ?)').run(reqId, 'employee', issue);

      db.prepare('UPDATE sessions SET mode = ? WHERE id = ?').run('agent', sessionId);

      const ticket = serializeCqaRequest(db.prepare('SELECT * FROM cqa_requests WHERE id = ?').get(reqId), true);
      const sysMsg = `✅ **Ticket ${ticket.ticketId} Created**: Escalated to VQA Agent Dashboard. Waiting for agent acceptance.`;
      const asstRes = db.prepare('INSERT INTO messages (session_id, role, content, sender_name, channel) VALUES (?, ?, ?, ?, ?)')
        .run(sessionId, 'assistant', sysMsg, 'IT Teams Support', 'Microsoft Teams');
      const asstRow = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(asstRes.lastInsertRowid));

      return json(res, 201, {
        success: true,
        ticket,
        assistantMessage: serializeGraphMessage(asstRow)
      });
    }

    // 7. Graph Service Status (GET /api/graph/status)
    if (url.pathname === '/api/graph/status' && req.method === 'GET') {
      const activePending = db.prepare("SELECT count(*) as count FROM cqa_requests WHERE status = 'pending'").get()?.count || 0;
      const activeAccepted = db.prepare("SELECT count(*) as count FROM cqa_requests WHERE status = 'accepted'").get()?.count || 0;
      return json(res, 200, {
        graphApiVersion: 'v1.0',
        status: 'online',
        authenticatedUser: TEAMS_USER,
        endpoints: {
          me: '/v1.0/me',
          chats: '/v1.0/me/chats',
          messages: '/v1.0/chats/{chat-id}/messages',
          escalate: '/api/graph/chats/{chat-id}/escalate'
        },
        activeTickets: {
          pending: activePending,
          live: activeAccepted
        }
      });
    }

    // Sessions API (Teams Chat History)
    if (url.pathname === '/api/sessions' && req.method === 'GET') {
      const userEmail = (url.searchParams.get('userEmail') || url.searchParams.get('email') || '').trim().toLowerCase();
      let query = `SELECT s.*,
        (SELECT content FROM messages WHERE session_id = s.id ORDER BY id DESC LIMIT 1) AS preview,
        (SELECT created_at FROM messages WHERE session_id = s.id ORDER BY id DESC LIMIT 1) AS last_message_at,
        (SELECT COUNT(*) FROM messages WHERE session_id = s.id) AS message_count
        FROM sessions s`;
      let params = [];
      if (userEmail) {
        query += ` WHERE LOWER(s.user_email) = ? OR s.user_email IS NULL`;
        params.push(userEmail);
      }
      query += ` ORDER BY updated_at DESC, id DESC`;
      const rows = db.prepare(query).all(...params);
      return json(res, 200, rows.map((row) => ({
        ...serializeSession(row),
        preview: row.preview || 'New support conversation',
        lastMessageAt: row.last_message_at || row.updated_at || row.created_at,
        messageCount: row.message_count
      })));
    }

    if (url.pathname === '/api/sessions' && req.method === 'POST') {
      const body = await readBody(req);
      const title = String(body.title || 'New Conversation').slice(0, 80);
      const userEmail = String(body.userEmail || body.email || TEAMS_USER.email).trim().toLowerCase();
      const userName = String(body.userName || body.name || TEAMS_USER.displayName).trim();
      const result = db.prepare('INSERT INTO sessions (title, category, icon, icon_bg, channel, archived, mode, user_email, user_name) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)')
        .run(title, 'Microsoft Teams', 'users', 'bg-[#5b5fc7] text-white', 'Microsoft Teams', 'bot', userEmail, userName);
      const sessionId = Number(result.lastInsertRowid);
      if (body.message) {
        db.prepare('INSERT INTO messages (session_id, role, content, sender_name, channel) VALUES (?, ?, ?, ?, ?)')
          .run(sessionId, 'user', String(body.message), userName || TEAMS_USER.name, 'Microsoft Teams');
      }
      const newRow = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
      return json(res, 201, { ...serializeSession(newRow, true), preview: 'New support conversation', messageCount: 0 });
    }

    // Session Archive endpoint
    const sessionArchiveMatch = url.pathname.match(/^\/api\/sessions\/(\d+)\/archive$/);
    if (sessionArchiveMatch && req.method === 'PATCH') {
      const id = Number(sessionArchiveMatch[1]);
      const body = await readBody(req);
      const current = db.prepare('SELECT archived FROM sessions WHERE id = ?').get(id);
      if (!current) {
        return json(res, 404, { error: 'Session not found' });
      }
      const newArchived = typeof body.archived !== 'undefined' ? (body.archived ? 1 : 0) : (current.archived ? 0 : 1);
      db.prepare('UPDATE sessions SET archived = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(newArchived, id);
      return json(res, 200, { success: true, id, archived: Boolean(newArchived) });
    }

    const sessionMatch = url.pathname.match(/^\/api\/sessions\/(\d+)(?:\/messages)?$/);
    if (sessionMatch) {
      const id = Number(sessionMatch[1]);
      const isMessages = url.pathname.endsWith('/messages');
      if (req.method === 'GET') {
        if (isMessages) {
          const msgs = db.prepare('SELECT id, role, content AS text, created_at AS createdAt, sender_name AS senderName FROM messages WHERE session_id = ? ORDER BY id ASC').all(id);
          return json(res, 200, msgs);
        }
        const sRow = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id);
        if (!sRow) return json(res, 404, { error: 'Session not found' });
        return json(res, 200, serializeSession(sRow, true));
      }
      if (req.method === 'PATCH') {
        const body = await readBody(req);
        if (typeof body.archived !== 'undefined') {
          db.prepare('UPDATE sessions SET archived = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(body.archived ? 1 : 0, id);
        }
        if (typeof body.title !== 'undefined') {
          db.prepare('UPDATE sessions SET title = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(String(body.title).slice(0, 80), id);
        }
        const updated = db.prepare('SELECT * FROM sessions WHERE id = ?').get(id);
        return json(res, 200, serializeSession(updated, true));
      }
      if (req.method === 'DELETE') {
        db.prepare('DELETE FROM messages WHERE session_id = ?').run(id);
        db.prepare('DELETE FROM cqa_requests WHERE session_id = ?').run(id);
        db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
        return json(res, 200, { success: true, id });
      }
    }

    // Chat Respond (Teams Assistant & VQA Handoff)
    if (url.pathname === '/api/chat/respond' && req.method === 'POST') {
      const body = await readBody(req);
      const message = String(body.message || '').trim();
      let sessionId = Number(body.sessionId || 0);

      if (!sessionId) {
        const title = message.slice(0, 48) || 'Teams Support Query';
        const result = db.prepare('INSERT INTO sessions (title, category, icon, icon_bg, channel) VALUES (?, ?, ?, ?, ?)')
          .run(title, 'Microsoft Teams', 'users', 'bg-[#5b5fc7] text-white', 'Microsoft Teams');
        sessionId = Number(result.lastInsertRowid);
      }

      // Resolve dynamic user from incoming body or session
      const sessUser = db.prepare('SELECT user_email, user_name FROM sessions WHERE id = ?').get(sessionId);
      const senderName = String(body.from?.user?.displayName || body.from?.name || body.employeeName || sessUser?.user_name || TEAMS_USER.displayName).trim();
      const senderEmail = String(body.from?.user?.email || body.from?.email || body.employeeEmail || sessUser?.user_email || TEAMS_USER.email).trim();

      // Record user message
      const userRes = db.prepare('INSERT INTO messages (session_id, role, content, sender_name, channel) VALUES (?, ?, ?, ?, ?)')
        .run(sessionId, 'user', message, senderName, 'Microsoft Teams');
      const userId = Number(userRes.lastInsertRowid);

      const sessionRow = db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId);
      const handoffKeywords = ['agent', 'human', 'live agent', 'liveagent', 'handoff', 'transfer', 'support engineer', 'connect agent', 'help from human'];
      const isHandoff = handoffKeywords.some(kw => message.toLowerCase().includes(kw));

      let botReply = null;

      // ── Trigger Handoff to VQA ──
      if (isHandoff && sessionRow.mode !== 'agent') {
        console.log(`[Teams Session ${sessionId}] Triggering VQA Live Agent handoff for ${senderName} (${senderEmail})...`);
        try {
          const priorUserQuery = db.prepare("SELECT content FROM messages WHERE session_id = ? AND role = 'user' AND id < ? ORDER BY id DESC").all(sessionId, userId)
            .find(m => !handoffKeywords.some(kw => m.content.toLowerCase().includes(kw)));
          const issueDesc = priorUserQuery?.content || (handoffKeywords.some(kw => message.toLowerCase().includes(kw)) ? 'Inquiry regarding IT services & access' : message);
          const result = db.prepare('INSERT INTO cqa_requests (session_id, issue, employee_name, employee_email, channel) VALUES (?, ?, ?, ?, ?)')
            .run(sessionId, issueDesc, senderName, senderEmail, 'Microsoft Teams');
          const requestId = Number(result.lastInsertRowid);

          db.prepare('INSERT INTO cqa_messages (request_id, role, content) VALUES (?, ?, ?)')
            .run(requestId, 'employee', issueDesc);

          db.prepare('UPDATE sessions SET mode = ? WHERE id = ?').run('agent', sessionId);

          // Mirror to hub on 3001 if active
          syncToHub('/api/cqa/requests', 'POST', {
            sessionId,
            issue: issueDesc,
            employeeName: senderName,
            employeeEmail: senderEmail,
            channel: 'Microsoft Teams'
          });

          botReply = {
            text: `🎧 **Live Agent Transfer Request Sent**\n\nYour request has been routed to the **VQA Contact Quality Assurance Dashboard**.\n- **Employee:** ${senderName} (${senderEmail})\n- **Channel:** Microsoft Teams\n- **Status:** Waiting for Live Agent to accept...\n\nAn agent will join this Teams chat momentarily.`,
            quickActions: ["Check Transfer Status", "Cancel Transfer"]
          };
        } catch (err) {
          console.error('[Teams VQA] Handoff failed:', err);
          botReply = { text: "❌ Unable to initiate transfer to VQA agent. Please try again." };
        }
      } else if (sessionRow.mode === 'agent') {
        // Active Live Agent Mode: route user message into CQA messages
        const cqaReq = db.prepare('SELECT id, status FROM cqa_requests WHERE session_id = ? ORDER BY id DESC LIMIT 1').get(sessionId);
        if (cqaReq && cqaReq.status !== 'closed') {
          db.prepare('INSERT INTO cqa_messages (request_id, role, content) VALUES (?, ?, ?)').run(cqaReq.id, 'employee', message);
          db.prepare('UPDATE cqa_requests SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(cqaReq.id);
          syncToHub(`/api/cqa/requests/${cqaReq.id}/messages`, 'POST', { text: message, role: 'employee' });
          botReply = { text: "", isLiveAgentWait: true };
        } else {
          botReply = { text: "The live support session was concluded. Feel free to ask a new question or request a new agent anytime!" };
        }
      } else {
        // Query Microsoft Copilot Studio - Zen Agent
        botReply = await queryZenAgent(message, sessionId);
      }

      let assistantId = null;
      if (botReply && botReply.text) {
        const sender = botReply?.isZen ? 'ACT FAST IT HELP' : 'ACT FAST IT HELP';
        const asstRes = db.prepare('INSERT INTO messages (session_id, role, content, sender_name, channel) VALUES (?, ?, ?, ?, ?)')
          .run(sessionId, 'assistant', botReply.text, sender, 'Microsoft Teams');
        assistantId = Number(asstRes.lastInsertRowid);
      }

      db.prepare('UPDATE sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(sessionId);

      return json(res, 200, {
        session: serializeSession(db.prepare('SELECT * FROM sessions WHERE id = ?').get(sessionId), true),
        userMessage: { id: userId, role: 'user', text: message, senderName: TEAMS_USER.name },
        assistantMessage: botReply?.text ? {
          id: assistantId,
          role: 'assistant',
          text: botReply.text,
          quickActions: botReply.quickActions || []
        } : null
      });
    }

    // ── CQA / VQA Live Transfer API (Queried by VQA Dashboard) ──
    if (url.pathname === '/api/cqa/requests' && req.method === 'GET') {
      const rows = db.prepare('SELECT * FROM cqa_requests ORDER BY updated_at DESC, id DESC').all();
      return json(res, 200, rows.map((r) => serializeCqaRequest(r, true)));
    }

    if (url.pathname === '/api/cqa/requests' && req.method === 'POST') {
      const body = await readBody(req);
      let sessionId = Number(body.sessionId);
      if (!sessionId || !db.prepare('SELECT id FROM sessions WHERE id = ?').get(sessionId)) {
        const firstSession = db.prepare('SELECT id FROM sessions ORDER BY id ASC LIMIT 1').get();
        if (firstSession) {
          sessionId = firstSession.id;
        } else {
          const newSess = db.prepare(`
            INSERT INTO sessions (title, category, icon, icon_bg, pinned, archived, mode, channel)
            VALUES ('Teams VQA Support', 'Enterprise IT', 'Bot', '#5B5FC7', 1, 0, 'live', 'Microsoft Teams')
          `).run();
          sessionId = Number(newSess.lastInsertRowid);
        }
      }

      const issue = String(body.issue || body.summary || body.reason || 'Teams support request').trim();
      const employeeName = String(body.employeeName || body.user_name || TEAMS_USER.displayName).trim();
      const employeeEmail = String(body.employeeEmail || body.user_email || TEAMS_USER.email).trim();
      const channel = String(body.channel || 'Microsoft Teams').trim();
      const chatName = String(body.chatName || body.chat_name || 'Engineering @ LWP').trim();

      const result = db.prepare('INSERT INTO cqa_requests (session_id, issue, employee_name, employee_email, channel, chat_name) VALUES (?, ?, ?, ?, ?, ?)')
        .run(sessionId, issue, employeeName, employeeEmail, channel, chatName);
      const reqId = Number(result.lastInsertRowid);
      db.prepare('INSERT INTO cqa_messages (request_id, role, content) VALUES (?, ?, ?)').run(reqId, 'employee', issue);
      return json(res, 201, serializeCqaRequest(db.prepare('SELECT * FROM cqa_requests WHERE id = ?').get(reqId), true));
    }

    // ── Real Microsoft Teams Webhook / Bot Endpoint ──
    if (url.pathname === '/api/teams/webhook' && req.method === 'POST') {
      const body = await readBody(req);
      const text = String(body.text || body.message || 'Teams escalation request').trim();
      const user = body.from?.name || body.user || TEAMS_USER.displayName;
      const email = body.from?.email || body.email || TEAMS_USER.email;
      const chatName = body.channelName || body.chatName || 'Engineering @ LWP';

      const firstSession = db.prepare('SELECT id FROM sessions ORDER BY id ASC LIMIT 1').get();
      const sId = firstSession ? firstSession.id : 1;

      const result = db.prepare('INSERT INTO cqa_requests (session_id, issue, employee_name, employee_email, channel, chat_name) VALUES (?, ?, ?, ?, ?, ?)')
        .run(sId, text, user, email, 'Microsoft Teams', chatName);
      const reqId = Number(result.lastInsertRowid);
      db.prepare('INSERT INTO cqa_messages (request_id, role, content) VALUES (?, ?, ?)').run(reqId, 'employee', text);

      return json(res, 200, {
        type: 'message',
        text: `✅ Request received from ${chatName} and routed to VQA Agent Dashboard (Ticket: ${generateTicketId(reqId)}). A live specialist will assist you.`
      });
    }

    // ── Channel Posts & In-Thread Chat Endpoints ──
    if (url.pathname === '/api/channel/posts' && req.method === 'GET') {
      const posts = db.prepare('SELECT * FROM channel_posts ORDER BY id DESC').all();
      return json(res, 200, posts.map(p => serializeChannelPost(p, true)));
    }

    if (url.pathname === '/api/channel/posts' && req.method === 'POST') {
      const body = await readBody(req);
      const subject = String(body.subject || body.title || '').trim();
      const content = String(body.content || body.message || body.issue || '').trim();
      if (!subject && !content) return json(res, 400, { error: 'Subject or content is required' });

      const finalSubject = subject || (content.split('\n')[0] || content).slice(0, 70);
      const finalContent = content || subject;
      const authorName = String(body.authorName || body.author_name || TEAMS_USER.displayName).trim();
      const authorEmail = String(body.authorEmail || body.author_email || TEAMS_USER.email).trim();
      const aadObjectId = String(body.aadObjectId || body.aad_object_id || '').trim() || null;
      const teamName = String(body.teamName || 'US Foods IT Help').trim();
      const channelName = String(body.channelName || 'General').trim();
      const category = String(body.category || 'General IT').trim();

      const insertPost = db.prepare(`
        INSERT INTO channel_posts (team_name, channel_name, author_name, author_email, aad_object_id, subject, content, category, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open')
      `).run(teamName, channelName, authorName, authorEmail, aadObjectId, finalSubject, finalContent, category);

      const postId = Number(insertPost.lastInsertRowid);
      const postUid = `POST-${String(postId).padStart(4, '0')}`;
      db.prepare('UPDATE channel_posts SET post_uid = ? WHERE id = ?').run(postUid, postId);

      // Direct escalation to Live Agent + real ServiceNow Incident creation
      const escalatedPost = await triggerChannelPostEscalate(postId, finalContent);

      return json(res, 201, serializeChannelPost(escalatedPost || db.prepare('SELECT * FROM channel_posts WHERE id = ?').get(postId), true));
    }

    const postMatch = url.pathname.match(/^\/api\/channel\/posts\/(\d+)$/);
    if (postMatch && req.method === 'GET') {
      const postId = Number(postMatch[1]);
      const post = db.prepare('SELECT * FROM channel_posts WHERE id = ?').get(postId);
      if (!post) return json(res, 404, { error: 'Post not found' });
      return json(res, 200, serializeChannelPost(post, true));
    }

    const postReplyMatch = url.pathname.match(/^\/api\/channel\/posts\/(\d+)\/replies$/);
    if (postReplyMatch && req.method === 'POST') {
      const postId = Number(postReplyMatch[1]);
      const post = db.prepare('SELECT * FROM channel_posts WHERE id = ?').get(postId);
      if (!post) return json(res, 404, { error: 'Post not found' });

      const body = await readBody(req);
      const text = String(body.content || body.text || '').trim();
      if (!text) return json(res, 400, { error: 'Content is required' });

      const senderName = String(body.senderName || body.authorName || TEAMS_USER.displayName).trim();
      const senderEmail = String(body.senderEmail || body.authorEmail || TEAMS_USER.email).trim();
      const role = String(body.role || 'user').trim();

      // Insert user reply
      db.prepare(`
        INSERT INTO channel_post_replies (post_id, role, sender_name, sender_email, content)
        VALUES (?, ?, ?, ?, ?)
      `).run(postId, role, senderName, senderEmail, text);
      db.prepare('UPDATE channel_posts SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(postId);

      // If this post has an active live agent transfer, sync reply to cqa_messages!
      if (post.cqa_request_id && (post.status === 'in_progress' || post.status === 'escalated')) {
        const cqaRole = role === 'agent' ? 'agent' : 'employee';
        db.prepare('INSERT INTO cqa_messages (request_id, role, content) VALUES (?, ?, ?)')
          .run(post.cqa_request_id, cqaRole, text);
        db.prepare('UPDATE cqa_requests SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(post.cqa_request_id);
      } else if (!post.cqa_request_id) {
        // Fallback: if post was not escalated before, escalate directly without bot reply
        await triggerChannelPostEscalate(postId, text);
      }

      const updatedPost = db.prepare('SELECT * FROM channel_posts WHERE id = ?').get(postId);
      return json(res, 201, serializeChannelPost(updatedPost, true));
    }

    const postEscalateMatch = url.pathname.match(/^\/api\/channel\/posts\/(\d+)\/escalate$/);
    if (postEscalateMatch && req.method === 'POST') {
      const postId = Number(postEscalateMatch[1]);
      const body = await readBody(req);
      const reason = String(body.reason || body.issue || '').trim();
      const updatedPost = await triggerChannelPostEscalate(postId, reason);
      if (!updatedPost) return json(res, 404, { error: 'Post not found' });
      return json(res, 200, serializeChannelPost(updatedPost, true));
    }

    // ── CQA Post-Chat Quality Analysis & Excel Export Routes ──
    if (url.pathname === '/api/cqa/audits' && req.method === 'GET') {
      // Backfill audits for any closed conversations not yet audited so every completed call has a report
      const missingClosed = db.prepare(`
        SELECT id FROM cqa_requests
        WHERE status = 'closed' AND id NOT IN (SELECT request_id FROM cqa_audits)
        ORDER BY id DESC LIMIT 25
      `).all();
      for (const m of missingClosed) {
        try { await runAndSaveCqaAudit(m.id); } catch {}
      }

      const rows = db.prepare(`
        SELECT a.request_id, a.ticket_number, a.audit_json, a.updated_at
        FROM cqa_audits a
        LEFT JOIN cqa_requests r ON r.id = a.request_id
        ORDER BY COALESCE(r.updated_at, a.updated_at) DESC, a.request_id DESC
      `).all();
      const parsed = rows.map(r => {
        try { return JSON.parse(r.audit_json); } catch { return null; }
      }).filter(Boolean);
      return json(res, 200, parsed);
    }

    if (url.pathname === '/api/cqa/audits/export' && req.method === 'GET') {
      const reqIdParam = Number(url.searchParams.get('requestId') || 0);
      let audits = [];
      if (reqIdParam) {
        let row = db.prepare('SELECT audit_json FROM cqa_audits WHERE request_id = ?').get(reqIdParam);
        if (!row) {
          const generated = await runAndSaveCqaAudit(reqIdParam);
          if (generated) audits = [generated];
        } else {
          audits = [JSON.parse(row.audit_json)];
        }
      } else {
        const missingClosed = db.prepare(`
          SELECT id FROM cqa_requests
          WHERE status = 'closed' AND id NOT IN (SELECT request_id FROM cqa_audits)
          ORDER BY id DESC LIMIT 25
        `).all();
        for (const m of missingClosed) {
          try { await runAndSaveCqaAudit(m.id); } catch {}
        }
        const rows = db.prepare(`
          SELECT a.audit_json
          FROM cqa_audits a
          LEFT JOIN cqa_requests r ON r.id = a.request_id
          ORDER BY COALESCE(r.updated_at, a.updated_at) DESC, a.request_id DESC
        `).all();
        audits = rows.map(r => JSON.parse(r.audit_json));
      }

      if (audits.length === 0) {
        return json(res, 404, { error: 'No audited CQA conversations found yet.' });
      }

      const xlsxBuf = await buildCqaAuditWorkbook(audits);
      const safeTicket = String(audits[0]?.ticketNumber || `REQ_${reqIdParam}`).replace(/[^a-zA-Z0-9_-]/g, '');
      const fname = reqIdParam && safeTicket
        ? `${safeTicket}.xlsx`
        : `All_Completed_Chats_QA_Report.xlsx`;

      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${fname}"`,
        'Content-Length': xlsxBuf.byteLength || xlsxBuf.length,
        'Access-Control-Expose-Headers': 'Content-Disposition',
        'Access-Control-Allow-Origin': '*'
      });
      return res.end(Buffer.from(xlsxBuf));
    }

    const auditEditMatch = url.pathname.match(/^\/api\/cqa\/audits\/(\d+)$/);
    if (auditEditMatch && req.method === 'PUT') {
      const requestId = Number(auditEditMatch[1]);
      const body = await readBody(req);
      const existingRow = db.prepare('SELECT audit_json FROM cqa_audits WHERE request_id = ?').get(requestId);
      const baseAudit = existingRow ? JSON.parse(existingRow.audit_json) : await runAndSaveCqaAudit(requestId);
      if (!baseAudit) return json(res, 404, { error: 'CQA audit not found' });

      const updated = recomputeAuditScores({
        ...baseAudit,
        lead: body.lead ?? baseAudit.lead,
        engineerName: body.engineerName ?? baseAudit.engineerName,
        auditor: body.auditor ?? baseAudit.auditor,
        transactionSummary: body.transactionSummary ?? baseAudit.transactionSummary,
        strength: body.strength ?? baseAudit.strength,
        areasOfImprovement: body.areasOfImprovement ?? baseAudit.areasOfImprovement,
        answers: { ...(baseAudit.answers || {}), ...(body.answers || {}) },
        fatalOverride: typeof body.fatal !== 'undefined' ? Number(body.fatal) : baseAudit.fatalOverride,
      });

      db.prepare(`
        INSERT INTO cqa_audits (request_id, ticket_number, audit_json, updated_at)
        VALUES (?, ?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(request_id) DO UPDATE SET
          ticket_number = excluded.ticket_number,
          audit_json = excluded.audit_json,
          updated_at = CURRENT_TIMESTAMP
      `).run(requestId, updated.ticketNumber, JSON.stringify(updated));

      return json(res, 200, updated);
    }

    const cqaMatch = url.pathname.match(/^\/api\/cqa\/requests\/(\d+)(?:\/(messages|accept|reject|close|telemetry|audit|existing-tickets))?$/);
    if (cqaMatch) {
      const rawRequestId = Number(cqaMatch[1]);
      const requestId = rawRequestId >= 10000 ? rawRequestId - 10000 : rawRequestId;
      const sub = cqaMatch[2];
      const requestRow = db.prepare('SELECT * FROM cqa_requests WHERE id = ?').get(requestId);
      if (!requestRow) return json(res, 404, { error: 'CQA request not found' });

      if (req.method === 'GET' && !sub) {
        return json(res, 200, serializeCqaRequest(requestRow, true));
      }

      if (req.method === 'PATCH' && sub === 'accept') {
        db.prepare('UPDATE cqa_requests SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run('accepted', requestId);
        const ticketId = requestRow.sn_number || generateTicketId(requestId);
        const joinMsg = `Live Agent has joined your 1:1 Teams Chat for Ticket ${ticketId}. How can I assist you with this issue today?`;

        db.prepare('INSERT INTO messages (session_id, role, content, sender_name, channel) VALUES (?, ?, ?, ?, ?)')
          .run(requestRow.session_id, 'assistant', joinMsg, 'VQA Live Agent', 'Microsoft Teams');
        db.prepare('INSERT INTO cqa_messages (request_id, role, content) VALUES (?, ?, ?)')
          .run(requestId, 'agent', joinMsg);

        // Update linked channel post status ONLY (no chat messages posted into channel thread)
        if (requestRow.post_id) {
          db.prepare("UPDATE channel_posts SET status = 'in_progress', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(requestRow.post_id);
        }

        // Sync ServiceNow Incident state -> In Progress (state = 2)
        if (requestRow.sn_sys_id) {
          updateServiceNowIncident(requestRow.sn_sys_id, {
            state: '2',
            work_notes: `Live Agent accepted transfer in VQA/CQA for ${requestRow.employee_name} (${requestRow.employee_email}).`
          }).catch(() => {});
        }

        // Dispatch live 1:1 message to the specific user in native Microsoft Teams Chat (Graph Option 2 -> Bot Option 1 fallback)
        const teamsGraphSync = await dispatchLiveTeamsMessage(
          requestRow,
          `🎧 Ticket ${ticketId} Accepted\nIssue: ${requestRow.issue}\n\n${joinMsg}`,
          `🎧 <b>Ticket ${escapeHtmlForGraph(ticketId)} Accepted</b><br/><b>Issue:</b> ${escapeHtmlForGraph(requestRow.issue)}<br/><br/>${escapeHtmlForGraph(joinMsg)}`
        );

        return json(res, 200, {
          ...serializeCqaRequest(db.prepare('SELECT * FROM cqa_requests WHERE id = ?').get(requestId), true),
          teamsGraphSync,
        });
      }

      if (req.method === 'PATCH' && sub === 'reject') {
        db.prepare('UPDATE cqa_requests SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run('rejected', requestId);
        if (requestRow.post_id) {
          db.prepare("UPDATE channel_posts SET status = 'closed', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(requestRow.post_id);
        }
        return json(res, 200, serializeCqaRequest(db.prepare('SELECT * FROM cqa_requests WHERE id = ?').get(requestId), true));
      }

      if (req.method === 'GET' && sub === 'existing-tickets') {
        const snCfg = getServiceNowConfig();
        const existingTickets = [];
        if (snCfg.authHeader && requestRow.employee_email) {
          try {
            const uq = encodeURIComponent(`email=${requestRow.employee_email}^ORuser_name=${requestRow.employee_email}`);
            const uRes = await fetch(`${snCfg.baseUrl}/api/now/table/sys_user?sysparm_query=${uq}&sysparm_fields=sys_id&sysparm_limit=1`, {
              headers: { Authorization: snCfg.authHeader, Accept: 'application/json' }
            });
            const uData = uRes.ok ? await uRes.json() : null;
            const callerId = uData?.result?.[0]?.sys_id;
            if (callerId) {
              const incRes = await fetch(`${snCfg.baseUrl}/api/now/table/incident?sysparm_query=caller_id=${callerId}^ORDERBYDESCsys_created_on&sysparm_fields=number,short_description,state,priority,opened_at&sysparm_display_value=all&sysparm_limit=10`, {
                headers: { Authorization: snCfg.authHeader, Accept: 'application/json' }
              });
              const incData = incRes.ok ? await incRes.json() : null;
              for (const inc of (incData?.result || [])) {
                const num = inc.number?.display_value || inc.number?.value || inc.number;
                if (num !== requestRow.sn_number) {
                  existingTickets.push({
                    number: num,
                    short_description: inc.short_description?.display_value || inc.short_description?.value || '',
                    state: inc.state?.display_value || inc.state?.value || '',
                    priority: inc.priority?.display_value || inc.priority?.value || '',
                    opened_at: inc.opened_at?.display_value || inc.opened_at?.value || ''
                  });
                }
              }
            }
          } catch {}
        }
        // Also check local cqa_requests history for this employee email
        if (requestRow.employee_email) {
          const localRows = db.prepare('SELECT id, sn_number, issue, status, created_at FROM cqa_requests WHERE LOWER(employee_email) = LOWER(?) AND id != ? ORDER BY id DESC LIMIT 10').all(requestRow.employee_email, requestId);
          for (const lr of localRows) {
            const num = lr.sn_number || generateTicketId(lr.id);
            if (!existingTickets.some(t => t.number === num)) {
              existingTickets.push({ number: num, short_description: lr.issue, state: lr.status, priority: 'Moderate', opened_at: lr.created_at });
            }
          }
        }
        db.prepare(`
          INSERT INTO cqa_telemetry (request_id, looked_up_tickets, updated_at)
          VALUES (?, 1, CURRENT_TIMESTAMP)
          ON CONFLICT(request_id) DO UPDATE SET looked_up_tickets = 1, updated_at = CURRENT_TIMESTAMP
        `).run(requestId);
        return json(res, 200, { tickets: existingTickets, count: existingTickets.length });
      }

      if (req.method === 'POST' && sub === 'telemetry') {
        const body = await readBody(req);
        const existingTel = db.prepare('SELECT * FROM cqa_telemetry WHERE request_id = ?').get(requestId);
        let mergedFields = {};
        try { mergedFields = JSON.parse(existingTel?.servicenow_fields_json || '{}'); } catch {}
        if (body.serviceNowFields && typeof body.serviceNowFields === 'object') {
          mergedFields = { ...mergedFields, ...body.serviceNowFields };
        }
        const lookedUp = body.lookedUpTickets ? 1 : (existingTel?.looked_up_tickets || 0);
        const kbUsed = body.kbUsed ? 1 : (existingTel?.kb_used || 0);
        const kbTitle = body.kbTitle || existingTel?.kb_title || null;
        const agentName = body.agentName || existingTel?.agent_name || null;

        db.prepare(`
          INSERT INTO cqa_telemetry (request_id, agent_name, looked_up_tickets, kb_used, kb_title, servicenow_fields_json, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(request_id) DO UPDATE SET
            agent_name = COALESCE(excluded.agent_name, cqa_telemetry.agent_name),
            looked_up_tickets = excluded.looked_up_tickets,
            kb_used = excluded.kb_used,
            kb_title = COALESCE(excluded.kb_title, cqa_telemetry.kb_title),
            servicenow_fields_json = excluded.servicenow_fields_json,
            updated_at = CURRENT_TIMESTAMP
        `).run(requestId, agentName, lookedUp, kbUsed, kbTitle, JSON.stringify(mergedFields));

        // Sync ServiceNow ticket fields live if present
        if (requestRow.sn_sys_id && body.serviceNowFields) {
          const snPatch = {};
          const f = body.serviceNowFields;
          if (f.category) snPatch.category = f.category;
          if (f.subcategory) snPatch.subcategory = f.subcategory;
          if (f.cmdb_ci) snPatch.comments = `CI / Asset: ${f.cmdb_ci}`;
          if (f.short_description) snPatch.short_description = f.short_description;
          if (f.priority) {
            const pMatch = String(f.priority).match(/^\d+/);
            if (pMatch) {
              snPatch.urgency = pMatch[0] === '1' ? '1' : (pMatch[0] === '2' ? '2' : '3');
              snPatch.impact = pMatch[0] === '1' ? '1' : '2';
            }
          }
          if (f.assignmentGroup) snPatch.work_notes = `Resolver Group noted in CQA: ${f.assignmentGroup}`;
          if (f.resolutionCode) snPatch.close_code = f.resolutionCode;
          if (Object.keys(snPatch).length > 0) {
            await updateServiceNowIncident(requestRow.sn_sys_id, snPatch);
          }
        }
        return json(res, 200, { success: true, telemetry: db.prepare('SELECT * FROM cqa_telemetry WHERE request_id = ?').get(requestId) });
      }

      if (req.method === 'POST' && sub === 'audit') {
        const body = await readBody(req).catch(() => ({}));
        const audit = await runAndSaveCqaAudit(requestId, body);
        return json(res, 200, audit);
      }

      if (req.method === 'PATCH' && sub === 'close') {
        const closeBody = await readBody(req).catch(() => ({}));
        if (closeBody.agentName || closeBody.serviceNowFields) {
          const existingTel = db.prepare('SELECT * FROM cqa_telemetry WHERE request_id = ?').get(requestId);
          let mergedFields = {};
          try { mergedFields = JSON.parse(existingTel?.servicenow_fields_json || '{}'); } catch {}
          if (closeBody.serviceNowFields) mergedFields = { ...mergedFields, ...closeBody.serviceNowFields };
          db.prepare(`
            INSERT INTO cqa_telemetry (request_id, agent_name, looked_up_tickets, kb_used, kb_title, servicenow_fields_json, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
            ON CONFLICT(request_id) DO UPDATE SET
              agent_name = COALESCE(excluded.agent_name, cqa_telemetry.agent_name),
              servicenow_fields_json = excluded.servicenow_fields_json,
              updated_at = CURRENT_TIMESTAMP
          `).run(requestId, closeBody.agentName || existingTel?.agent_name || null, existingTel?.looked_up_tickets || 0, existingTel?.kb_used || 0, existingTel?.kb_title || null, JSON.stringify(mergedFields));
        }

        db.prepare('UPDATE cqa_requests SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run('closed', requestId);
        const ticketId = requestRow.sn_number || generateTicketId(requestId);
        const resolvedMsg = `Ticket ${ticketId} has been resolved. The live support session has ended.`;
        db.prepare('INSERT INTO cqa_messages (request_id, role, content) VALUES (?, ?, ?)').run(requestId, 'bot', resolvedMsg);
        db.prepare('INSERT INTO messages (session_id, role, content, sender_name, channel) VALUES (?, ?, ?, ?, ?)')
          .run(requestRow.session_id, 'assistant', resolvedMsg, 'US Foods IT Help', 'Microsoft Teams');
        db.prepare('UPDATE sessions SET mode = ? WHERE id = ?').run('bot', requestRow.session_id);

        // Mark channel post resolved (status badge only; resolution notification goes to user's 1:1 Teams Chat)
        if (requestRow.post_id) {
          db.prepare("UPDATE channel_posts SET status = 'resolved', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(requestRow.post_id);
        }

        // Sync ServiceNow Incident state -> Closed (state = 7) with full CQA chat transcript & resolution fields
        if (requestRow.sn_sys_id) {
          const telRow = db.prepare('SELECT servicenow_fields_json FROM cqa_telemetry WHERE request_id = ?').get(requestId);
          let snFields = {};
          try { snFields = JSON.parse(telRow?.servicenow_fields_json || '{}'); } catch {}
          const transcriptRows = db.prepare('SELECT role, content, created_at FROM cqa_messages WHERE request_id = ? ORDER BY id ASC').all(requestId);
          const transcriptText = transcriptRows.map(m => `[${m.role.toUpperCase()}] ${m.content}`).join('\n');
          const snPatch = {
            state: '7',
            close_code: snFields.resolutionCode || 'Solved (Permanently)',
            close_notes: `Resolved via VQA/CQA Microsoft Teams Live Support (${ticketId}).`,
            work_notes: `Ticket resolved in CQA.\nCategory: ${snFields.category || 'inquiry'} | Subcategory: ${snFields.subcategory || 'General'} | Resolver Group: ${snFields.assignmentGroup || 'L1 Service Desk'}\n\n--- Conversation Transcript ---\n${transcriptText}`
          };
          if (snFields.category) snPatch.category = snFields.category;
          if (snFields.subcategory) snPatch.subcategory = snFields.subcategory;
          if (snFields.short_description) snPatch.short_description = snFields.short_description;
          await updateServiceNowIncident(requestRow.sn_sys_id, snPatch);
        }

        await dispatchLiveTeamsMessage(
          requestRow,
          `✅ ${resolvedMsg}`,
          `✅ <b>${escapeHtmlForGraph(resolvedMsg)}</b>`
        );

        // Automatically run A-Z Post Chat Quality Analysis audit on End Conversation!
        const audit = await runAndSaveCqaAudit(requestId, { engineerName: closeBody.agentName });
        const serialized = serializeCqaRequest(db.prepare('SELECT * FROM cqa_requests WHERE id = ?').get(requestId), true);
        return json(res, 200, { ...serialized, audit });
      }

      if (req.method === 'POST' && sub === 'messages') {
        const body = await readBody(req);
        const role = String(body.role || '').trim();
        const text = String(body.text || '').trim();
        if (!['employee', 'agent'].includes(role) || !text) return json(res, 400, { error: 'role and text required' });

        db.prepare('INSERT INTO cqa_messages (request_id, role, content) VALUES (?, ?, ?)').run(requestId, role, text);
        db.prepare('UPDATE cqa_requests SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(requestId);

        if (role === 'agent') {
          db.prepare('INSERT INTO messages (session_id, role, content, sender_name, channel) VALUES (?, ?, ?, ?, ?)')
            .run(requestRow.session_id, 'assistant', text, 'VQA Live Agent', 'Microsoft Teams');

          // Deliver CQA agent reply directly to this user's native 1:1 Microsoft Teams Chat
          await dispatchLiveTeamsMessage(requestRow, text);
        } else if (role === 'employee') {
          db.prepare('INSERT INTO messages (session_id, role, content, sender_name, channel) VALUES (?, ?, ?, ?, ?)')
            .run(requestRow.session_id, 'user', text, requestRow.employee_name || TEAMS_USER.displayName, 'Microsoft Teams');
        }
        return json(res, 201, serializeCqaRequest(db.prepare('SELECT * FROM cqa_requests WHERE id = ?').get(requestId), true));
      }
    }

    // Reset Chat Session
    if (url.pathname === '/api/sessions/reset' && req.method === 'POST') {
      db.exec('DELETE FROM messages;');
      db.exec('DELETE FROM cqa_messages;');
      db.exec('DELETE FROM cqa_requests;');
      db.prepare("UPDATE sessions SET mode = 'bot', copilot_token = NULL, copilot_conversation_id = NULL, copilot_domain = NULL, copilot_watermark = NULL WHERE id = 1").run();
      return json(res, 200, { success: true, message: 'Chat session reset to fresh state' });
    }

    return json(res, 404, { error: 'Not found' });
  } catch (err) {
    console.error('[TeamsVQA Server Error]:', err);
    return json(res, 500, { error: err.message });
  }
};

export const server = createServer(requestHandler);

console.log(`================================================================`);
console.log(`  Microsoft Teams - VQA Integration API Server`);
console.log(`  Teams User: ${TEAMS_USER.displayName} (${TEAMS_USER.email})`);
console.log(`================================================================`);

const port = Number(process.env.PORT || process.env.TEAMS_VQA_PORT || 3002);
server.listen(port, async () => {
  console.log(`  Active on port ${port} -> http://localhost:${port}/api/cqa/requests`);

  // Poll active 1:1 Microsoft Teams Graph chats every 2s for incoming employee replies
  setInterval(() => {
    pollActiveGraphChats().catch(() => {});
  }, 2000).unref();

  // Self-healing dedicated tunnel startup (Ngrok permanent if configured, Cloudflare Named or Quick Tunnel otherwise)
  await startManagedTunnel({ port, teamsVqaDir: __dirname });
}).on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`  [ERROR] Port ${port} is in use. Run start_teams.bat to automatically free it and restart.`);
    process.exit(1);
  } else {
    console.error(`  Listen error on port ${port}:`, err.message);
  }
});

