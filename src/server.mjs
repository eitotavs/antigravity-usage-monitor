import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const APP_URI = 'ui://usage-monitor/app.html';
const RESOURCE_MIME_TYPE = 'text/html;profile=mcp-app';
const MAX_RECENT_CONVERSATIONS = 100;
const MAX_LONGEST_TASKS = 40;
const MAX_ACTIVE_GAP_SEC = 15 * 60; // Ignore idle gaps > 15 min when computing active time

function getBrainDir() {
  if (process.env.ANTIGRAVITY_BRAIN_DIR) {
    return process.env.ANTIGRAVITY_BRAIN_DIR;
  }
  if (process.env.ANTIGRAVITY_DATA_DIR) {
    return path.join(process.env.ANTIGRAVITY_DATA_DIR, 'brain');
  }
  return path.join(os.homedir(), '.gemini', 'antigravity', 'brain');
}

function getAppHtmlPath() {
  if (process.env.USAGE_MONITOR_APP_HTML) {
    return process.env.USAGE_MONITOR_APP_HTML;
  }
  const deployedPath = path.resolve(__dirname, '..', 'ui', 'app.html');
  if (fs.existsSync(deployedPath)) {
    return deployedPath;
  }
  return path.resolve(__dirname, '..', 'dist', 'usage-monitor', 'ui', 'app.html');
}

function toLocalDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function dateKeyToUtcDay(dateKey) {
  const [y, m, d] = dateKey.split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / 86_400_000);
}

function addDaysToKey(dateKey, deltaDays) {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function extractConversationTitle(rawContent) {
  if (typeof rawContent !== 'string' || !rawContent.trim()) return '';
  let text = rawContent;

  const reqMatch = text.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i);
  if (reqMatch) {
    text = reqMatch[1];
  }

  text = text
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, ' ')
    .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!text) return '';
  return text.length > 72 ? `${text.slice(0, 71)}…` : text;
}

// File-level parse cache keyed by file path -> { mtimeMs, size, parsed }
const parseCache = new Map();

