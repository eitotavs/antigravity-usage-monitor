import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');
const distDir = path.join(root, 'dist');
const bundlePluginDir = path.join(distDir, 'usage-monitor');

fs.mkdirSync(path.join(bundlePluginDir, 'bin'), { recursive: true });
fs.mkdirSync(path.join(bundlePluginDir, 'ui'), { recursive: true });
fs.mkdirSync(path.join(bundlePluginDir, 'assets'), { recursive: true });

// 1. Bundle UI JS (including @modelcontextprotocol/ext-apps) into a single self-contained HTML
const uiResult = await esbuild.build({
  entryPoints: [path.join(root, 'ui-src', 'main.js')],
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2022'],
  write: false,
});

const jsCode = uiResult.outputFiles[0].text.replace(/<\/script>/gi, '<\\/script>');
const cssCode = fs.readFileSync(path.join(root, 'ui-src', 'styles.css'), 'utf8');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Antigravity Usage Monitor</title>
  <style>${cssCode}</style>
</head>
<body>
  <div id="app"></div>
  <div id="tooltip" class="tooltip" role="tooltip"></div>
  <script type="module">${jsCode}</script>
</body>
</html>
`;

const appHtmlOut = path.join(bundlePluginDir, 'ui', 'app.html');
fs.writeFileSync(appHtmlOut, html, 'utf8');

// 2. Bundle MCP Server (including @modelcontextprotocol/sdk + zod) into a single .mjs
const serverOut = path.join(bundlePluginDir, 'bin', 'server.mjs');
await esbuild.build({
  entryPoints: [path.join(root, 'src', 'server.mjs')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: ['node18'],
  outfile: serverOut,
  banner: {
    js: `import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);`,
  },
});

// 3. Copy plugin manifest, MCP config, logo, and README
fs.copyFileSync(path.join(root, 'plugin', 'plugin.json'), path.join(bundlePluginDir, 'plugin.json'));
fs.copyFileSync(
  path.join(root, 'plugin', 'mcp_config.json'),
  path.join(bundlePluginDir, 'mcp_config.json'),
);
fs.copyFileSync(
  path.join(root, 'plugin', 'assets', 'logo.svg'),
  path.join(bundlePluginDir, 'assets', 'logo.svg'),
);
if (fs.existsSync(path.join(root, 'README.md'))) {
  fs.copyFileSync(path.join(root, 'README.md'), path.join(bundlePluginDir, 'README.md'));
}

const appSizeKb = (Buffer.byteLength(html, 'utf8') / 1024).toFixed(1);
const srvSizeKb = (fs.statSync(serverOut).size / 1024).toFixed(1);
console.log(`Built plugin bundle at dist/usage-monitor/`);
console.log(`  ui/app.html    (${appSizeKb} KB)`);
console.log(`  bin/server.mjs (${srvSizeKb} KB)`);
