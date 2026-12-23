import type { ReactNode } from "react";

import "@repo/ui/styles/public-chrome.css";

import "./public-site.css";

/** Scopes public page layout and typography. The theme is shared with the platform. */
export function PublicSite({ children }: { children: ReactNode }) {
  return <div className="public-site">{children}</div>;
}
