/**
 * Fail-closed sanitization for agent-supplied ECharts options (legacy A2UI
 * v0 cards). Unlike the previous blacklist-of-two-keys approach, anything
 * carrying callbacks, HTML, scriptable URLs or excessive size/depth is
 * rejected outright so the caller can render a warning instead of throwing.
 * Mirrors the FinanceChart (v1) baseline: blocked keys + unsafe text patterns.
 */

export const MAX_ECHARTS_OPTION_CHARS = 50_000;
const MAX_DEPTH = 12;
const MAX_ENTRIES = 200;

const BLOCKED_OPTION_KEYS = /^(on[a-z0-9_]*|html|innerhtml|outerhtml|script|javascript)$/i;
/** Keys dropped silently for compatibility with historical cards (string formatters/links). */
const DROPPED_OPTION_KEYS = /^(formatter|extracss|href|link|url)$/i;
const UNSAFE_OPTION_TEXT = /javascript\s*:|data\s*:\s*text\/html|url\s*\(|<\s*\/?\s*[a-z][^>]*>|\bon[a-z]+\s*=/i;

export type SanitizeEChartsResult<T> =
  | { ok: true; option: T }
  | { ok: false; error: string };

function sanitizeValue(input: unknown, depth: number): unknown {
  if (depth > MAX_DEPTH) throw new Error("图表配置嵌套过深。");
  if (Array.isArray(input)) {
    if (input.length > 500) throw new Error("图表配置数组过长。");
    return input.map(item => sanitizeValue(item, depth + 1));
  }
  if (!input || typeof input !== "object") {
    if (typeof input === "string" && UNSAFE_OPTION_TEXT.test(input)) throw new Error("图表配置包含不安全文本。");
    return input;
  }
  const entries = Object.entries(input as Record<string, unknown>);
  if (entries.length > MAX_ENTRIES) throw new Error("图表配置字段过多。");
  const output: Record<string, unknown> = {};
  for (const [key, item] of entries) {
    if (DROPPED_OPTION_KEYS.test(key)) continue;
    if (BLOCKED_OPTION_KEYS.test(key)) throw new Error("图表配置包含不允许的字段：" + key + "。");
    if (key === "__proto__" || key === "constructor" || key === "prototype") {
      throw new Error("图表配置包含不允许的字段：" + key + "。");
    }
    output[key] = sanitizeValue(item, depth + 1);
  }
  return output;
}

/** JSON.stringify silently drops function values, so detect callbacks first. */
function hasFunctionValue(value: unknown, depth = 0): boolean {
  if (depth > MAX_DEPTH) return true;
  if (typeof value === "function") return true;
  if (Array.isArray(value)) return value.some(item => hasFunctionValue(item, depth + 1));
  if (value && typeof value === "object") {
    return Object.values(value as Record<string, unknown>).some(item => hasFunctionValue(item, depth + 1));
  }
  return false;
}

export function sanitizeEChartsOption<T>(value: T): SanitizeEChartsResult<T> {
  try {
    if (hasFunctionValue(value)) return { ok: false, error: "图表配置包含回调函数。" };
    const serialized = JSON.stringify(value);
    if (serialized === undefined) return { ok: false, error: "图表配置无法序列化。" };
    if (serialized.length > MAX_ECHARTS_OPTION_CHARS) return { ok: false, error: "图表配置超过 50 KB。" };
    const parsed = JSON.parse(serialized) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, error: "图表配置必须是对象。" };
    }
    const safe = sanitizeValue(parsed, 0) as Record<string, unknown>;
    if (safe.tooltip && typeof safe.tooltip === "object" && !Array.isArray(safe.tooltip)) {
      safe.tooltip = { ...(safe.tooltip as Record<string, unknown>), renderMode: "richText" };
    }
    return { ok: true, option: safe as T };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}
