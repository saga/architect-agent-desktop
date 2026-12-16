import type { BrowserTabState } from "../shared/types";

/** Shared tab label logic for the main chrome and the Pure right pane. */
export function tabDisplayTitle(tab: Pick<BrowserTabState, "title" | "url">): string {
  if (tab.title && tab.title.trim()) return tab.title.trim();
  if (tab.url === "about:blank") return "New tab";
  try {
    return new URL(tab.url).hostname || tab.url;
  } catch {
    return tab.url || "New tab";
  }
}

/** Favicon URLs come from the main process; only http(s)/data:image are rendered. */
export function safeFaviconUrl(value: string | null | undefined): string | undefined {
  if (!value) return undefined;
  if (value.startsWith("data:image/")) return value;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}