async function parseTranscriptFile(filePath, convId) {
  let stat;
  try {
    stat = await fs.promises.stat(filePath);
  } catch {
    return null;
  }

  if (!stat.isFile() || stat.size === 0) {
    return null;
  }

  const cached = parseCache.get(filePath);
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.parsed;
  }

  let title = '';
  let firstAt = null;
  let lastAt = null;
  let totalIn = 0;
  let totalOut = 0;
  let totalCache = 0;
  let totalTurns = 0;
  let totalMessages = 0;
  let totalToolCalls = 0;
  let activeDurationSec = 0;
  let prevStepMs = null;

  const taskRuns = [];
  let curRun = null;

  function flushCurrentRun() {
    if (!curRun) return;
    const durationSec = Math.max(0, Math.round((curRun.endMs - curRun.startMs) / 1000));
    if (curRun.turns > 0 || curRun.toolCalls > 0 || durationSec > 0) {
      let runModel = 'unknown';
      let bestM = -1;
      for (const [m, tok] of Object.entries(curRun.modelTok)) {
        if (tok > bestM) {
          bestM = tok;
          runModel = m;
        }
      }
      taskRuns.push({
        convId,
        prompt: curRun.prompt,
        date: curRun.date,
        startedAt: curRun.startedAt,
        durationSec,
        turns: curRun.turns,
        toolCalls: curRun.toolCalls,
        input: curRun.input,
        output: curRun.output,
        cache: curRun.cache,
        model: runModel,
      });
    }
    curRun = null;
  }

  const modelTotals = {};
  const dayBuckets = {};
  const hourBuckets = Array.from({ length: 24 }, () => ({
    input: 0,
    output: 0,
    cache: 0,
    turns: 0,
  }));

  try {
    const stream = fs.createReadStream(filePath, { encoding: 'utf8' });
    const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });

    for await (const line of rl) {
      if (!line || line[0] !== '{') continue;
      let obj;
      try {
        obj = JSON.parse(line);
      } catch {
        // Ignore partial or malformed trailing JSONL lines
        continue;
      }

      const tsRaw = obj.created_at || obj.timestamp;
      const dt = tsRaw ? new Date(tsRaw) : null;
      const validDt = dt && !Number.isNaN(dt.getTime()) ? dt : null;
      const dtMs = validDt ? validDt.getTime() : null;

      if (validDt) {
        const iso = validDt.toISOString();
        if (!firstAt || iso < firstAt) firstAt = iso;
        if (!lastAt || iso > lastAt) lastAt = iso;

        if (prevStepMs !== null) {
          const gapSec = (dtMs - prevStepMs) / 1000;
          if (gapSec > 0 && gapSec <= MAX_ACTIVE_GAP_SEC) {
            activeDurationSec += gapSec;
            const dkGap = toLocalDateKey(validDt);
            if (!dayBuckets[dkGap]) {
              dayBuckets[dkGap] = {
                input: 0,
                output: 0,
                cache: 0,
                turns: 0,
                messages: 0,
                toolCalls: 0,
                activeSec: 0,
                models: {},
              };
            }
            dayBuckets[dkGap].activeSec += gapSec;
          }
        }
        prevStepMs = dtMs;
      }

      if (obj.type === 'USER_INPUT') {
        flushCurrentRun();
        const promptText =
          typeof obj.content === 'string' ? extractConversationTitle(obj.content) : '';
        if (!title && promptText) {
          title = promptText;
        }
        totalMessages += 1;
        if (validDt) {
          const dk = toLocalDateKey(validDt);
          if (!dayBuckets[dk]) {
            dayBuckets[dk] = {
              input: 0,
              output: 0,
              cache: 0,
              turns: 0,
              messages: 0,
              toolCalls: 0,
              activeSec: 0,
              models: {},
            };
          }
          dayBuckets[dk].messages += 1;
          curRun = {
            prompt: promptText || title || `Session ${convId.slice(0, 8)}`,
            date: dk,
            startedAt: validDt.toISOString(),
            startMs: dtMs,
            endMs: dtMs,
            turns: 0,
            toolCalls: 0,
            input: 0,
            output: 0,
            cache: 0,
            modelTok: {},
          };
        }
        continue;
      }

      // Track continuous run duration (ignore idle gaps > MAX_ACTIVE_GAP_SEC)
      if (curRun && dtMs !== null) {
        const runGap = (dtMs - curRun.endMs) / 1000;
        if (runGap >= 0 && runGap <= MAX_ACTIVE_GAP_SEC) {
          curRun.endMs = dtMs;
        }
      }

      const stepToolCalls = Array.isArray(obj.tool_calls) ? obj.tool_calls.length : 0;
      if (stepToolCalls > 0) {
        totalToolCalls += stepToolCalls;
        if (curRun) curRun.toolCalls += stepToolCalls;
        if (validDt) {
          const dk = toLocalDateKey(validDt);
          if (!dayBuckets[dk]) {
            dayBuckets[dk] = {
              input: 0,
              output: 0,
              cache: 0,
              turns: 0,
              messages: 0,
              toolCalls: 0,
              activeSec: 0,
              models: {},
            };
          }
          dayBuckets[dk].toolCalls += stepToolCalls;
        }
      }

      const hasTokens =
        typeof obj.input_tokens === 'number' ||
        typeof obj.output_tokens === 'number' ||
        typeof obj.cache_read_tokens === 'number';

      if (!hasTokens) continue;

      const inTok = Math.max(0, Number(obj.input_tokens) || 0);
      const outTok = Math.max(0, Number(obj.output_tokens) || 0);
      const cacheTok = Math.max(0, Number(obj.cache_read_tokens) || 0);
      if (inTok === 0 && outTok === 0 && cacheTok === 0) continue;

      const model =
        typeof obj.model === 'string' && obj.model.trim() ? obj.model.trim() : 'unknown';

      totalIn += inTok;
      totalOut += outTok;
      totalCache += cacheTok;
      totalTurns += 1;

      if (curRun) {
        curRun.turns += 1;
        curRun.input += inTok;
        curRun.output += outTok;
        curRun.cache += cacheTok;
        curRun.modelTok[model] = (curRun.modelTok[model] || 0) + inTok + outTok + cacheTok;
      }

      if (!modelTotals[model]) {
        modelTotals[model] = { input: 0, output: 0, cache: 0, turns: 0 };
      }
      modelTotals[model].input += inTok;
      modelTotals[model].output += outTok;
      modelTotals[model].cache += cacheTok;
      modelTotals[model].turns += 1;

      if (validDt) {
        const dk = toLocalDateKey(validDt);
        if (!dayBuckets[dk]) {
          dayBuckets[dk] = {
            input: 0,
            output: 0,
            cache: 0,
            turns: 0,
            messages: 0,
            toolCalls: 0,
            activeSec: 0,
            models: {},
          };
        }
        const b = dayBuckets[dk];
        b.input += inTok;
        b.output += outTok;
        b.cache += cacheTok;
        b.turns += 1;
        if (!b.models[model]) {
          b.models[model] = { input: 0, output: 0, cache: 0, turns: 0 };
        }
        b.models[model].input += inTok;
        b.models[model].output += outTok;
        b.models[model].cache += cacheTok;
        b.models[model].turns += 1;

        const hr = validDt.getHours();
        hourBuckets[hr].input += inTok;
        hourBuckets[hr].output += outTok;
        hourBuckets[hr].cache += cacheTok;
        hourBuckets[hr].turns += 1;
      }
    }
    flushCurrentRun();
  } catch {
    return null;
  }

  let primaryModel = 'unknown';
  let bestTok = -1;
  const modelsUsed = [];
  for (const [m, stats] of Object.entries(modelTotals)) {
    modelsUsed.push(m);
    const sum = stats.input + stats.output + stats.cache;
    if (sum > bestTok) {
      bestTok = sum;
      primaryModel = m;
    }
  }

  const fallbackDate = toLocalDateKey(new Date(stat.mtimeMs));
  const activeDates = Object.keys(dayBuckets).sort();
  const convTitle = title || `Session ${convId.slice(0, 8)}`;
  const longestTaskSec = taskRuns.reduce((mx, r) => Math.max(mx, r.durationSec), 0);

  // Attach conversation title to each run
  for (const r of taskRuns) {
    r.convTitle = convTitle;
    if (!r.prompt) r.prompt = convTitle;
  }

  const parsed = {
    id: convId,
    title: convTitle,
    firstAt,
    lastAt: lastAt || new Date(stat.mtimeMs).toISOString(),
    date: lastAt ? toLocalDateKey(new Date(lastAt)) : fallbackDate,
    activeDates: activeDates.length > 0 ? activeDates : [fallbackDate],
    primaryModel,
    models: modelsUsed,
    input: totalIn,
    output: totalOut,
    cache: totalCache,
    turns: totalTurns,
    messages: totalMessages,
    toolCalls: totalToolCalls,
    activeDurationSec: Math.round(activeDurationSec),
    longestTaskSec,
    taskRuns,
    dayBuckets,
    hourBuckets,
  };

  parseCache.set(filePath, { mtimeMs: stat.mtimeMs, size: stat.size, parsed });
  return parsed;
}

