import {
  App,
  applyDocumentTheme,
  applyHostFonts,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';
import { TRANSLATIONS, detectLang } from './i18n.js';
import { estimateModelCost, formatUsd } from './pricing.js';

const state = {
  data: null,
  lang: detectLang(),
  langManual: false,
  activeTab: 'overview', // overview | projects | tasks
  range: '30d', // today | 7d | 30d | month | 180d | all
  metric: 'total', // total | nocache | messages
  palette: 'green', // green | fire | blue | purple
  heatmapWeeks: 26, // 26 | 52
  chartMode: 'daily', // daily | monthly
  projectSort: 'tokens', // tokens | recent | context
  collapsedProjects: new Set(),
  showCost: true,
  selectedModel: null,
  selectedProject: null,
  selectedDate: null,
  loading: true,
  refreshing: false,
  error: null,
};

const MODEL_COLORS = ['#3b82f6', '#10b981', '#a855f7', '#f59e0b', '#ec4899', '#06b6d4'];
const PALETTES = ['green', 'fire', 'blue', 'purple'];
const CONTEXT_WARN_TOKENS = 100_000;
const CONTEXT_DANGER_TOKENS = 150_000;
const CONTEXT_SCALE_MAX = 200_000;

function getContextStatus(tokens, isCompacted = false) {
  if (isCompacted) return 'compacted';
  const n = Number(tokens) || 0;
  if (n <= 0) return 'none';
  if (n >= CONTEXT_DANGER_TOKENS) return 'danger';
  if (n >= CONTEXT_WARN_TOKENS) return 'warn';
  return 'ok';
}

function getContextStatusLabel(status, tr) {
  if (status === 'compacted') return tr.ctxStatusCompacted;
  if (status === 'danger') return tr.ctxStatusDanger;
  if (status === 'warn') return tr.ctxStatusWarn;
  if (status === 'ok') return tr.ctxStatusOk;
  return '—';
}

function renderContextIcon(status) {
  if (status === 'compacted') {
    return `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>`;
  }
  if (status === 'danger') {
    return `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>`;
  }
  if (status === 'warn') {
    return `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`;
  }
  return `<span class="ctx-dot ${status}" aria-hidden="true"></span>`;
}

function buildContextTooltipHtml(conv, tr) {
  const ctxTok = Number(conv.lastContextTokens) || 0;
  const status = getContextStatus(ctxTok, conv.compacted);
  const compCount = Number(conv.compactionCount) || 0;
  const lt = conv.lastTurn;
  if (conv.compacted) {
    return `
      <div class="tooltip-title">${escapeHtml(tr.ctxLastTurnTitle)} · ${escapeHtml(getContextStatusLabel(status, tr))}</div>
      ${ctxTok > 0 ? `<div><strong>~${formatFull(ctxTok)}</strong> ${tr.tokensUnit}</div>` : ''}
      <div>${escapeHtml(tr.ctxCompactedHint)}</div>
      ${compCount > 1 ? `<div style="opacity:0.8;margin-top:2px;">${escapeHtml(tr.ctxCompactedHistory(compCount))}</div>` : ''}
    `;
  }
  if (!ctxTok || !lt) {
    return `<div class="tooltip-title">${escapeHtml(tr.ctxLastTurnTitle)}</div><div>${escapeHtml(tr.ctxNoData)}</div>`;
  }
  return `
    <div class="tooltip-title">${escapeHtml(tr.ctxLastTurnTitle)} · ${escapeHtml(getContextStatusLabel(status, tr))}</div>
    <div><strong>${formatFull(ctxTok)}</strong> ${tr.tokensUnit}</div>
    <div>${escapeHtml(tr.ctxBreakdown(formatCompact(lt.input), formatCompact(lt.cache), formatCompact(lt.output)))}</div>
    ${compCount > 0 ? `<div style="color:var(--ctx-compacted-text);margin-top:2px;">${escapeHtml(tr.ctxCompactedHistory(compCount))}</div>` : ''}
    <div style="opacity:0.75;margin-top:2px;">${escapeHtml(tr.ctxThresholdHint)}</div>
  `;
}

function getConvProjectId(conv) {
  return conv?.projectId || 'outside-of-project';
}

function getConvProjectName(conv, tr) {
  if (conv?.projectName) return conv.projectName;
  const pid = getConvProjectId(conv);
  if (pid === 'outside-of-project') return tr.outsideProject;
  return pid.slice(0, 8);
}

function renderFolderIcon() {
  return `<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>`;
}

function renderConvRow(c, tr, { showProject = true } = {}) {
  const tot = c.input + c.output + c.cache;
  const noCache = c.input + c.output;
  const durText = c.activeDurationSec > 0 ? ` · ${formatDuration(c.activeDurationSec)}` : '';
  const ctxTok = Number(c.lastContextTokens) || 0;
  const ctxStatus = getContextStatus(ctxTok, c.compacted);
  const compCount = Number(c.compactionCount) || 0;
  const rowAlertClass =
    ctxStatus === 'danger' ? ' conv-danger' : ctxStatus === 'warn' ? ' conv-warn' : '';
  const ctxBadgeHtml = c.compacted
    ? `<span class="ctx-badge ctx-compacted" data-ctx-conv="${escapeHtml(c.id)}">${renderContextIcon('compacted')} ${escapeHtml(tr.ctxCompactedBadge)}${ctxTok > 0 ? ` · ~${formatCompact(ctxTok)}` : ''}</span>`
    : ctxTok > 0
      ? `<span class="ctx-badge ctx-${ctxStatus}" data-ctx-conv="${escapeHtml(c.id)}">${renderContextIcon(ctxStatus)} ${formatCompact(ctxTok)} ${tr.ctxShort}</span>`
      : `<span class="ctx-badge ctx-none" data-ctx-conv="${escapeHtml(c.id)}">—</span>`;
  const compactedSubTag =
    !c.compacted && compCount > 0
      ? `<span class="compacted-tag" title="${escapeHtml(tr.ctxCompactedHistory(compCount))}">↻ ${compCount}×</span>`
      : '';

  const pid = getConvProjectId(c);
  const pName = getConvProjectName(c, tr);
  const isOutside = pid === 'outside-of-project';
  const isProjActive = state.selectedProject === pid;
  const projectPillHtml = showProject
    ? `<button type="button" class="project-pill${isOutside ? ' outside' : ''}${isProjActive ? ' active' : ''}" data-project-filter="${escapeHtml(pid)}" title="${escapeHtml(pName)}">${renderFolderIcon()}<span class="project-pill-label">${escapeHtml(pName)}</span></button>`
    : '';

  return `
    <div class="conv-row${rowAlertClass}" title="${tr.inputLabel}: ${formatFull(c.input)} | ${tr.outputLabel}: ${formatFull(c.output)} | ${tr.cacheLabel}: ${formatFull(c.cache)}">
      <div style="min-width:0;">
        <div class="conv-title-row">
          <div class="conv-title" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</div>
          ${projectPillHtml}
        </div>
        <div class="conv-sub">${formatDateLocal(c.date)} · ${tr.turns(c.turns)} · ${c.messages} msgs${durText}${compactedSubTag}</div>
      </div>
      <span class="badge">${escapeHtml(formatModelName(c.model))}</span>
      ${ctxBadgeHtml}
      <div class="conv-tokens">
        ${formatCompact(state.metric === 'nocache' ? noCache : tot)}
        <div class="conv-tokens-sub">${state.metric === 'nocache' ? tr.noCacheUnit : tr.tokensUnit}</div>
      </div>
    </div>
  `;
}

function t() {
  return TRANSLATIONS[state.lang] || TRANSLATIONS.en;
}

function formatCompact(n) {
  const num = Number(n) || 0;
  if (num >= 1_000_000_000) return `${(num / 1_000_000_000).toFixed(2)}B`;
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(2)}M`;
  if (num >= 1_000) return `${(num / 1_000).toFixed(1)}K`;
  return num.toLocaleString(state.lang);
}

function formatFull(n) {
  return (Number(n) || 0).toLocaleString(state.lang);
}

function formatDuration(totalSec) {
  const s = Math.max(0, Math.round(Number(totalSec) || 0));
  if (s < 60) return `${s}s`;
  const hours = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  return secs > 0 ? `${mins}m ${secs}s` : `${mins}m`;
}

function formatModelName(raw) {
  if (!raw || raw === 'unknown') return t().unknownModel;
  const parts = String(raw)
    .split(/[-_]/g)
    .filter(Boolean);
  const formatted = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (/^\d+(\.\d+)?$/.test(p)) {
      formatted.push(p);
    } else if (
      ['high', 'low', 'medium', 'fast', 'lite'].includes(p.toLowerCase()) &&
      i === parts.length - 1
    ) {
      formatted.push(`(${p[0].toUpperCase()}${p.slice(1).toLowerCase()})`);
    } else {
      formatted.push(p[0].toUpperCase() + p.slice(1));
    }
  }
  return formatted.join(' ');
}

function formatDateLocal(dateKey) {
  if (!dateKey) return '';
  const d = new Date(`${dateKey}T12:00:00`);
  return d.toLocaleDateString(state.lang, {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function toLocalDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Extract daily numbers respecting optional selectedModel filter
function projectDayRecord(rec, selectedModel) {
  if (!rec) return null;
  if (!selectedModel) return rec;
  const m = rec.models?.[selectedModel];
  if (!m) {
    return {
      date: rec.date,
      input: 0,
      output: 0,
      cache: 0,
      turns: 0,
      messages: 0,
      conversations: 0,
      models: {},
    };
  }
  return {
    date: rec.date,
    input: m.input || 0,
    output: m.output || 0,
    cache: m.cache || 0,
    turns: m.turns || 0,
    messages: m.turns || 0,
    conversations: rec.conversations || 0,
    models: { [selectedModel]: m },
  };
}

function getMetricValue(item) {
  if (!item) return 0;
  if (state.metric === 'nocache') return (item.input || 0) + (item.output || 0);
  if (state.metric === 'messages') return item.messages || item.turns || 0;
  return (item.input || 0) + (item.output || 0) + (item.cache || 0);
}

function getRangeBounds(todayKey, range) {
  const today = new Date(`${todayKey}T12:00:00`);
  if (range === 'today') return { startKey: todayKey, endKey: todayKey };
  if (range === '7d') {
    const s = new Date(today);
    s.setDate(s.getDate() - 6);
    return { startKey: toLocalDateKey(s), endKey: todayKey };
  }
  if (range === '30d') {
    const s = new Date(today);
    s.setDate(s.getDate() - 29);
    return { startKey: toLocalDateKey(s), endKey: todayKey };
  }
  if (range === 'month') {
    return { startKey: `${todayKey.slice(0, 7)}-01`, endKey: todayKey };
  }
  if (range === '180d') {
    const s = new Date(today);
    s.setDate(s.getDate() - 179);
    return { startKey: toLocalDateKey(s), endKey: todayKey };
  }
  return { startKey: '0000-01-01', endKey: '9999-12-31' };
}

// Tooltip helpers
const tooltipEl = document.getElementById('tooltip');

function showTooltip(event, html) {
  tooltipEl.innerHTML = html;
  tooltipEl.classList.add('visible');
  moveTooltip(event);
}

function moveTooltip(event) {
  const pad = 12;
  const rect = tooltipEl.getBoundingClientRect();
  let x = event.clientX + 14;
  let y = event.clientY + 14;
  if (x + rect.width + pad > window.innerWidth) {
    x = Math.max(pad, event.clientX - rect.width - 14);
  }
  if (y + rect.height + pad > window.innerHeight) {
    y = Math.max(pad, event.clientY - rect.height - 14);
  }
  tooltipEl.style.left = `${x}px`;
  tooltipEl.style.top = `${y}px`;
}

function hideTooltip() {
  tooltipEl.classList.remove('visible');
}

function buildHeatmapHtml(dailyMap, todayKey, weeksCount) {
  const tr = t();
  const today = new Date(`${todayKey}T12:00:00`);
  const endDow = today.getDay();
  const totalDays = (weeksCount - 1) * 7 + (endDow + 1);
  const start = new Date(today);
  start.setDate(today.getDate() - (totalDays - 1));

  const weeks = [];
  const allValues = [];
  const cursor = new Date(start);

  for (let w = 0; w < weeksCount; w++) {
    const col = [];
    for (let d = 0; d < 7; d++) {
      if (cursor > today) {
        col.push(null);
      } else {
        const key = toLocalDateKey(cursor);
        const rec = projectDayRecord(dailyMap.get(key) || null, state.selectedModel);
        const val = getMetricValue(rec);
        if (val > 0) allValues.push(val);
        col.push({ key, rec, val, month: cursor.getMonth(), dom: cursor.getDate() });
      }
      cursor.setDate(cursor.getDate() + 1);
    }
    weeks.push(col);
  }

  allValues.sort((a, b) => a - b);
  const q1 = allValues[Math.floor(allValues.length * 0.25)] || 1;
  const q2 = allValues[Math.floor(allValues.length * 0.5)] || 2;
  const q3 = allValues[Math.floor(allValues.length * 0.78)] || 3;

  function levelFor(v) {
    if (!v || v <= 0) return 0;
    if (v <= q1) return 1;
    if (v <= q2) return 2;
    if (v <= q3) return 3;
    return 4;
  }

  // Month labels with anti-overlap spacing (>= 3 weeks apart)
  const monthLabels = [];
  let lastMonth = -1;
  let lastLabelWeek = -10;
  for (let w = 0; w < weeks.length; w++) {
    const firstValid = weeks[w].find((c) => c !== null);
    if (!firstValid) continue;
    if (firstValid.month !== lastMonth) {
      if ((w === 0 || firstValid.dom <= 7) && w - lastLabelWeek >= 3) {
        monthLabels.push({ week: w, label: tr.months[firstValid.month] });
        lastLabelWeek = w;
      }
      lastMonth = firstValid.month;
    }
  }

  const monthHtml = monthLabels
    .map((m) => `<span class="heatmap-month-label" style="left:${m.week * 16}px">${m.label}</span>`)
    .join('');

  const weeksHtml = weeks
    .map((col) => {
      const cells = col
        .map((c) => {
          if (!c) return '<div class="heat-cell empty"></div>';
          const lvl = levelFor(c.val);
          const sel = state.selectedDate === c.key ? ' selected' : '';
          return `<div class="heat-cell${sel}" data-date="${c.key}" data-level="${lvl}"></div>`;
        })
        .join('');
      return `<div class="heatmap-week">${cells}</div>`;
    })
    .join('');

  return `
    <div class="heatmap-wrap">
      <div class="heatmap-inner">
        <div class="heatmap-months">${monthHtml}</div>
        <div class="heatmap-body">
          <div class="heatmap-days-axis">
            <span></span>
            <span>${tr.weekdaysShort[0]}</span>
            <span></span>
            <span>${tr.weekdaysShort[1]}</span>
            <span></span>
            <span>${tr.weekdaysShort[2]}</span>
            <span></span>
          </div>
          <div class="heatmap-grid" id="heatmap-grid">${weeksHtml}</div>
        </div>
      </div>
    </div>
    <div class="heatmap-footer">
      <span>${tr.heatmapFooter(allValues.length, weeksCount)}</span>
      <div class="heatmap-legend">
        <span>${tr.less}</span>
        <span class="legend-box" style="background:var(--heat-0)"></span>
        <span class="legend-box" style="background:var(--heat-1)"></span>
        <span class="legend-box" style="background:var(--heat-2)"></span>
        <span class="legend-box" style="background:var(--heat-3)"></span>
        <span class="legend-box" style="background:var(--heat-4)"></span>
        <span>${tr.more}</span>
      </div>
    </div>
  `;
}

function buildBarChartHtml(projectedDaily, dailyMap, todayKey) {
  const tr = t();
  const showCache = state.metric === 'total';
  const showMessages = state.metric === 'messages';
  const points = [];

  if (state.chartMode === 'daily') {
    const today = new Date(`${todayKey}T12:00:00`);
    for (let i = 29; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(today.getDate() - i);
      const key = toLocalDateKey(d);
      const rec = projectDayRecord(dailyMap.get(key) || null, state.selectedModel);
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      points.push({
        key,
        label: state.lang === 'pt-BR' ? `${dd}/${mm}` : `${mm}/${dd}`,
        fullLabel: formatDateLocal(key),
        input: rec?.input || 0,
        output: rec?.output || 0,
        cache: rec?.cache || 0,
        messages: rec?.messages || 0,
        turns: rec?.turns || 0,
      });
    }
  } else {
    const today = new Date(`${todayKey}T12:00:00`);
    const monthBuckets = new Map();
    for (const d of projectedDaily) {
      const mk = d.date.slice(0, 7);
      const cur = monthBuckets.get(mk) || { input: 0, output: 0, cache: 0, messages: 0, turns: 0 };
      cur.input += d.input;
      cur.output += d.output;
      cur.cache += d.cache;
      cur.messages += d.messages;
      cur.turns += d.turns;
      monthBuckets.set(mk, cur);
    }
    for (let i = 11; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth() - i, 1);
      const mk = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const rec = monthBuckets.get(mk);
      points.push({
        key: mk,
        label: tr.months[d.getMonth()],
        fullLabel: tr.ofYear(tr.months[d.getMonth()], d.getFullYear()),
        input: rec?.input || 0,
        output: rec?.output || 0,
        cache: rec?.cache || 0,
        messages: rec?.messages || 0,
        turns: rec?.turns || 0,
      });
    }
  }

  const totals = points.map((p) =>
    showMessages ? p.messages || p.turns : p.input + p.output + (showCache ? p.cache : 0),
  );
  const maxVal = Math.max(1, ...totals);
  const labelEvery = points.length > 15 ? 5 : 1;

  const yTicks = [maxVal, Math.round(maxVal * 0.66), Math.round(maxVal * 0.33), 0];

  const colsHtml = points
    .map((p, idx) => {
      const total = totals[idx];
      const totalPct = total > 0 ? Math.max(2, (total / maxVal) * 100) : 0;

      let segments = '';
      if (total > 0) {
        if (showMessages) {
          segments = `<div class="bar-seg-in" style="height:100%"></div>`;
        } else {
          const inPct = (p.input / total) * 100;
          const outPct = (p.output / total) * 100;
          const cachePct = showCache ? (p.cache / total) * 100 : 0;
          segments = `
            ${inPct > 0 ? `<div class="bar-seg-in" style="height:${inPct.toFixed(2)}%"></div>` : ''}
            ${outPct > 0 ? `<div class="bar-seg-out" style="height:${outPct.toFixed(2)}%"></div>` : ''}
            ${cachePct > 0 ? `<div class="bar-seg-cache" style="height:${cachePct.toFixed(2)}%"></div>` : ''}
          `;
        }
      }

      return `
        <div class="bar-col-wrap" data-idx="${idx}">
          <div class="bar-stack" style="height:${totalPct.toFixed(2)}%">${segments}</div>
        </div>
      `;
    })
    .join('');

  const xAxisHtml = points
    .map((p, idx) => {
      const show = idx % labelEvery === 0 || idx === points.length - 1;
      return `<div class="bar-xlabel">${show ? escapeHtml(p.label) : ''}</div>`;
    })
    .join('');

  const legendHtml = showMessages
    ? `<div class="chart-legend"><span><span class="dot dot-in"></span>${tr.legendMsgs}</span></div>`
    : `<div class="chart-legend">
         <span><span class="dot dot-in"></span>${tr.legendInput}</span>
         <span><span class="dot dot-out"></span>${tr.legendOutput}</span>
         ${showCache ? `<span><span class="dot dot-cache"></span>${tr.legendCache}</span>` : ''}
       </div>`;

  return {
    points,
    html: `
      <div class="bar-chart-shell">
        <div class="bar-chart-yaxis">
          ${yTicks.map((v) => `<span>${formatCompact(v)}</span>`).join('')}
        </div>
        <div class="bar-chart-main">
          <div class="bar-chart-plot" id="bar-chart-plot">
            <div class="bar-grid-line" style="top:0%"></div>
            <div class="bar-grid-line" style="top:33.3%"></div>
            <div class="bar-grid-line" style="top:66.6%"></div>
            ${colsHtml}
          </div>
          <div class="bar-chart-xaxis">${xAxisHtml}</div>
        </div>
      </div>
      ${legendHtml}
    `,
  };
}

function render() {
  document.documentElement.setAttribute('data-palette', state.palette);
  document.documentElement.setAttribute('lang', state.lang);

  const root = document.getElementById('app');
  const tr = t();

  if (state.loading && !state.data) {
    root.innerHTML = `
      <div class="container">
        <div class="empty-state">
          <div style="font-size:15px;font-weight:600;margin-bottom:6px;">${tr.loadingTitle}</div>
          <div>${tr.loadingSub}</div>
        </div>
      </div>
    `;
    return;
  }

  if (state.error && !state.data) {
    root.innerHTML = `
      <div class="container">
        <div class="empty-state">
          <div style="font-size:15px;font-weight:600;margin-bottom:6px;">${tr.errorTitle}</div>
          <div>${escapeHtml(state.error)}</div>
        </div>
      </div>
    `;
    return;
  }

  const data = state.data;

  // Empty state if no transcripts exist yet
  if (!data || (data.daily.length === 0 && data.conversations.length === 0)) {
    root.innerHTML = `
      <div class="container">
        <div class="empty-state">
          <div style="font-size:16px;font-weight:650;margin-bottom:8px;">${tr.emptyTitle}</div>
          <div style="margin-bottom:16px;">${tr.emptySub}</div>
          <button class="btn-pill" id="refresh-btn">${tr.refresh}</button>
        </div>
      </div>
    `;
    document.getElementById('refresh-btn')?.addEventListener('click', () => triggerRefresh(true));
    return;
  }

  const dailyMap = new Map(data.daily.map((d) => [d.date, d]));
  const projectedDaily = data.daily.map((d) => projectDayRecord(d, state.selectedModel));
  const bounds = getRangeBounds(data.todayKey, state.range);

  const filteredRawDaily = data.daily.filter(
    (d) => d.date >= bounds.startKey && d.date <= bounds.endKey,
  );
  const filteredProjected = projectedDaily.filter(
    (d) => d.date >= bounds.startKey && d.date <= bounds.endKey,
  );

  // Model list is always computed from filteredRawDaily so user can switch models easily
  const modelMap = new Map();
  for (const d of filteredRawDaily) {
    for (const [m, ms] of Object.entries(d.models || {})) {
      const cur = modelMap.get(m) || { model: m, input: 0, output: 0, cache: 0, turns: 0 };
      cur.input += ms.input;
      cur.output += ms.output;
      cur.cache += ms.cache;
      cur.turns += ms.turns;
      modelMap.set(m, cur);
    }
  }
  const models = Array.from(modelMap.values()).sort((a, b) => getMetricValue(b) - getMetricValue(a));
  const modelsTotal = models.reduce((acc, m) => acc + getMetricValue(m), 0) || 1;

  // Range totals & cost estimate (respecting selectedModel!)
  let rangeIn = 0;
  let rangeOut = 0;
  let rangeCache = 0;
  let rangeMessages = 0;
  let estCost = 0;
  let estSaved = 0;

  for (const d of filteredProjected) {
    rangeIn += d.input;
    rangeOut += d.output;
    rangeCache += d.cache;
    rangeMessages += d.messages;
    for (const [m, ms] of Object.entries(d.models || {})) {
      const est = estimateModelCost(m, ms.input, ms.output, ms.cache);
      estCost += est.cost;
      estSaved += est.saved;
    }
  }

  // Today & month (respecting selectedModel!)
  const todayRec = projectDayRecord(dailyMap.get(data.todayKey) || null, state.selectedModel) || {
    input: 0,
    output: 0,
    cache: 0,
    turns: 0,
    messages: 0,
  };
  const todayTotal = todayRec.input + todayRec.output + todayRec.cache;

  let monthIn = 0;
  let monthOut = 0;
  let monthCache = 0;
  let monthTurns = 0;
  let monthActiveDays = 0;
  for (const d of projectedDaily) {
    if (d.date.startsWith(data.currentMonthKey)) {
      monthIn += d.input;
      monthOut += d.output;
      monthCache += d.cache;
      monthTurns += d.turns;
      if (d.turns > 0 || d.messages > 0) monthActiveDays += 1;
    }
  }
  const monthTotal = monthIn + monthOut + monthCache;
  const monthDailyAvg = monthActiveDays > 0 ? Math.round(monthTotal / monthActiveDays) : 0;

  const cacheDenom = rangeIn + rangeCache;
  const cacheHitPct = cacheDenom > 0 ? Math.round((rangeCache / cacheDenom) * 100) : 0;

  const updatedTime = new Date(data.generatedAt).toLocaleTimeString(state.lang, {
    hour: '2-digit',
    minute: '2-digit',
  });

  // Active model & project filter banners
  const selectedProjectLabel = state.selectedProject
    ? state.selectedProject === 'outside-of-project'
      ? tr.outsideProject
      : (data.projects || []).find((p) => p.id === state.selectedProject)?.name ||
        data.conversations.find((c) => getConvProjectId(c) === state.selectedProject)?.projectName ||
        state.selectedProject.slice(0, 8)
    : '';

  const modelFilterBannerHtml = state.selectedModel
    ? `
      <div class="filter-banner">
        <div>
          <span>${tr.filterModelPrefix}</span>
          <strong>${escapeHtml(formatModelName(state.selectedModel))}</strong>
        </div>
        <button class="btn-link" id="clear-model-btn">${tr.clearFilter}</button>
      </div>
    `
    : '';

  const projectFilterBannerHtml = state.selectedProject
    ? `
      <div class="filter-banner">
        <div>
          <span>${tr.filterProjectPrefix}</span>
          <strong>${escapeHtml(selectedProjectLabel)}</strong>
        </div>
        <button class="btn-link" id="clear-project-btn">${tr.clearFilter}</button>
      </div>
    `
    : '';

  const filterBannerHtml = modelFilterBannerHtml + projectFilterBannerHtml;

  const errorBannerHtml =
    state.error && state.data
      ? `
      <div class="error-banner">
        <span>${tr.refreshErrorPrefix} ${escapeHtml(state.error)}</span>
        <button class="btn-link" id="dismiss-error-btn">${tr.close}</button>
      </div>
    `
      : '';

  // Day detail drawer
  let dayDetailHtml = '';
  if (state.selectedDate) {
    const rec = projectDayRecord(dailyMap.get(state.selectedDate) || null, state.selectedModel);
    if (rec && rec.input + rec.output + rec.cache + rec.messages > 0) {
      const tot = rec.input + rec.output + rec.cache;
      dayDetailHtml = `
        <div class="day-detail">
          <div>
            <strong>${formatDateLocal(state.selectedDate)}</strong>
            <div class="day-detail-stats" style="margin-top:4px;">
              <span>${tr.totalLabel}: <strong>${formatFull(tot)}</strong></span>
              <span><span class="dot dot-in"></span>${tr.inputLabel}: ${formatCompact(rec.input)}</span>
              <span><span class="dot dot-out"></span>${tr.outputLabel}: ${formatCompact(rec.output)}</span>
              <span><span class="dot dot-cache"></span>${tr.cacheLabel}: ${formatCompact(rec.cache)}</span>
              <span>${tr.turns(rec.turns)}</span>
            </div>
          </div>
          <button class="btn-link" id="clear-day-btn">${tr.clearDay}</button>
        </div>
      `;
    } else {
      dayDetailHtml = `
        <div class="day-detail">
          <div><strong>${formatDateLocal(state.selectedDate)}</strong> — ${tr.noActivity}</div>
          <button class="btn-link" id="clear-day-btn">${tr.close}</button>
        </div>
      `;
    }
  }

  const chartBuilt = buildBarChartHtml(projectedDaily, dailyMap, data.todayKey);

  // Hourly histogram
  const hourlyVals = data.hourly.map((h) => getMetricValue(h));
  const maxHour = Math.max(1, ...hourlyVals);
  let peakHourIdx = 0;
  hourlyVals.forEach((v, idx) => {
    if (v > hourlyVals[peakHourIdx]) peakHourIdx = idx;
  });
  const hourlyHtml = data.hourly
    .map((h, idx) => {
      const val = hourlyVals[idx];
      const pct = Math.max(val > 0 ? 4 : 2, Math.round((val / maxHour) * 100));
      const isPeak = idx === peakHourIdx && val > 0 ? ' peak' : '';
      return `
        <div class="hour-col${isPeak}" data-hour="${idx}">
          <div class="hour-bar" style="height:${pct}%"></div>
        </div>
      `;
    })
    .join('');

  // Filtered conversations
  const convMap = new Map(data.conversations.map((c) => [c.id, c]));
  const filteredConvs = data.conversations
    .filter((c) => {
      if (state.selectedModel) {
        const used = Array.isArray(c.models) ? c.models.includes(state.selectedModel) : c.model === state.selectedModel;
        if (!used) return false;
      }
      if (state.selectedProject && getConvProjectId(c) !== state.selectedProject) {
        return false;
      }
      if (state.selectedDate) {
        const dates = Array.isArray(c.activeDates) ? c.activeDates : [c.date];
        return dates.includes(state.selectedDate);
      }
      return c.date >= bounds.startKey && c.date <= bounds.endKey;
    })
    .slice(0, 14);

  const latestContextConv =
    data.conversations.find((c) => {
      if (state.selectedModel) {
        const used = Array.isArray(c.models) ? c.models.includes(state.selectedModel) : c.model === state.selectedModel;
        if (!used) return false;
      }
      if (state.selectedProject && getConvProjectId(c) !== state.selectedProject) {
        return false;
      }
      return c.compacted || (Number(c.lastContextTokens) || 0) > 0;
    }) || null;

  const latestCtxTok = Number(latestContextConv?.lastContextTokens) || 0;
  const latestCtxStatus = getContextStatus(latestCtxTok, latestContextConv?.compacted);
  const latestCtxPct = latestCtxTok > 0 ? Math.min(100, Math.max(3, Math.round((latestCtxTok / CONTEXT_SCALE_MAX) * 100))) : 0;
  const contextCardClass =
    latestCtxStatus === 'compacted'
      ? ' ctx-card-compacted'
      : latestCtxStatus === 'danger'
        ? ' ctx-card-danger'
        : latestCtxStatus === 'warn'
          ? ' ctx-card-warn'
          : '';
  const contextValClass =
    latestCtxStatus === 'compacted'
      ? ' ctx-val-compacted'
      : latestCtxStatus === 'danger'
        ? ' ctx-val-danger'
        : latestCtxStatus === 'warn'
          ? ' ctx-val-warn'
          : '';
  const contextKpiValue = latestContextConv?.compacted
    ? latestCtxTok > 0
      ? `~${formatCompact(latestCtxTok)}`
      : tr.ctxCompactedBadge
    : latestCtxTok > 0
      ? formatCompact(latestCtxTok)
      : '—';

  const contextCardHtml = `
    <div class="card ctx-card${contextCardClass}" id="ctx-kpi-card" data-conv-id="${latestContextConv ? escapeHtml(latestContextConv.id) : ''}">
      <div class="kpi-label">
        <span>${tr.kpiContext}</span>
        <span class="ctx-status-pill ${latestCtxStatus}">${renderContextIcon(latestCtxStatus)} ${escapeHtml(getContextStatusLabel(latestCtxStatus, tr))}</span>
      </div>
      <div class="kpi-value${contextValClass}">${contextKpiValue}</div>
      <div class="ctx-meter-track" aria-hidden="true">
        <div class="ctx-meter-fill ${latestCtxStatus}" style="width:${latestCtxPct}%"></div>
        <div class="ctx-meter-tick" style="left:50%" title="100K"></div>
        <div class="ctx-meter-tick" style="left:75%" title="150K"></div>
      </div>
      <div class="kpi-meta">
        <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${latestContextConv ? escapeHtml(latestContextConv.title) : escapeHtml(tr.ctxNoData)}</span>
      </div>
    </div>
  `;

  const convsHtml =
    filteredConvs.length === 0
      ? `<div class="empty-state" style="padding:18px 0;">${tr.noConvs}</div>`
      : filteredConvs.map((c) => renderConvRow(c, tr, { showProject: true })).join('');

  // Projects tab calculations (filtered by active range & optional model)
  const projectGroupMap = new Map();
  for (const c of data.conversations) {
    if (state.selectedModel) {
      const used = Array.isArray(c.models) ? c.models.includes(state.selectedModel) : c.model === state.selectedModel;
      if (!used) continue;
    }
    if (state.selectedProject && getConvProjectId(c) !== state.selectedProject) {
      continue;
    }
    if (c.date < bounds.startKey || c.date > bounds.endKey) continue;

    const pid = getConvProjectId(c);
    const pName = getConvProjectName(c, tr);
    let grp = projectGroupMap.get(pid);
    if (!grp) {
      grp = {
        id: pid,
        name: pName,
        isOutside: pid === 'outside-of-project',
        input: 0,
        output: 0,
        cache: 0,
        turns: 0,
        messages: 0,
        activeDurationSec: 0,
        estCost: 0,
        maxContextTokens: 0,
        warnSessions: 0,
        dangerSessions: 0,
        lastAt: c.lastAt || '',
        sessions: [],
      };
      projectGroupMap.set(pid, grp);
    }

    grp.input += c.input || 0;
    grp.output += c.output || 0;
    grp.cache += c.cache || 0;
    grp.turns += c.turns || 0;
    grp.messages += c.messages || 0;
    grp.activeDurationSec += c.activeDurationSec || 0;
    grp.estCost += estimateModelCost(c.model, c.input, c.output, c.cache).cost;
    const ctxTok = Number(c.lastContextTokens) || 0;
    if (ctxTok > grp.maxContextTokens) grp.maxContextTokens = ctxTok;
    const ctxSt = getContextStatus(ctxTok, c.compacted);
    if (ctxSt === 'danger') grp.dangerSessions += 1;
    else if (ctxSt === 'warn') grp.warnSessions += 1;
    if ((c.lastAt || '') > grp.lastAt) grp.lastAt = c.lastAt || '';
    grp.sessions.push(c);
  }

  const projectGroups = Array.from(projectGroupMap.values());
  const projectMetricTotal =
    projectGroups.reduce((acc, g) => acc + getMetricValue(g), 0) || 1;

  projectGroups.sort((a, b) => {
    if (state.projectSort === 'recent') {
      return (b.lastAt || '').localeCompare(a.lastAt || '');
    }
    if (state.projectSort === 'context') {
      return b.maxContextTokens - a.maxContextTokens || getMetricValue(b) - getMetricValue(a);
    }
    return getMetricValue(b) - getMetricValue(a);
  });

  for (const g of projectGroups) {
    g.sessions.sort((a, b) => {
      if (state.projectSort === 'context') {
        return (Number(b.lastContextTokens) || 0) - (Number(a.lastContextTokens) || 0);
      }
      return (b.lastAt || '').localeCompare(a.lastAt || '');
    });
  }

  const namedProjectGroups = projectGroups.filter((g) => !g.isOutside);
  const topProjectGroup =
    projectGroups
      .slice()
      .sort((a, b) => getMetricValue(b) - getMetricValue(a))[0] || null;
  const totalProjectSessions = projectGroups.reduce((acc, g) => acc + g.sessions.length, 0);
  const totalDangerSessions = projectGroups.reduce((acc, g) => acc + g.dangerSessions, 0);
  const totalWarnSessions = projectGroups.reduce((acc, g) => acc + g.warnSessions, 0);

  const projectsTabChip =
    projectGroups.length > 0 ? `<span class="tab-chip">${namedProjectGroups.length || projectGroups.length}</span>` : '';

  const projectCardsHtml =
    projectGroups.length === 0
      ? `<section class="card"><div class="empty-state" style="padding:20px 0;">${tr.noProjectsInPeriod}</div></section>`
      : projectGroups
          .map((g) => {
            const val = getMetricValue(g);
            const pct = Math.max(1, Math.round((val / projectMetricTotal) * 100));
            const maxCtxStatus = getContextStatus(g.maxContextTokens);
            const isCollapsed = state.collapsedProjects.has(g.id);
            const durText = g.activeDurationSec > 0 ? ` · ${formatDuration(g.activeDurationSec)}` : '';
            const costText = state.showCost ? ` · ${formatUsd(g.estCost)}` : '';
            const maxCtxBadge =
              g.maxContextTokens > 0
                ? `<span class="ctx-status-pill ${maxCtxStatus}">${renderContextIcon(maxCtxStatus)} ${tr.maxContextLabel} ${formatCompact(g.maxContextTokens)}</span>`
                : '';
            const sessionsHtml = g.sessions
              .map((s) => renderConvRow(s, tr, { showProject: false }))
              .join('');

            return `
              <section class="card project-card${isCollapsed ? ' collapsed' : ''}">
                <button type="button" class="project-card-header" data-project-toggle="${escapeHtml(g.id)}" aria-expanded="${!isCollapsed}">
                  <div class="project-head-left">
                    <div class="project-name-row">
                      <svg class="project-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <polyline points="6 9 12 15 18 9"/>
                      </svg>
                      ${renderFolderIcon()}
                      <span class="project-name${g.isOutside ? ' outside' : ''}">${escapeHtml(g.name)}</span>
                      ${maxCtxBadge}
                    </div>
                    <div class="project-meta">
                      <span>${tr.sessionsUnit(g.sessions.length)} · ${tr.turns(g.turns)}${durText}</span>
                      <span>· ${tr.projectShare(pct)}${costText}</span>
                    </div>
                  </div>
                  <div class="project-head-right">
                    <div class="project-tokens-val">${formatCompact(val)}</div>
                    <div class="project-tokens-sub">
                      <span class="dot dot-in"></span>${formatCompact(g.input)}
                      · <span class="dot dot-out"></span>${formatCompact(g.output)}
                      ${state.metric !== 'nocache' ? `· <span class="dot dot-cache"></span>${formatCompact(g.cache)}` : ''}
                    </div>
                  </div>
                </button>
                <div class="project-share-track" aria-hidden="true">
                  <div class="project-share-fill" style="width:${pct}%"></div>
                </div>
                <div class="project-sessions">
                  <div class="conv-list">${sessionsHtml}</div>
                </div>
              </section>
            `;
          })
          .join('');

  const projectAlertSummary = [];
  if (totalDangerSessions > 0) projectAlertSummary.push(`${totalDangerSessions} ≥150K`);
  if (totalWarnSessions > 0) projectAlertSummary.push(`${totalWarnSessions} ≥100K`);

  const projectsTabHtml = `
    <section class="kpi-grid">
      <div class="card">
        <div class="kpi-label">
          <span>${tr.projectsActiveKpi}</span>
          <span>${tr.rangeLabels[state.range]}</span>
        </div>
        <div class="kpi-value">${namedProjectGroups.length}</div>
        <div class="kpi-meta">
          <span>${tr.sessionsUnit(totalProjectSessions)}</span>
        </div>
      </div>

      <div class="card">
        <div class="kpi-label">
          <span>${tr.topProjectKpi}</span>
          <span>${tr.rangeLabels[state.range]}</span>
        </div>
        <div class="kpi-value">${topProjectGroup ? formatCompact(getMetricValue(topProjectGroup)) : '0'}</div>
        <div class="kpi-meta">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${topProjectGroup ? escapeHtml(topProjectGroup.name) : '—'}</span>
        </div>
      </div>

      <div class="card">
        <div class="kpi-label">
          <span>${tr.projectSessionsKpi}</span>
          <span>${tr.rangeLabels[state.range]}</span>
        </div>
        <div class="kpi-value">${totalProjectSessions}</div>
        <div class="kpi-meta">
          <span>${projectAlertSummary.length > 0 ? projectAlertSummary.join(' · ') : escapeHtml(tr.ctxStatusOk)}</span>
        </div>
      </div>
    </section>

    <div class="projects-toolbar">
      <div class="section-hint ctx-legend-hint">
        <span>${escapeHtml(tr.ctxLastTurnTitle)}:</span>
        <span><span class="ctx-dot ok"></span>&lt;100K</span>
        <span><span class="ctx-dot warn"></span>&ge;100K</span>
        <span><span class="ctx-dot danger"></span>&ge;150K</span>
      </div>
      <div class="segmented" role="group" aria-label="Sort projects">
        <button data-project-sort="tokens" class="${state.projectSort === 'tokens' ? 'active' : ''}">${tr.sortByTokens}</button>
        <button data-project-sort="recent" class="${state.projectSort === 'recent' ? 'active' : ''}">${tr.sortByRecent}</button>
        <button data-project-sort="context" class="${state.projectSort === 'context' ? 'active' : ''}">${tr.sortByContext}</button>
      </div>
    </div>

    ${projectCardsHtml}
  `;

  // Tasks & Records tab calculations (filtered by active range & optional model)
  const filteredTasks = (data.longestTasks || []).filter((r) => {
    if (state.selectedModel && r.model !== state.selectedModel) return false;
    return r.date >= bounds.startKey && r.date <= bounds.endKey;
  });
  const topTask = filteredTasks[0] || null;
  const maxTaskSec = Math.max(1, topTask?.durationSec || 1);

  const rangeSessions = data.conversations
    .filter((c) => {
      if (state.selectedModel) {
        const used = Array.isArray(c.models)
          ? c.models.includes(state.selectedModel)
          : c.model === state.selectedModel;
        if (!used) return false;
      }
      return c.date >= bounds.startKey && c.date <= bounds.endKey;
    })
    .slice()
    .sort((a, b) => (b.activeDurationSec || 0) - (a.activeDurationSec || 0));

  const topSession = rangeSessions[0] || null;
  const maxSessionSec = Math.max(1, topSession?.activeDurationSec || 1);

  let rangeActiveSec = 0;
  let rangeToolCalls = 0;
  let rangeActiveDayCount = 0;
  for (const d of filteredRawDaily) {
    rangeActiveSec += d.activeSec || 0;
    rangeToolCalls += d.toolCalls || 0;
    if ((d.activeSec || 0) > 0 || d.turns > 0) rangeActiveDayCount += 1;
  }
  const avgActivePerDaySec =
    rangeActiveDayCount > 0 ? Math.round(rangeActiveSec / rangeActiveDayCount) : 0;

  const topTaskTabChip = topTask ? `<span class="tab-chip">${formatDuration(topTask.durationSec)}</span>` : '';

  const tasksHeroHtml = topTask
    ? `
      <section class="hero-record">
        <div class="hero-record-left">
          <div class="hero-kicker">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="9"/>
              <polyline points="12 7 12 12 15 15"/>
            </svg>
            ${tr.longestTaskHero}
          </div>
          <div class="hero-prompt">${escapeHtml(topTask.prompt)}</div>
          <div class="hero-meta">
            <span>${formatDateLocal(topTask.date)}</span>
            <span class="badge">${escapeHtml(formatModelName(topTask.model))}</span>
            <span>${tr.toolCallsUnit(topTask.toolCalls || 0)}</span>
            <span>· ${tr.turns(topTask.turns || 0)}</span>
            <span>· ${formatCompact((topTask.input || 0) + (topTask.output || 0) + (topTask.cache || 0))} ${tr.tokensUnit}</span>
          </div>
        </div>
        <div class="hero-duration">
          <div class="hero-duration-val">${formatDuration(topTask.durationSec)}</div>
          <div class="hero-duration-sub">${tr.longestTaskSub}</div>
        </div>
      </section>
    `
    : `<section class="card section-card"><div class="empty-state" style="padding:20px 0;">${tr.noTasksInPeriod}</div></section>`;

  const longestTasksListHtml =
    filteredTasks.length === 0
      ? `<div class="empty-state" style="padding:18px 0;">${tr.noTasksInPeriod}</div>`
      : filteredTasks
          .slice(0, 15)
          .map((r, idx) => {
            const pct = Math.max(3, Math.round((r.durationSec / maxTaskSec) * 100));
            const rankCls = idx === 0 ? ' top1' : idx === 1 ? ' top2' : idx === 2 ? ' top3' : '';
            const totTok = (r.input || 0) + (r.output || 0) + (r.cache || 0);
            const convSuffix =
              r.convTitle && r.convTitle !== r.prompt
                ? `<span>${tr.inConversation} ${escapeHtml(r.convTitle)}</span>`
                : '';
            return `
              <div class="rank-item">
                <div class="rank-top">
                  <span class="rank-num${rankCls}">#${idx + 1}</span>
                  <div style="min-width:0;">
                    <div class="rank-title" title="${escapeHtml(r.prompt)}">${escapeHtml(r.prompt)}</div>
                    <div class="rank-sub">
                      <span>${formatDateLocal(r.date)}</span>
                      <span>${escapeHtml(formatModelName(r.model))}</span>
                      <span>${tr.toolCallsUnit(r.toolCalls || 0)}</span>
                      <span>${tr.turns(r.turns || 0)}</span>
                      <span>${formatCompact(totTok)} ${tr.tokensUnit}</span>
                      ${convSuffix}
                    </div>
                  </div>
                  <div class="rank-dur">${formatDuration(r.durationSec)}</div>
                </div>
                <div class="rank-bar-track">
                  <div class="rank-bar-fill" style="width:${pct}%"></div>
                </div>
              </div>
            `;
          })
          .join('');

  const longestSessionsListHtml =
    rangeSessions.length === 0
      ? `<div class="empty-state" style="padding:18px 0;">${tr.noConvs}</div>`
      : rangeSessions
          .slice(0, 10)
          .map((c, idx) => {
            const dur = c.activeDurationSec || 0;
            const pct = Math.max(3, Math.round((dur / maxSessionSec) * 100));
            const rankCls = idx === 0 ? ' top1' : idx === 1 ? ' top2' : idx === 2 ? ' top3' : '';
            const totTok = c.input + c.output + c.cache;
            const peakText = c.longestTaskSec > 0 ? `<span>${tr.peakRun(formatDuration(c.longestTaskSec))}</span>` : '';
            return `
              <div class="rank-item">
                <div class="rank-top">
                  <span class="rank-num${rankCls}">#${idx + 1}</span>
                  <div style="min-width:0;">
                    <div class="rank-title" title="${escapeHtml(c.title)}">${escapeHtml(c.title)}</div>
                    <div class="rank-sub">
                      <span>${formatDateLocal(c.date)}</span>
                      <span>${escapeHtml(formatModelName(c.model))}</span>
                      ${peakText}
                      <span>${tr.toolCallsUnit(c.toolCalls || 0)}</span>
                      <span>${formatCompact(totTok)} ${tr.tokensUnit}</span>
                    </div>
                  </div>
                  <div class="rank-dur">${formatDuration(dur)}</div>
                </div>
                <div class="rank-bar-track">
                  <div class="rank-bar-fill" style="width:${pct}%"></div>
                </div>
              </div>
            `;
          })
          .join('');

  const tasksTabHtml = `
    ${tasksHeroHtml}

    <section class="kpi-grid">
      <div class="card">
        <div class="kpi-label">
          <span>${tr.longestSessionKpi}</span>
          <span>${tr.rangeLabels[state.range]}</span>
        </div>
        <div class="kpi-value">${topSession ? formatDuration(topSession.activeDurationSec || 0) : '0s'}</div>
        <div class="kpi-meta">
          <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${topSession ? escapeHtml(topSession.title) : '—'}</span>
        </div>
      </div>

      <div class="card">
        <div class="kpi-label">
          <span>${tr.activeTimeKpi}</span>
          <span>${tr.rangeLabels[state.range]}</span>
        </div>
        <div class="kpi-value">${formatDuration(rangeActiveSec)}</div>
        <div class="kpi-meta">
          <span>${tr.avgActiveDay(formatDuration(avgActivePerDaySec))}</span>
          <span>· ${tr.idleGapNote}</span>
        </div>
      </div>

      <div class="card">
        <div class="kpi-label">
          <span>${tr.toolCallsKpi}</span>
          <span>${tr.rangeLabels[state.range]}</span>
        </div>
        <div class="kpi-value">${formatFull(rangeToolCalls)}</div>
        <div class="kpi-meta">
          <span>${tr.shownCount(filteredTasks.length)} · ${tr.activeDays(rangeActiveDayCount)}</span>
        </div>
      </div>
    </section>

    <section class="card section-card">
      <div class="section-header">
        <div>
          <h2 class="section-title">${tr.longestTasksTitle}</h2>
          <div class="section-hint">${tr.longestTasksHint}</div>
        </div>
        <span class="section-hint">${tr.rangeLabels[state.range]}</span>
      </div>
      <div class="rank-list">${longestTasksListHtml}</div>
    </section>

    <section class="card">
      <div class="section-header">
        <div>
          <h2 class="section-title">${tr.longestSessionsTitle}</h2>
          <div class="section-hint">${tr.longestSessionsHint}</div>
        </div>
        <span class="section-hint">${tr.rangeLabels[state.range]}</span>
      </div>
      <div class="rank-list">${longestSessionsListHtml}</div>
    </section>
  `;

  const modelsHtml =
    models.length === 0
      ? `<div class="empty-state" style="padding:18px 0;">${tr.noModelData}</div>`
      : models
          .map((m, i) => {
            const val = getMetricValue(m);
            const pct = Math.round((val / modelsTotal) * 100);
            const color = MODEL_COLORS[i % MODEL_COLORS.length];
            const isSel = state.selectedModel === m.model ? ' selected' : '';
            const est = state.showCost
              ? ` · ${formatUsd(estimateModelCost(m.model, m.input, m.output, m.cache).cost)}`
              : '';
            return `
              <div class="model-row${isSel}" data-model="${escapeHtml(m.model)}">
                <div class="model-row-top">
                  <span class="model-name">${escapeHtml(formatModelName(m.model))}</span>
                  <span class="model-val">${formatCompact(val)} (${pct}%)${est}</span>
                </div>
                <div class="bar-track">
                  <div class="bar-fill" style="width:${Math.max(2, pct)}%;background:${color};"></div>
                </div>
              </div>
            `;
          })
          .join('');

  const costCardHtml = state.showCost
    ? `
      <div class="card" title="${escapeHtml(tr.costDisclaimer)}">
        <div class="kpi-label">
          <span>${tr.kpiCost}</span>
          <span>${tr.rangeLabels[state.range]}</span>
        </div>
        <div class="kpi-value">${formatUsd(estCost)}</div>
        <div class="kpi-meta">
          <span><span class="dot dot-cache"></span>${tr.savedByCache(formatUsd(estSaved))}</span>
        </div>
      </div>
    `
    : '';

  root.innerHTML = `
    <div class="container">
      <header class="header">
        <div class="title-block">
          <div class="logo-badge" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="13" width="4" height="8" rx="1"/>
              <rect x="10" y="8" width="4" height="13" rx="1"/>
              <rect x="17" y="3" width="4" height="18" rx="1"/>
            </svg>
          </div>
          <div style="min-width:0;">
            <h1>${tr.title}</h1>
            <div class="subtitle">${tr.subtitle(data.meta.readableTranscripts, updatedTime)}</div>
          </div>
        </div>

        <div class="controls">
          <div class="segmented" role="group" aria-label="Range">
            ${['today', '7d', '30d', 'month', '180d', 'all']
              .map(
                (k) =>
                  `<button data-range="${k}" class="${state.range === k ? 'active' : ''}">${tr.ranges[k]}</button>`,
              )
              .join('')}
          </div>

          <div class="segmented" role="group" aria-label="Metric">
            ${['total', 'nocache', 'messages']
              .map(
                (k) =>
                  `<button data-metric="${k}" class="${state.metric === k ? 'active' : ''}">${tr.metrics[k]}</button>`,
              )
              .join('')}
          </div>

          <button class="btn-pill ${state.showCost ? 'active' : ''}" id="cost-toggle-btn" title="${escapeHtml(tr.costToggleTitle)}">
            ${tr.costToggle}
          </button>

          <button class="btn-pill" id="lang-toggle-btn" title="Switch language (EN / PT-BR)">
            ${state.lang === 'pt-BR' ? 'PT' : 'EN'}
          </button>

          <button class="btn-pill" id="refresh-btn" ${state.refreshing ? 'disabled' : ''}>
            <svg class="${state.refreshing ? 'spin' : ''}" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 12a9 9 0 1 1-2.64-6.36"/>
              <polyline points="21 3 21 9 15 9"/>
            </svg>
            ${tr.refresh}
          </button>
        </div>
      </header>

      <nav class="view-tabs" role="tablist">
        <button class="view-tab ${state.activeTab === 'overview' ? 'active' : ''}" data-tab="overview" role="tab" aria-selected="${state.activeTab === 'overview'}">
          ${tr.tabOverview}
        </button>
        <button class="view-tab ${state.activeTab === 'projects' ? 'active' : ''}" data-tab="projects" role="tab" aria-selected="${state.activeTab === 'projects'}">
          ${tr.tabProjects}
          ${projectsTabChip}
        </button>
        <button class="view-tab ${state.activeTab === 'tasks' ? 'active' : ''}" data-tab="tasks" role="tab" aria-selected="${state.activeTab === 'tasks'}">
          ${tr.tabTasks}
          ${topTaskTabChip}
        </button>
      </nav>

      ${filterBannerHtml}
      ${errorBannerHtml}

      ${
        state.activeTab === 'projects'
          ? projectsTabHtml
          : state.activeTab === 'tasks'
          ? tasksTabHtml
          : `
      <section class="kpi-grid">
        <div class="card">
          <div class="kpi-label">
            <span>${tr.kpiToday}</span>
            <span>${tr.turns(todayRec.turns)}</span>
          </div>
          <div class="kpi-value">${formatCompact(state.metric === 'nocache' ? todayRec.input + todayRec.output : todayTotal)}</div>
          <div class="kpi-meta">
            <span><span class="dot dot-in"></span>${formatCompact(todayRec.input)}</span>
            <span><span class="dot dot-out"></span>${formatCompact(todayRec.output)}</span>
            <span><span class="dot dot-cache"></span>${formatCompact(todayRec.cache)}</span>
          </div>
        </div>

        ${contextCardHtml}

        <div class="card">
          <div class="kpi-label">
            <span>${tr.kpiMonth}</span>
            <span>${tr.activeDays(monthActiveDays)}</span>
          </div>
          <div class="kpi-value">${formatCompact(state.metric === 'nocache' ? monthIn + monthOut : monthTotal)}</div>
          <div class="kpi-meta">
            <span>${tr.avgPerDay(formatCompact(monthDailyAvg))}</span>
            <span>· ${tr.turns(monthTurns)}</span>
          </div>
        </div>

        <div class="card">
          <div class="kpi-label">
            <span>${tr.kpiCache}</span>
            <span>${tr.rangeLabels[state.range]}</span>
          </div>
          <div class="kpi-value">${cacheHitPct}%</div>
          <div class="kpi-meta">
            <span>${tr.cachedRead(formatCompact(rangeCache))}</span>
            <span>· ${tr.newTokens(formatCompact(rangeIn + rangeOut))}</span>
          </div>
        </div>

        <div class="card">
          <div class="kpi-label">
            <span>${tr.kpiStreak}</span>
            <span>${tr.bestStreak(data.meta.longestStreak)}</span>
          </div>
          <div class="kpi-value">${data.meta.currentStreak} ${tr.dayUnit(data.meta.currentStreak)}</div>
          <div class="kpi-meta">
            <span>${tr.msgsAndConvs(rangeMessages, data.meta.totalConversations)}</span>
          </div>
        </div>

        ${costCardHtml}
      </section>

      <section class="card section-card">
        <div class="section-header">
          <div>
            <h2 class="section-title">${tr.heatmapTitle}</h2>
            <div class="section-hint">${tr.heatmapHint[state.metric]}</div>
          </div>
          <div class="section-actions">
            <div class="palette-picker" role="group" aria-label="Heatmap palette">
              ${PALETTES.map(
                (p) =>
                  `<button class="swatch-btn swatch-${p} ${state.palette === p ? 'active' : ''}" data-palette="${p}" title="${tr.paletteNames[p]}" aria-label="${tr.paletteNames[p]}"></button>`,
              ).join('')}
            </div>
            <div class="segmented">
              <button data-weeks="26" class="${state.heatmapWeeks === 26 ? 'active' : ''}">${tr.weeks6m}</button>
              <button data-weeks="52" class="${state.heatmapWeeks === 52 ? 'active' : ''}">${tr.weeks1y}</button>
            </div>
          </div>
        </div>
        ${buildHeatmapHtml(dailyMap, data.todayKey, state.heatmapWeeks)}
        ${dayDetailHtml}
      </section>

      <section class="card section-card">
        <div class="section-header">
          <div>
            <h2 class="section-title">${state.chartMode === 'daily' ? tr.chartTitleDaily : tr.chartTitleMonthly}</h2>
            <div class="section-hint">${tr.chartHint}</div>
          </div>
          <div class="segmented">
            <button data-chart="daily" class="${state.chartMode === 'daily' ? 'active' : ''}">${tr.byDay}</button>
            <button data-chart="monthly" class="${state.chartMode === 'monthly' ? 'active' : ''}">${tr.byMonth}</button>
          </div>
        </div>
        ${chartBuilt.html}
      </section>

      <section class="two-col">
        <div class="card">
          <div class="section-header">
            <div>
              <h2 class="section-title">${tr.modelsTitle}</h2>
              <div class="section-hint">${tr.modelsHint}</div>
            </div>
            <span class="section-hint">${tr.rangeLabels[state.range]}</span>
          </div>
          <div class="model-list">${modelsHtml}</div>
        </div>

        <div class="card">
          <div class="section-header">
            <h2 class="section-title">${tr.peakHoursTitle}</h2>
            <span class="section-hint">${tr.peakHourBadge(String(peakHourIdx).padStart(2, '0'))}</span>
          </div>
          <div class="hourly-bars" id="hourly-bars">${hourlyHtml}</div>
          <div class="hourly-axis">
            <span>00h</span>
            <span>06h</span>
            <span>12h</span>
            <span>18h</span>
            <span>23h</span>
          </div>
        </div>
      </section>

      <section class="card" id="recent-convs-card">
        <div class="section-header">
          <div>
            <h2 class="section-title">${state.selectedDate ? tr.convsOnDay(formatDateLocal(state.selectedDate)) : tr.recentConvsTitle}</h2>
            <div class="section-hint ctx-legend-hint">
              <span>${escapeHtml(tr.ctxLastTurnTitle)}:</span>
              <span><span class="ctx-dot ok"></span>&lt;100K</span>
              <span><span class="ctx-dot warn"></span>&ge;100K</span>
              <span><span class="ctx-dot danger"></span>&ge;150K</span>
            </div>
          </div>
          <span class="section-hint">${tr.shownCount(filteredConvs.length)}</span>
        </div>
        <div class="conv-list">${convsHtml}</div>
      </section>

      ${state.showCost ? `<div class="cost-disclaimer">${tr.costDisclaimer}</div>` : ''}
      `
      }
    </div>
  `;

  // Event bindings
  root.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeTab = btn.getAttribute('data-tab');
      hideTooltip();
      render();
    });
  });

  root.querySelectorAll('[data-range]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.range = btn.getAttribute('data-range');
      state.selectedDate = null;
      render();
    });
  });

  root.querySelectorAll('[data-metric]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.metric = btn.getAttribute('data-metric');
      render();
    });
  });

  root.querySelectorAll('[data-palette]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.palette = btn.getAttribute('data-palette');
      render();
    });
  });

  root.querySelectorAll('[data-weeks]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.heatmapWeeks = Number(btn.getAttribute('data-weeks'));
      render();
    });
  });

  root.querySelectorAll('[data-chart]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.chartMode = btn.getAttribute('data-chart');
      render();
    });
  });

  root.querySelectorAll('.model-row[data-model]').forEach((row) => {
    row.addEventListener('click', () => {
      const m = row.getAttribute('data-model');
      state.selectedModel = state.selectedModel === m ? null : m;
      render();
    });
  });

  document.getElementById('clear-model-btn')?.addEventListener('click', () => {
    state.selectedModel = null;
    render();
  });

  document.getElementById('clear-project-btn')?.addEventListener('click', () => {
    state.selectedProject = null;
    render();
  });

  root.querySelectorAll('[data-project-filter]').forEach((btn) => {
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const pid = btn.getAttribute('data-project-filter');
      state.selectedProject = state.selectedProject === pid ? null : pid;
      render();
    });
  });

  root.querySelectorAll('[data-project-sort]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.projectSort = btn.getAttribute('data-project-sort');
      render();
    });
  });

  root.querySelectorAll('[data-project-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pid = btn.getAttribute('data-project-toggle');
      if (state.collapsedProjects.has(pid)) {
        state.collapsedProjects.delete(pid);
      } else {
        state.collapsedProjects.add(pid);
      }
      render();
    });
  });

  document.getElementById('dismiss-error-btn')?.addEventListener('click', () => {
    state.error = null;
    render();
  });

  document.getElementById('clear-day-btn')?.addEventListener('click', () => {
    state.selectedDate = null;
    render();
  });

  document.getElementById('cost-toggle-btn')?.addEventListener('click', () => {
    state.showCost = !state.showCost;
    render();
  });

  document.getElementById('lang-toggle-btn')?.addEventListener('click', () => {
    state.langManual = true;
    state.lang = state.lang === 'pt-BR' ? 'en' : 'pt-BR';
    render();
  });

  document.getElementById('refresh-btn')?.addEventListener('click', () => triggerRefresh(true));

  // Heatmap interactions
  const heatmapGrid = document.getElementById('heatmap-grid');
  if (heatmapGrid) {
    heatmapGrid.querySelectorAll('.heat-cell[data-date]').forEach((cell) => {
      const dk = cell.getAttribute('data-date');
      cell.addEventListener('mouseenter', (ev) => {
        const rec = projectDayRecord(dailyMap.get(dk) || null, state.selectedModel);
        if (!rec || rec.input + rec.output + rec.cache + rec.messages === 0) {
          showTooltip(
            ev,
            `<div class="tooltip-title">${escapeHtml(formatDateLocal(dk))}</div><div>${escapeHtml(tr.noActivity)}</div>`,
          );
          return;
        }
        const tot = rec.input + rec.output + rec.cache;
        showTooltip(
          ev,
          `<div class="tooltip-title">${escapeHtml(formatDateLocal(dk))}</div>
           <div>${tr.totalLabel}: <strong>${formatFull(tot)}</strong> ${tr.tokensUnit}</div>
           <div>${tr.inputLabel}: ${formatCompact(rec.input)} · ${tr.outputLabel}: ${formatCompact(rec.output)}</div>
           <div>${tr.cacheLabel}: ${formatCompact(rec.cache)} · ${tr.turns(rec.turns)}</div>`,
        );
      });
      cell.addEventListener('mousemove', moveTooltip);
      cell.addEventListener('mouseleave', hideTooltip);
      cell.addEventListener('click', () => {
        state.selectedDate = state.selectedDate === dk ? null : dk;
        hideTooltip();
        render();
      });
    });
  }

  // Bar chart interactions
  const barPlot = document.getElementById('bar-chart-plot');
  if (barPlot) {
    barPlot.querySelectorAll('.bar-col-wrap').forEach((col) => {
      const idx = Number(col.getAttribute('data-idx'));
      const p = chartBuilt.points[idx];
      col.addEventListener('mouseenter', (ev) => {
        const tot = p.input + p.output + p.cache;
        showTooltip(
          ev,
          `<div class="tooltip-title">${escapeHtml(p.fullLabel)}</div>
           <div>${tr.totalLabel}: <strong>${formatFull(tot)}</strong> ${tr.tokensUnit}</div>
           <div>${tr.inputLabel}: ${formatCompact(p.input)} · ${tr.outputLabel}: ${formatCompact(p.output)}</div>
           <div>${tr.cacheLabel}: ${formatCompact(p.cache)} · ${tr.turns(p.turns)}</div>`,
        );
      });
      col.addEventListener('mousemove', moveTooltip);
      col.addEventListener('mouseleave', hideTooltip);
    });
  }

  // Hourly interactions
  const hourlyEl = document.getElementById('hourly-bars');
  if (hourlyEl) {
    hourlyEl.querySelectorAll('.hour-col').forEach((col) => {
      const hr = Number(col.getAttribute('data-hour'));
      const h = data.hourly[hr];
      col.addEventListener('mouseenter', (ev) => {
        const tot = h.input + h.output + h.cache;
        const hh = String(hr).padStart(2, '0');
        showTooltip(
          ev,
          `<div class="tooltip-title">${hh}:00 – ${hh}:59</div>
           <div>${formatFull(tot)} ${tr.tokensUnit} · ${tr.turns(h.turns)}</div>`,
        );
      });
      col.addEventListener('mousemove', moveTooltip);
      col.addEventListener('mouseleave', hideTooltip);
    });
  }

  // Context KPI card & per-chat context pill interactions
  const ctxKpiCard = document.getElementById('ctx-kpi-card');
  if (ctxKpiCard) {
    const convId = ctxKpiCard.getAttribute('data-conv-id');
    const conv = convId ? convMap.get(convId) : null;
    if (conv) {
      ctxKpiCard.addEventListener('mouseenter', (ev) => {
        showTooltip(ev, buildContextTooltipHtml(conv, tr));
      });
      ctxKpiCard.addEventListener('mousemove', moveTooltip);
      ctxKpiCard.addEventListener('mouseleave', hideTooltip);
    }
    ctxKpiCard.addEventListener('click', () => {
      document.getElementById('recent-convs-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  root.querySelectorAll('.ctx-badge[data-ctx-conv]').forEach((badge) => {
    const convId = badge.getAttribute('data-ctx-conv');
    const conv = convId ? convMap.get(convId) : null;
    if (!conv) return;
    badge.addEventListener('mouseenter', (ev) => {
      showTooltip(ev, buildContextTooltipHtml(conv, tr));
    });
    badge.addEventListener('mousemove', moveTooltip);
    badge.addEventListener('mouseleave', hideTooltip);
  });
}

// MCP App connection
const app = new App({ name: 'Usage Monitor', version: '1.3.0' }, {});
let appConnected = false;
let lastRefreshAt = 0;

function applyThemeContext(ctx) {
  if (!ctx) return;
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
    document.documentElement.setAttribute('data-theme', ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
  if (ctx.styles?.css?.fonts) {
    applyHostFonts(ctx.styles.css.fonts);
  }
  if (ctx.locale && !state.langManual) {
    const nextLang = detectLang(ctx.locale);
    if (nextLang !== state.lang) {
      state.lang = nextLang;
      render();
    }
  }
}

async function triggerRefresh(forceRescan = false) {
  if (!appConnected || state.refreshing) return;
  state.refreshing = true;
  render();
  try {
    const res = await app.callServerTool({
      name: 'refresh_usage_data',
      arguments: { forceRescan },
    });
    if (res?.structuredContent) {
      state.data = res.structuredContent;
      state.error = null;
      lastRefreshAt = Date.now();
    }
  } catch (err) {
    state.error = err?.message || String(err);
  } finally {
    state.refreshing = false;
    state.loading = false;
    render();
  }
}

function maybeAutoRefresh(minAgeMs = 5000) {
  if (!appConnected || state.refreshing) return;
  if (document.visibilityState !== 'visible') return;
  const generatedMs = state.data?.generatedAt ? Date.parse(state.data.generatedAt) : 0;
  const newestKnown = Math.max(lastRefreshAt, Number.isNaN(generatedMs) ? 0 : generatedMs);
  if (Date.now() - newestKnown >= minAgeMs) {
    triggerRefresh(false);
  }
}

// Register handlers BEFORE connect() so no host notification is missed
app.ontoolinput = ({ arguments: args }) => {
  if (args?.range) state.range = args.range;
  state.loading = !state.data;
  render();
};

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    if (result.structuredContent.initialRange) {
      state.range = result.structuredContent.initialRange;
    }
    state.data = result.structuredContent;
    state.error = null;
    const generatedMs = state.data?.generatedAt ? Date.parse(state.data.generatedAt) : 0;
    // If host replayed a cached snapshot older than 30s, refresh silently right away
    if (appConnected && generatedMs && Date.now() - generatedMs > 30_000) {
      triggerRefresh(false);
    } else {
      lastRefreshAt = Date.now();
    }
  }
  state.loading = false;
  render();
};

app.onhostcontextchanged = (ctx) => {
  applyThemeContext(ctx);
};

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    maybeAutoRefresh(5000);
  }
});

window.addEventListener('focus', () => {
  maybeAutoRefresh(5000);
});

setInterval(() => {
  maybeAutoRefresh(60_000);
}, 60_000);

render();

try {
  await app.connect();
  appConnected = true;
  applyThemeContext(app.getHostContext());
  // Safety net if host opens view without delivering a fresh tool result (or delivered a stale cached one)
  setTimeout(() => {
    if (!state.data) {
      triggerRefresh(false);
    } else {
      maybeAutoRefresh(30_000);
    }
  }, 800);
} catch (err) {
  state.error = err?.message || String(err);
  state.loading = false;
  render();
}
