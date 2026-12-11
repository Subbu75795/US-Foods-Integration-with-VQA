// src/utils/sendTokenToElectron.ts
export async function sendTokenToElectron(token: string) {
  try {
    await fetch('http://localhost:4545/token', {
      method: 'POST',
      body: JSON.stringify({ token }),
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err) {
    // Optionally show a warning if Electron is not running
    console.warn('Electron not running or not listening on localhost:4545');
  }
}