export async function collectUsageData() {
  const brainDir = getBrainDir();
  const now = new Date();
  const todayKey = toLocalDateKey(now);
  const currentMonthKey = todayKey.slice(0, 7);

  const dailyMap = {};
  const hourly = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    input: 0,
    output: 0,
    cache: 0,
    turns: 0,
  }));
  const conversations = [];
  const allTaskRuns = [];
  const seenFiles = new Set();

  let scannedDirs = 0;
  let readableTranscripts = 0;
  let totalActiveSec = 0;
  let totalToolCalls = 0;

  if (fs.existsSync(brainDir)) {
    let entries = [];
    try {
      entries = await fs.promises.readdir(brainDir, { withFileTypes: true });
    } catch {
      entries = [];
    }

    const targets = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      scannedDirs += 1;
      const convId = entry.name;
      const logsDir = path.join(brainDir, convId, '.system_generated', 'logs');
      const compactPath = path.join(logsDir, 'transcript.jsonl');
      const fullPath = path.join(logsDir, 'transcript_full.jsonl');

      if (fs.existsSync(compactPath)) {
        targets.push({ convId, filePath: compactPath });
      } else if (fs.existsSync(fullPath)) {
        targets.push({ convId, filePath: fullPath });
      }
    }

    // Parse in bounded parallel batches to keep IO fast and safe
    const BATCH_SIZE = 16;
    for (let i = 0; i < targets.length; i += BATCH_SIZE) {
      const batch = targets.slice(i, i + BATCH_SIZE);
      const results = await Promise.all(
        batch.map(async ({ convId, filePath }) => {
          seenFiles.add(filePath);
          return parseTranscriptFile(filePath, convId);
        }),
      );

      for (const parsed of results) {
        if (!parsed) continue;
        readableTranscripts += 1;

        if (parsed.turns > 0 || parsed.messages > 0) {
          totalActiveSec += parsed.activeDurationSec;
          totalToolCalls += parsed.toolCalls;
          conversations.push({
            id: parsed.id,
            title: parsed.title,
            date: parsed.date,
            activeDates: parsed.activeDates,
            firstAt: parsed.firstAt,
            lastAt: parsed.lastAt,
            model: parsed.primaryModel,
            models: parsed.models,
            input: parsed.input,
            output: parsed.output,
            cache: parsed.cache,
            turns: parsed.turns,
            messages: parsed.messages,
            toolCalls: parsed.toolCalls,
            activeDurationSec: parsed.activeDurationSec,
            longestTaskSec: parsed.longestTaskSec,
          });
        }

        if (Array.isArray(parsed.taskRuns)) {
          for (const run of parsed.taskRuns) {
            if (run.durationSec > 0 || run.toolCalls > 0) {
              allTaskRuns.push(run);
            }
          }
        }

        for (const [dk, b] of Object.entries(parsed.dayBuckets)) {
          if (!dailyMap[dk]) {
            dailyMap[dk] = {
              date: dk,
              input: 0,
              output: 0,
              cache: 0,
              turns: 0,
              messages: 0,
              toolCalls: 0,
              activeSec: 0,
              conversations: 0,
              models: {},
            };
          }
          const agg = dailyMap[dk];
          agg.input += b.input;
          agg.output += b.output;
          agg.cache += b.cache;
          agg.turns += b.turns;
          agg.messages += b.messages;
          agg.toolCalls += b.toolCalls || 0;
          agg.activeSec += Math.round(b.activeSec || 0);
          agg.conversations += 1;

          for (const [m, ms] of Object.entries(b.models)) {
            if (!agg.models[m]) {
              agg.models[m] = { input: 0, output: 0, cache: 0, turns: 0 };
            }
            agg.models[m].input += ms.input;
            agg.models[m].output += ms.output;
            agg.models[m].cache += ms.cache;
            agg.models[m].turns += ms.turns;
          }
        }

        for (let h = 0; h < 24; h++) {
          hourly[h].input += parsed.hourBuckets[h].input;
          hourly[h].output += parsed.hourBuckets[h].output;
          hourly[h].cache += parsed.hourBuckets[h].cache;
          hourly[h].turns += parsed.hourBuckets[h].turns;
        }
      }
    }
  }

  // Prune stale cache entries for deleted transcripts
  for (const cachedPath of parseCache.keys()) {
    if (!seenFiles.has(cachedPath)) {
      parseCache.delete(cachedPath);
    }
  }

  const daily = Object.values(dailyMap).sort((a, b) => a.date.localeCompare(b.date));

  conversations.sort((a, b) => (b.lastAt || '').localeCompare(a.lastAt || ''));
  const recentConversations = conversations.slice(0, MAX_RECENT_CONVERSATIONS);

  allTaskRuns.sort((a, b) => b.durationSec - a.durationSec || b.toolCalls - a.toolCalls);
  const longestTasks = allTaskRuns.slice(0, MAX_LONGEST_TASKS);

  // Active streak (DST-safe UTC day stepping)
  const activeDates = new Set(
    daily.filter((d) => d.input + d.output + d.cache > 0 || d.messages > 0).map((d) => d.date),
  );

  let currentStreak = 0;
  let cursorKey = activeDates.has(todayKey) ? todayKey : addDaysToKey(todayKey, -1);
  while (activeDates.has(cursorKey)) {
    currentStreak += 1;
    cursorKey = addDaysToKey(cursorKey, -1);
  }

  // Longest streak (DST-safe UTC day diff)
  let longestStreak = 0;
  let running = 0;
  let prevDay = null;
  for (const d of daily) {
    if (d.input + d.output + d.cache === 0 && d.messages === 0) continue;
    const dayNum = dateKeyToUtcDay(d.date);
    if (prevDay !== null) {
      running = dayNum - prevDay === 1 ? running + 1 : 1;
    } else {
      running = 1;
    }
    if (running > longestStreak) longestStreak = running;
    prevDay = dayNum;
  }

  const todayStats = dailyMap[todayKey] || {
    date: todayKey,
    input: 0,
    output: 0,
    cache: 0,
    turns: 0,
    messages: 0,
    conversations: 0,
  };

  let monthIn = 0;
  let monthOut = 0;
  let monthCache = 0;
  let monthTurns = 0;
  let monthMessages = 0;
  let monthActiveDays = 0;
  for (const d of daily) {
    if (d.date.startsWith(currentMonthKey)) {
      monthIn += d.input;
      monthOut += d.output;
      monthCache += d.cache;
      monthTurns += d.turns;
      monthMessages += d.messages;
      if (d.turns > 0 || d.messages > 0) monthActiveDays += 1;
    }
  }

  return {
    generatedAt: now.toISOString(),
    todayKey,
    currentMonthKey,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'local',
    meta: {
      scannedDirs,
      readableTranscripts,
      totalConversations: conversations.length,
      currentStreak,
      longestStreak,
      totalActiveSec: Math.round(totalActiveSec),
      totalToolCalls,
    },
    quickSummary: {
      today: {
        input: todayStats.input,
        output: todayStats.output,
        cache: todayStats.cache,
        total: todayStats.input + todayStats.output + todayStats.cache,
        turns: todayStats.turns,
        messages: todayStats.messages,
        conversations: todayStats.conversations,
      },
      month: {
        input: monthIn,
        output: monthOut,
        cache: monthCache,
        total: monthIn + monthOut + monthCache,
        turns: monthTurns,
        messages: monthMessages,
        activeDays: monthActiveDays,
      },
    },
    daily,
    hourly,
    conversations: recentConversations,
    longestTasks,
  };
}

