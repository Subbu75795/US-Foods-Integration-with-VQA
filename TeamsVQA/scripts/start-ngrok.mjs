import ngrok from '@ngrok/ngrok';

const authtoken = process.env.NGROK_AUTHTOKEN || '';
const domain = process.env.NGROK_DOMAIN || '';

async function main() {
  if (!authtoken || !domain) {
    console.error('Set NGROK_AUTHTOKEN and NGROK_DOMAIN in TeamsVQA/.env first.');
    process.exit(1);
  }
  try {
    const listener = await ngrok.forward({
      addr: 3002,
      authtoken,
      domain
    });
    console.log(`SUCCESS: Ngrok tunnel established at: ${listener.url()}`);
    process.stdin.resume();
  } catch (err) {
    console.error('FAILED to establish ngrok tunnel:', err);
    process.exit(1);
  }
}

main();
