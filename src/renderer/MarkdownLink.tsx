import type { ReactNode } from "react";
import { safeExternalHref } from "./url-safety";

function MarkdownLink({ href, title, children }: { href?: string; title?: string; children?: ReactNode }) {
  const target = typeof href === "string" ? href : "";
  // Validate at render time so an unchecked href never lands in the DOM.
  const safeHref = safeExternalHref(target);
  if (!safeHref) return <span title={title}>{children}</span>;
  if (safeHref.startsWith("#")) {
    return <a href={safeHref} title={title}
      onClick={event => {
        event.preventDefault();
        document.getElementById(safeHref.slice(1))?.scrollIntoView({ behavior: "smooth", block: "center" });
      }}>{children}</a>;
  }
  return <a href={safeHref} title={title}
    onClick={event => {
      event.preventDefault();
      void window.browser.openExternal(safeHref).catch(() => undefined);
    }}>{children}</a>;
}
export const markdownComponents = { a: MarkdownLink };
