// Reference per-1M-token USD API pricing for equivalent cost estimation only.
// Not official Antigravity billing.
const PRICING_RULES = [
  { match: /flash|lite|mini|haiku/i, input: 0.3, cache: 0.075, output: 1.2 },
  { match: /opus/i, input: 15.0, cache: 1.5, output: 75.0 },
  { match: /sonnet/i, input: 3.0, cache: 0.3, output: 15.0 },
  { match: /gemini.*(pro|neon|ultra)/i, input: 1.25, cache: 0.3125, output: 10.0 },
  { match: /gpt|o1|o3|o4/i, input: 2.5, cache: 1.25, output: 10.0 },
];

const DEFAULT_RATE = { input: 1.25, cache: 0.3125, output: 10.0 };

export function getModelRate(modelName) {
  const m = String(modelName || '');
  for (const rule of PRICING_RULES) {
    if (rule.match.test(m)) return rule;
  }
  return DEFAULT_RATE;
}

export function estimateModelCost(modelName, input, output, cache) {
  const rate = getModelRate(modelName);
  const inCost = ((Number(input) || 0) * rate.input) / 1_000_000;
  const outCost = ((Number(output) || 0) * rate.output) / 1_000_000;
  const cacheCost = ((Number(cache) || 0) * rate.cache) / 1_000_000;
  const uncachedEquivalent = ((Number(cache) || 0) * rate.input) / 1_000_000;
  const saved = Math.max(0, uncachedEquivalent - cacheCost);
  return {
    cost: inCost + outCost + cacheCost,
    saved,
  };
}

export function formatUsd(amount) {
  const n = Number(amount) || 0;
  if (n === 0) return '$0.00';
  if (n < 0.01) return '<$0.01';
  if (n >= 1000) return `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
  return `$${n.toFixed(2)}`;
}
