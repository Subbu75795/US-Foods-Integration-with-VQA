const { spawn } = require('child_process');
const path = require('path');

const electronExe = require('electron');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronExe, ['.'], {
  cwd: __dirname,
  env,
  stdio: 'inherit',
  windowsHide: false
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
