import { existsSync, readdirSync, readFileSync, writeFileSync, copyFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn, execSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const teamsVqaDir = dirname(__dirname);
const envPath = join(teamsVqaDir, '.env');
const envExamplePath = join(teamsVqaDir, '.env.example');
const packScript = join(__dirname, 'pack-usfoods.mjs');

if (!existsSync(envPath) && existsSync(envExamplePath)) {
  copyFileSync(envExamplePath, envPath);
}

function findDevTunnelBinary() {
  try {
    const out = execSync('where.exe devtunnel', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const first = out.split(/\r?\n/).map((s) => s.trim()).find(Boolean);
    if (first && existsSync(first)) return first;
  } catch {}
  const localAppData = process.env.LOCALAPPDATA || '';
  if (localAppData) {
    const wingetCandidate = join(localAppData, 'Microsoft', 'WinGet', 'Links', 'devtunnel.exe');
    if (existsSync(wingetCandidate)) return wingetCandidate;
    try {
      const pkgsDir = join(localAppData, 'Microsoft', 'WinGet', 'Packages');
      if (existsSync(pkgsDir)) {
        for (const entry of readdirSync(pkgsDir)) {
          if (entry.toLowerCase().startsWith('microsoft.devtunnel')) {
            const p = join(pkgsDir, entry, 'devtunnel.exe');
            if (existsSync(p)) return p;
          }
        }
      }
    } catch {}
  }
  return null;
}

function setEnvKey(key, value) {
  let content = existsSync(envPath) ? readFileSync(envPath, 'utf8') : '';
  const regex = new RegExp(`^${key}=.*`, 'm');
  if (regex.test(content)) {
    content = content.replace(regex, `${key}=${value}`);
  } else {
    content += `\n${key}=${value}\n`;
  }
  writeFileSync(envPath, content, 'utf8');
}

const bin = findDevTunnelBinary();
if (!bin) {
  console.error('devtunnel CLI not found. Install it via: winget install Microsoft.devtunnel');
  process.exit(1);
}

try {
  const who = execFileSync(bin, ['user', 'show'], { encoding: 'utf8' });
  if (/not logged in/i.test(who)) {
    console.log('Please sign in to Microsoft Dev Tunnels once in your browser...');
    execFileSync(bin, ['user', 'login'], { stdio: 'inherit' });
  }
} catch {
  console.log('Please sign in to Microsoft Dev Tunnels once in your browser...');
  execFileSync(bin, ['user', 'login'], { stdio: 'inherit' });
}

const TUNNEL_ALIAS = 'usfoods-vqa-tunnel';
let tunnelId = '';

try {
  const showOut = execFileSync(bin, ['show', TUNNEL_ALIAS], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const m = showOut.match(/Tunnel ID\s*:\s*([^\s\r\n]+)/i);
  if (m) tunnelId = m[1].trim();
} catch {}

if (!tunnelId) {
  console.log(`Creating persistent Dev Tunnel (${TUNNEL_ALIAS})...`);
  try {
    const createOut = execFileSync(bin, ['create', TUNNEL_ALIAS, '--allow-anonymous'], { encoding: 'utf8' });
    const m = createOut.match(/Tunnel ID\s*:\s*([^\s\r\n]+)/i);
    if (m) tunnelId = m[1].trim();
  } catch (err) {
    const createOut = execFileSync(bin, ['create', '--allow-anonymous'], { encoding: 'utf8' });
    const m = createOut.match(/Tunnel ID\s*:\s*([^\s\r\n]+)/i);
    if (m) tunnelId = m[1].trim();
  }
}

if (!tunnelId) {
  console.error('Could not determine Dev Tunnel ID.');
  process.exit(1);
}

try {
  execFileSync(bin, ['port', 'create', tunnelId, '-p', '3002', '--protocol', 'http'], {
    stdio: 'ignore'
  });
} catch {
  // Port 3002 may already exist on the reused tunnel
}

console.log(`Tunnel ID: ${tunnelId} — probing permanent HTTPS URL...`);

const hostChild = spawn(bin, ['host', tunnelId], {
  stdio: ['ignore', 'pipe', 'pipe'],
  windowsHide: true
});

let permanentUrl = '';
const timeout = setTimeout(() => {
  try { hostChild.kill(); } catch {}
  console.error('Timed out waiting for Dev Tunnel permanent URL.');
  process.exit(1);
}, 25000);

const onData = (buf) => {
  const text = buf.toString('utf8');
  if (!permanentUrl) {
    const match = text.match(/https:\/\/[a-z0-9-]+-3002\.[a-z0-9-]+\.devtunnels\.ms/i)
      || text.match(/https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.devtunnels\.ms/i);
    if (match) {
      permanentUrl = match[0].trim().replace(/\/$/, '');
      clearTimeout(timeout);
      try { hostChild.kill(); } catch {}
      setEnvKey('DEVTUNNEL_ID', tunnelId);
      setEnvKey('PUBLIC_BASE_URL', permanentUrl);
      setEnvKey('AUTO_CLOUDFLARE', 'false');
      setEnvKey('LOCK_TEAMS_ZIP', 'true');
      execFileSync(process.execPath, [packScript, permanentUrl, '--bump'], { stdio: 'inherit' });
      console.log('');
      console.log('================================================================');
      console.log(`PERMANENT URL LOCKED: ${permanentUrl}`);
      console.log(`DEVTUNNEL_ID SAVED:   ${tunnelId}`);
      console.log('US-Foods-IT-Help.zip has been built ONE final time for this PC.');
      console.log('Tip: Open that URL once in your browser & click Continue (if shown),');
      console.log('upload US-Foods-IT-Help.zip in Teams once, then anytime you run:');
      console.log('  node TeamsVQA/server.mjs');
      console.log('it activates with the EXACT same permanent URL (no re-upload ever).');
      console.log('================================================================');
      process.exit(0);
    }
  }
};

hostChild.stdout.on('data', onData);
hostChild.stderr.on('data', onData);
