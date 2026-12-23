"use client";

import { createContext, useContext } from "react";
import type { ReactNode } from "react";

// The segment layout survives both notFound() and render errors. Reuse its
// decision so a second CMS read cannot fail or disagree with the header.
const PublicInfoContext = createContext(false);

export function PublicInfo({ children }: { children: ReactNode }) {
  return <PublicInfoContext.Provider value={true}>{children}</PublicInfoContext.Provider>;
}

export function usePublicInfo() {
  return useContext(PublicInfoContext);
}
