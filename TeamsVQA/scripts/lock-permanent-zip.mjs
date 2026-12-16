import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const teamsVqaDir = dirname(__dirname);
const envPath = join(teamsVqaDir, '.env');
const packScript = join(__dirname, 'pack-usfoods.mjs');

const inputUrl = process.argv.slice(2).find((a) => !a.startsWith('--'))?.trim();
if (!inputUrl) {
  console.error('Usage: npm run teams:lock-zip -- https://your-permanent-domain.com');
  process.exit(1);
}

let cleanUrl = inputUrl;
if (!/^https?:\/\//i.test(cleanUrl)) cleanUrl = `https://${cleanUrl}`;
cleanUrl = cleanUrl.replace(/\/+$/, '');

if (/\.(trycloudflare\.com|lhr\.life)$/i.test(new URL(cleanUrl).hostname)) {
  console.error('Error: Provide a permanent static domain (Render, Azure App Service, company server, or Cloudflare Named Tunnel) — not a temporary quick tunnel URL.');
  process.exit(1);
}

function setEnvKey(content, key, value) {
  const regex = new RegExp(`^${key}=.*`, 'm');
  if (regex.test(content)) {
    return content.replace(regex, `${key}=${value}`);
  }
  return `${content.trimEnd()}\n${key}=${value}\n`;
}

if (existsSync(envPath)) {
  let content = readFileSync(envPath, 'utf8');
  content = setEnvKey(content, 'PUBLIC_BASE_URL', cleanUrl);
  content = setEnvKey(content, 'LOCK_TEAMS_ZIP', 'true');
  writeFileSync(envPath, content, 'utf8');
}

execFileSync(process.execPath, [packScript, cleanUrl, '--bump'], { stdio: 'inherit' });
console.log(`\nLocked permanent Teams URL -> ${cleanUrl}`);
console.log('Upload US-Foods-IT-Help.zip once in Microsoft Teams; it will never change or need re-upload.');
