import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');
const srcDir = path.join(root, 'dist', 'usage-monitor');

if (!fs.existsSync(path.join(srcDir, 'plugin.json'))) {
  console.error('Build output not found. Run `npm run build` first.');
  process.exit(1);
}

const targetBase = process.env.ANTIGRAVITY_PLUGINS_DIR || path.join(os.homedir(), '.gemini', 'config', 'plugins');
const destDir = path.join(targetBase, 'usage-monitor');

fs.mkdirSync(destDir, { recursive: true });
fs.cpSync(srcDir, destDir, { recursive: true, force: true });

console.log(`Installed Antigravity Usage Monitor to:\n  ${destDir}`);
console.log('');
console.log('Next steps:');
console.log('  1. Open Google Antigravity 2.0');
console.log('  2. Click "Usage Monitor" in the left sidebar (or "+" in the side pane)');
console.log('  3. If updating an already running instance, refresh MCP Servers in Settings');
