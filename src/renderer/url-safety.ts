const SAFE_EXTERNAL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

/**
 * Return the URL only when it is safe to put in an `href` or hand to the
 * system browser. `#anchor` links are kept for in-page navigation;
 * scriptable schemes (`javascript:`, `data:`, `vbscript:`, `blob:` …) and
 * unparseable/relative targets are rejected at render time, not just on click.
 */
export function safeExternalHref(value: string | undefined): string | undefined {
  const target = (value ?? "").trim();
  if (!target) return undefined;
  if (target.startsWith("#")) return target;
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return undefined;
  }
  return SAFE_EXTERNAL_PROTOCOLS.has(url.protocol) ? url.toString() : undefined;
}

export function isSafeExternalUrl(value: string): boolean {
  return safeExternalHref(value) !== undefined;
}

/** Only https remote images may be rendered from agent/tool payloads. */
export function safeRemoteImageUrl(value: string | undefined): string | undefined {
  const target = (value ?? "").trim();
  if (!target) return undefined;
  try {
    const url = new URL(target);
    return url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}
