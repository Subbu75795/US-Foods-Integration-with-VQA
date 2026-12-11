import { readFileSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { execSync } from 'node:child_process';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const teamsVqaDir = join(__dirname, '..');
const pkgDir = join(teamsVqaDir, 'teams-app-package');
const manifestPath = join(pkgDir, 'manifest.json');

const newUrl = process.argv[2]?.trim();
if (newUrl) {
  let cleanUrl = newUrl;
  if (!cleanUrl.startsWith('http')) cleanUrl = 'https://' + cleanUrl;
  if (!cleanUrl.endsWith('/')) cleanUrl += '/';

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));
  const domain = new URL(cleanUrl).hostname;

  manifest.developer.websiteUrl = cleanUrl;
  manifest.staticTabs[0].contentUrl = cleanUrl;
  manifest.staticTabs[0].websiteUrl = cleanUrl;

  if (!manifest.validDomains.includes(domain)) {
    manifest.validDomains.unshift(domain);
  }
  manifest.validDomains = Array.from(new Set(manifest.validDomains)).slice(0, 16);

  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), 'utf-8');
  console.log(`Updated manifest.json with contentUrl: ${cleanUrl}`);
}

const zipName = 'ACT-FAST-IT-HELP.zip';
const localZip = join(teamsVqaDir, zipName);
const rootZip = join(teamsVqaDir, '..', zipName);

try {
  execSync(`python -c "import zipfile, os; z = zipfile.ZipFile(r'${localZip}', 'w', zipfile.ZIP_DEFLATED); [z.write(os.path.join(r'${pkgDir}', f), f) for f in ['manifest.json', 'color.png', 'outline.png']]; z.close()"`);
  console.log(`Created zip: ${localZip}`);
  copyFileSync(localZip, rootZip);
  console.log(`Copied zip to project root: ${rootZip}`);
} catch (err) {
  console.error('Failed to create zip package:', err.message);
}
