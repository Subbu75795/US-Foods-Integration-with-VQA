import fs from 'node:fs';
import path from 'node:path';

const b64 = fs.readFileSync('TeamsVQA/public/us_foods_b64.txt', 'utf8').trim();
let html = fs.readFileSync('TeamsVQA/public/teams-copilot.html', 'utf8');

// Replace image sources
html = html.split('/us-foods-logo.jpg').join(b64);
html = html.replace(/onerror="[^"]*"/g, '');

fs.writeFileSync('TeamsVQA/public/teams-copilot.html', html, 'utf8');
console.log('Successfully embedded base64 logo in teams-copilot.html. Total length:', html.length);