function formatCompact(n) {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

const server = new McpServer(
  {
    name: 'usage-monitor',
    version: '1.2.0',
  },
  {
    capabilities: {
      resources: {},
      tools: {},
    },
  },
);

server.registerResource(
  'usage-monitor-app',
  APP_URI,
  {
    title: 'Antigravity Usage Monitor',
    description:
      'Local-first interactive dashboard with activity heatmap, daily/monthly token charts, cache savings, and per-model breakdown.',
    mimeType: RESOURCE_MIME_TYPE,
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => {
    const htmlPath = getAppHtmlPath();
    const html = await fs.promises.readFile(htmlPath, 'utf8');
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: {
            ui: {
              prefersBorder: false,
            },
          },
        },
      ],
    };
  },
);

const RANGE_ENUM = z.enum(['today', '7d', '30d', 'month', '180d', 'all']);

server.registerTool(
  'open_usage_monitor',
  {
    title: 'Usage Monitor',
    description:
      'Open the Antigravity Usage Monitor dashboard showing your activity heatmap, daily and monthly token consumption, cache savings, per-model breakdown, and estimated API cost.',
    inputSchema: {
      range: RANGE_ENUM.optional().describe('Initial time range to display (default: 30d).'),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'global', title: 'Usage Monitor' },
          { type: 'aux_pane', title: 'Usage Monitor', hideFloatingComposer: true },
        ],
      },
    },
  },
  async (args) => {
    const data = await collectUsageData();
    const initialRange = args?.range || '30d';
    const t = data.quickSummary.today;
    const m = data.quickSummary.month;
    const summaryText = [
      `Usage Monitor updated (${data.meta.readableTranscripts} local conversations scanned).`,
      `Today (${data.todayKey}): ${formatCompact(t.total)} total tokens (${formatCompact(t.input)} input, ${formatCompact(t.output)} output, ${formatCompact(t.cache)} cached) across ${t.turns} turns.`,
      `This month (${data.currentMonthKey}): ${formatCompact(m.total)} total tokens across ${m.activeDays} active day(s). Current streak: ${data.meta.currentStreak} day(s).`,
    ].join('\n');

    return {
      content: [{ type: 'text', text: summaryText }],
      structuredContent: {
        initialRange,
        ...data,
      },
    };
  },
);

server.registerTool(
  'refresh_usage_data',
  {
    title: 'Refresh Usage Data',
    description: 'Reload local usage and token analytics for the Usage Monitor UI.',
    inputSchema: {
      forceRescan: z.boolean().optional(),
    },
    _meta: {
      ui: {
        visibility: ['app'],
      },
    },
  },
  async (args) => {
    if (args?.forceRescan) {
      parseCache.clear();
    }
    const data = await collectUsageData();
    return {
      content: [{ type: 'text', text: 'Usage data refreshed.' }],
      structuredContent: data,
    };
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
