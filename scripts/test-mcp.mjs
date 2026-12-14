import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const root = path.resolve(__dirname, '..');
const pluginDist = path.join(root, 'dist', 'usage-monitor');

function toIsoDaysAgo(daysAgo, hour = 14, minute = 15, second = 0) {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, minute, second, 0);
  return d.toISOString();
}

// Create synthetic fixture brain directory to verify parsing, streaks, corrupted lines, and multi-day sessions
const tmpBrain = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-monitor-test-'));

try {
  // 1. Healthy multi-day conversation with two models + corrupted trailing line
  const c1Logs = path.join(tmpBrain, 'conv-alpha', '.system_generated', 'logs');
  fs.mkdirSync(c1Logs, { recursive: true });
  const c1Lines = [
    JSON.stringify({
      type: 'USER_INPUT',
      source: 'USER_EXPLICIT',
      created_at: toIsoDaysAgo(2, 10),
      content: '<USER_REQUEST>\nBuild a dashboard\n</USER_REQUEST><ADDITIONAL_METADATA>ignored</ADDITIONAL_METADATA>',
    }),
    JSON.stringify({
      type: 'PLANNER_RESPONSE',
      source: 'MODEL',
      created_at: toIsoDaysAgo(2, 10, 18, 30),
      model: 'gemini-4-neon-high',
      input_tokens: 1000,
      cache_read_tokens: 500,
      output_tokens: 200,
      tool_calls: [{ name: 'read_file' }, { name: 'edit_file' }],
    }),
    JSON.stringify({
      type: 'USER_INPUT',
      source: 'USER_EXPLICIT',
      created_at: toIsoDaysAgo(1, 15, 0, 0),
      content: 'Refactor analytics module',
    }),
    JSON.stringify({
      type: 'PLANNER_RESPONSE',
      source: 'MODEL',
      created_at: toIsoDaysAgo(1, 15, 5, 0),
      model: 'claude-3-7-sonnet',
      input_tokens: 2000,
      cache_read_tokens: 4000,
      output_tokens: 600,
      tool_calls: [{ name: 'run_command' }],
    }),
    '{"broken_json_line_simulating_active_write": ',
  ];
  fs.writeFileSync(path.join(c1Logs, 'transcript.jsonl'), c1Lines.join('\n'), 'utf8');

  // 2. Today conversation using fallback transcript_full.jsonl
  const c2Logs = path.join(tmpBrain, 'conv-beta', '.system_generated', 'logs');
  fs.mkdirSync(c2Logs, { recursive: true });
  const c2Lines = [
    JSON.stringify({
      type: 'USER_INPUT',
      source: 'USER_EXPLICIT',
      created_at: toIsoDaysAgo(0, 9),
      content: 'Quick question about MCP Apps',
    }),
    JSON.stringify({
      type: 'PLANNER_RESPONSE',
      source: 'MODEL',
      created_at: toIsoDaysAgo(0, 9),
      model: 'gemini-4-neon-high',
      input_tokens: 500,
      cache_read_tokens: 1500,
      output_tokens: 100,
    }),
  ];
  fs.writeFileSync(path.join(c2Logs, 'transcript_full.jsonl'), c2Lines.join('\n'), 'utf8');

  // 3. Empty dir and empty file (must be ignored safely)
  const c3Logs = path.join(tmpBrain, 'conv-empty', '.system_generated', 'logs');
  fs.mkdirSync(c3Logs, { recursive: true });
  fs.writeFileSync(path.join(c3Logs, 'transcript.jsonl'), '', 'utf8');
  fs.mkdirSync(path.join(tmpBrain, 'conv-no-logs'), { recursive: true });

  // Launch bundled MCP server over stdio
  const child = spawn(process.execPath, [path.join(pluginDist, 'bin', 'server.mjs')], {
    env: {
      ...process.env,
      ANTIGRAVITY_BRAIN_DIR: tmpBrain,
      USAGE_MONITOR_APP_HTML: path.join(pluginDist, 'ui', 'app.html'),
    },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  let stderr = '';
  child.stderr.on('data', (d) => (stderr += d.toString()));

  let buf = '';
  const waiters = new Map();
  child.stdout.on('data', (chunk) => {
    buf += chunk.toString();
    const lines = buf.split('\n');
    buf = lines.pop() || '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined) {
        const fn = waiters.get(msg.id);
        if (fn) {
          waiters.delete(msg.id);
          fn(msg);
        }
      }
    }
  });

  let nextId = 1;
  const sendReq = (method, params = {}) => {
    const id = nextId++;
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${method}`)), 8000);
      waiters.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
    });
  };
  const sendNotif = (method, params = {}) => {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  };

  try {
    const init = await sendReq('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'test-suite', version: '1.0.0' },
    });
    assert.ok(init.result?.capabilities?.resources, 'Server must advertise resources capability');
    assert.ok(init.result?.capabilities?.tools, 'Server must advertise tools capability');
    sendNotif('notifications/initialized');

    const toolsRes = await sendReq('tools/list');
    const tools = toolsRes.result?.tools || [];
    const openTool = tools.find((x) => x.name === 'open_usage_monitor');
    const refreshTool = tools.find((x) => x.name === 'refresh_usage_data');
    assert.ok(openTool, 'open_usage_monitor tool missing');
    assert.ok(refreshTool, 'refresh_usage_data tool missing');
    assert.equal(openTool._meta?.ui?.resourceUri, 'ui://usage-monitor/app.html');
    assert.equal(openTool._meta?.['com.google.antigravity/ui']?.entrypoints?.length, 2);
    assert.deepEqual(refreshTool._meta?.ui?.visibility, ['app']);

    const resourcesRes = await sendReq('resources/list');
    const appRes = (resourcesRes.result?.resources || []).find(
      (r) => r.uri === 'ui://usage-monitor/app.html',
    );
    assert.ok(appRes, 'UI resource missing');
    assert.equal(appRes.mimeType, 'text/html;profile=mcp-app');

    const readRes = await sendReq('resources/read', { uri: 'ui://usage-monitor/app.html' });
    const html = readRes.result?.contents?.[0]?.text || '';
    assert.ok(html.length > 5000, 'Bundled app.html unexpectedly small');
    assert.ok(html.length < 10 * 1024 * 1024, 'Bundled app.html exceeds 10 MiB limit');
    assert.ok(!/<script[^>]+src=/i.test(html), 'app.html must be self-contained (no external script src)');

    // Test entrypoint empty-args invocation `{}`
    const callRes = await sendReq('tools/call', { name: 'open_usage_monitor', arguments: {} });
    assert.ok(!callRes.result?.isError, 'open_usage_monitor returned isError');
    const sc = callRes.result?.structuredContent;
    assert.ok(sc, 'Missing structuredContent');
    assert.equal(sc.meta.readableTranscripts, 2, 'Should read 2 non-empty transcripts');
    assert.equal(sc.meta.currentStreak, 3, 'Should detect 3-day consecutive streak');
    assert.equal(sc.meta.longestStreak, 3, 'Longest streak should be 3');
    assert.equal(sc.quickSummary.today.input, 500);
    assert.equal(sc.quickSummary.today.output, 100);
    assert.equal(sc.quickSummary.today.cache, 1500);
    assert.equal(sc.quickSummary.today.turns, 1);

    const alphaConv = sc.conversations.find((c) => c.id === 'conv-alpha');
    assert.ok(alphaConv, 'conv-alpha missing');
    assert.equal(alphaConv.title, 'Build a dashboard', 'Should strip tags cleanly from title');
    assert.equal(alphaConv.activeDates.length, 2, 'Multi-day session should record 2 activeDates');
    assert.equal(alphaConv.models.length, 2, 'Should record both models used in conv-alpha');
    assert.equal(alphaConv.toolCalls, 3, 'Should count 3 tool calls across conv-alpha');
    assert.equal(alphaConv.activeDurationSec, 510, 'Should sum 210s + 300s active work ignoring overnight gap');
    assert.equal(alphaConv.longestTaskSec, 300, 'Longest single run in conv-alpha should be 300s');

    assert.ok(Array.isArray(sc.longestTasks) && sc.longestTasks.length >= 2, 'longestTasks should be populated');
    assert.equal(sc.longestTasks[0].durationSec, 300, 'Top longest task should be 300s');
    assert.equal(sc.longestTasks[0].prompt, 'Refactor analytics module');
    assert.equal(sc.longestTasks[1].durationSec, 210, 'Second longest task should be 210s');
    assert.equal(sc.meta.totalToolCalls, 3, 'Meta totalToolCalls should be 3');

    // Test app-only refresh tool
    const refreshRes = await sendReq('tools/call', {
      name: 'refresh_usage_data',
      arguments: { forceRescan: true },
    });
    assert.ok(!refreshRes.result?.isError, 'refresh_usage_data returned isError');
    assert.equal(refreshRes.result?.structuredContent?.meta?.readableTranscripts, 2);

    assert.equal(stderr.trim(), '', `Unexpected server stderr: ${stderr}`);
    console.log('ALL MCP APP TESTS PASSED (initialize, tools, resources, CSP check, fixtures, streaks, refresh)');
  } finally {
    child.kill();
  }
} finally {
  fs.rmSync(tmpBrain, { recursive: true, force: true });
}
