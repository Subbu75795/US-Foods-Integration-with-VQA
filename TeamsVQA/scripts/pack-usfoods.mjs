import { readFileSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { execSync } from 'node:child_process';

try { process.loadEnvFile(join(dirname(fileURLToPath(import.meta.url)), '..', '.env')); } catch {}

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const teamsVqaDir = join(__dirname, '..');
const pkgDir = join(teamsVqaDir, 'usfoods-teams-app');
const manifestPath = join(pkgDir, 'manifest.json');

const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));

const args = process.argv.slice(2);
const shouldBump = args.includes('--bump');
const newUrl = args.find(a => !a.startsWith('--'))?.trim();

if (shouldBump && manifest.version) {
  const parts = String(manifest.version).split('.').map(n => parseInt(n, 10) || 0);
  while (parts.length < 3) parts.push(0);
  parts[2] += 1;
  manifest.version = parts.join('.');
}
if (newUrl) {
  let cleanUrl = newUrl;
  if (!cleanUrl.startsWith('http')) cleanUrl = 'https://' + cleanUrl;
  if (!cleanUrl.endsWith('/')) cleanUrl += '/';

  const domain = new URL(cleanUrl).hostname;
  const tabUrl = `${cleanUrl}?upn={userPrincipalName}&name={userDisplayName}&tid={tid}`;

  manifest.developer.websiteUrl = cleanUrl;
  manifest.staticTabs[0].contentUrl = tabUrl;
  manifest.staticTabs[0].websiteUrl = tabUrl;
  manifest.configurableTabs[0].configurationUrl = `${cleanUrl}config.html`;

  manifest.validDomains = (manifest.validDomains || []).filter(d => {
    if (!d || d.startsWith('*.')) return false;
    if (d === domain) return true;
    return !/\.(trycloudflare\.com|lhr\.life|ngrok-free\.(app|dev)|ngrok\.io)$/i.test(d);
  });
  manifest.validDomains = [domain, ...manifest.validDomains.filter(d => d !== domain)];
  manifest.validDomains = Array.from(new Set(manifest.validDomains)).slice(0, 16);
}

// Automatically attach Azure Bot configuration when MICROSOFT_APP_ID is provided
const botAppId = String(process.env.MICROSOFT_APP_ID || '').trim();
if (botAppId) {
  manifest.bots = [
    {
      botId: botAppId,
      scopes: ['personal', 'team', 'groupChat'],
      supportsFiles: false,
      isNotificationOnly: false
    }
  ];
  console.log(`Attached Azure Bot ID ${botAppId} to US Foods manifest.`);
} else {
  delete manifest.bots;
}

writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');

const zipName = 'US-Foods-IT-Help.zip';
const localZip = join(teamsVqaDir, zipName);
const rootZip = join(teamsVqaDir, '..', zipName);

execSync(
  `python -c "import zipfile, os; z = zipfile.ZipFile(r'${localZip}', 'w', zipfile.ZIP_DEFLATED); [z.write(os.path.join(r'${pkgDir}', f), f) for f in ['manifest.json', 'color.png', 'outline.png'] if os.path.exists(os.path.join(r'${pkgDir}', f))]; z.close()"`
);
console.log(`Created US Foods Teams package: ${localZip}`);

if (existsSync(localZip)) {
  copyFileSync(localZip, rootZip);
  console.log(`Copied US Foods Teams package to root: ${rootZip}`);
}
