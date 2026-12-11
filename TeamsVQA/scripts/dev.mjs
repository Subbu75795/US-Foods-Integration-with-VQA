import '../server.mjs';
import { createServer } from 'vite';

for (let attempt = 0; attempt < 30; attempt += 1) {
  try {
    const res = await fetch('http://127.0.0.1:3002/api/health');
    if (res.ok) break;
  } catch { }
  await new Promise((resolve) => setTimeout(resolve, 100));
}

const vite = await createServer();
await vite.listen();
vite.printUrls();
