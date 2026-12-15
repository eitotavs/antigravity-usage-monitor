# Antigravity Usage Monitor

[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](LICENSE)
[![Node.js >= 18](https://img.shields.io/badge/Node.js-%3E%3D18-3b82f6.svg)](https://nodejs.org)
[![MCP App](https://img.shields.io/badge/Antigravity%202.0-MCP%20App-a855f7.svg)](https://github.com/modelcontextprotocol/ext-apps)
[![100% Local](https://img.shields.io/badge/Privacy-100%25%20Local-22c55e.svg)](#privacy--security)

A **native local-first MCP App plugin for Google Antigravity 2.0** that brings GitHub-style activity heatmaps, daily & monthly token analytics, prompt cache savings, peak hours, and per-model breakdowns right into the Antigravity desktop sidebar.

![Antigravity Usage Monitor dashboard inside Antigravity 2.0](docs/screenshot-dark.png)

> **Why this plugin exists:** Most community token monitors for Antigravity are `.vsix` extensions built only for VS Code / Antigravity IDE, or separate external widgets. **Antigravity Usage Monitor** is built natively with the [MCP Apps SDK (`@modelcontextprotocol/ext-apps`)](https://github.com/modelcontextprotocol/ext-apps) — it lives directly inside **Antigravity 2.0's left sidebar (`global`)** and **auxiliary side pane (`aux_pane`)**, inherits your host light/dark theme automatically, and runs identically on **Windows, macOS, and Linux**.

---

## Features

- **Activity Heatmap (6 months & 1 year):** Interactive GitHub-style calendar grid with **4 color palettes** (Emerald, Ember, Ocean, Violet) tuned for both dark and light themes. Hover any day for exact numbers or click a day to inspect its conversations.
- **Daily & Monthly Stacked Charts:** Switch between **30-day daily** and **12-month monthly** consumption, broken down by **fresh input**, **output**, and **cache read** tokens — plus a 1-click toggle for **No cache** or **Messages**.
- **Prompt Cache Savings & Est. API Value:** See your cache hit rate (%) and optional equivalent API cost & dollar savings (clearly marked as reference estimates, toggleable in 1 click).
- **Interactive Model Filter:** Click any model in **Usage by Model** to filter KPIs, heatmap, charts, and conversations to that model.
- **Peak Hours & Activity Streaks:** Track your current streak, personal record, and 24-hour usage profile.
- **Current Context Window Monitor & Compaction Tracking:** Tracks last-turn context usage (`input + cache + output`) per chat and in a 200K KPI meter with visual **yellow (≥100K)** and **red (≥150K)** alerts so you know immediately when to compact or switch chats. Automatically detects `/compact` (`CHECKPOINT`) events with a **Compacted** badge and compaction counter (`↻ N×`).
- **Project Badges & Dedicated Projects Tab:** Resolves Antigravity workspace projects from `~/.gemini/config/projects/` (plus optional sidebar title/project metadata) to display clickable project pills on each chat, filter by project, and break down total tokens, share, peak context, and per-session context inside the **Projects** tab.
- **Tasks & Records Tab:** Dedicated tab highlighting your **longest single agent task** (continuous run excluding idle breaks >15m), **longest sessions**, total active work time, and **tool calls** executed.
- **Auto Live Refresh:** Automatically refreshes when switching back to the Usage Monitor tab, focusing the window, or every 60 seconds.
- **Auto EN / PT-BR Localization:** Automatically follows your Antigravity host `locale` (English or Brazilian Portuguese), with a manual toggle in the header.
- **Fast & Lightweight:** Streaming JSONL reader with file `(mtime, size)` caching, bundled into a single self-contained MCP server + single-file HTML view with zero runtime dependencies.

---

## Quick Install

**Requirements:** Node.js `>= 18` and Google Antigravity 2.0.

### Windows (PowerShell)
```powershell
irm https://raw.githubusercontent.com/eitotavs/antigravity-usage-monitor/main/install.ps1 | iex
```

### macOS / Linux (Bash)
```bash
curl -fsSL https://raw.githubusercontent.com/eitotavs/antigravity-usage-monitor/main/install.sh | bash
```

### Manual Install (from source)
```bash
git clone https://github.com/eitotavs/antigravity-usage-monitor.git
cd antigravity-usage-monitor
npm install
npm run build
npm run install:local
```

This installs the plugin into `~/.gemini/config/plugins/usage-monitor/`. Antigravity discovers new plugins automatically — no config hand-editing required.

---

## How to Open

Once installed in Google Antigravity 2.0:
1. **Full-page view:** Click **Usage Monitor** in the left sidebar.
2. **Side pane view:** Click **`+`** in the auxiliary side pane and select **Usage Monitor**.
3. **Via chat:** Ask Antigravity *"Open Usage Monitor"* or *"How many tokens did I use today?"*.

---

## Privacy & Security

- **100% local:** Reads only local Antigravity conversation transcripts from `~/.gemini/antigravity/brain/*/.system_generated/logs/transcript.jsonl` (or `transcript_full.jsonl`), local project definitions from `~/.gemini/config/projects/*.json`, and optional local metadata cache from `~/.gemini/antigravity/plugin_data/usage-monitor/conversations-meta.json`.
- **Zero telemetry / zero network calls:** The MCP App runs inside Antigravity's default strict CSP (`default-src 'none'`) with all UI code bundled inline — no external scripts, CDNs, or outbound requests.
- **Custom data path:** Override the default folder with `ANTIGRAVITY_BRAIN_DIR` or `ANTIGRAVITY_DATA_DIR` if needed.

---

## Project Structure

```text
antigravity-usage-monitor/
├── plugin/
│   ├── plugin.json           # Antigravity plugin manifest
│   ├── mcp_config.json       # MCP server entrypoint (${PLUGIN_ROOT})
│   └── assets/logo.svg       # Plugin icon
├── src/
│   └── server.mjs            # Local MCP server (streaming transcript parser + tools)
├── ui-src/
│   ├── main.js               # MCP App UI logic & rendering
│   ├── styles.css            # Host-themed responsive CSS + 4 heatmap palettes
│   ├── i18n.js               # EN / PT-BR translations
│   └── pricing.js            # Reference API cost & cache-savings estimator
├── scripts/
│   ├── build.mjs             # esbuild bundler (single-file HTML + single-file server)
│   ├── install-local.mjs     # Cross-platform installer to ~/.gemini/config/plugins/
│   └── test-mcp.mjs          # End-to-end MCP stdio & fixture test suite
├── install.ps1               # Windows 1-command installer
└── install.sh                # macOS / Linux 1-command installer
```

## Development

```bash
npm install
npm run build
npm test
npm run install:local
```

After rebuilding an already-running plugin, refresh MCP Servers in Antigravity Settings to reload the server binary (UI edits in `app.html` are picked up simply by reopening the view).

---

## Resumo em Português (PT-BR)

O **Antigravity Usage Monitor** é um plugin nativo (MCP App) 100% local para o **Google Antigravity 2.0** que adiciona um painel visual completo direto na **barra lateral esquerda** e no **painel auxiliar**, com:
- **Mapa de calor (heatmap)** de 6 meses ou 1 ano com 4 paletas de cores (Esmeralda, Fogo, Oceano, Violeta);
- **Gráficos de tokens por dia e por mês** (Entrada, Saída e Cache), com alternância para *Sem cache* e *Mensagens*;
- **Contexto atual e `/compact`:** KPI card e selo por chat com alertas em **amarelo (≥100K)** e **vermelho (≥150K)** para saber quando compactar ou trocar de chat, além de detecção automática de `/compact` (`CHECKPOINT`) com selo **Compactado** e contador (`↻ N×`);
- **Badges de projeto e aba Projetos:** identifica os projetos locais (`~/.gemini/config/projects/`) ao lado do nome de cada conversa (com filtro clicável) e agrupa consumo total, maior contexto e contexto por sessão na aba **Projetos**;
- **Economia de cache (%)**, **estimativa opcional de custo de API**, **filtro clicável por modelo**, **horários de pico**, **sequência de dias (streak)** e aba **Tarefas & Recordes** (tarefa mais longa, sessões mais longas, tempo ativo e *tool calls*);
- **Idioma automático (PT-BR / EN)** e suporte completo aos temas claro e escuro do app.

Para instalar no Windows, basta rodar no PowerShell:
```powershell
irm https://raw.githubusercontent.com/eitotavs/antigravity-usage-monitor/main/install.ps1 | iex
```

---

## License

[MIT](LICENSE)
