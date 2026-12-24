import { DocsRow } from "@/components/docs-row";
import type { ReactNode } from "react";

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <>
      <DocsRow />
      {children}
    </>
  );
}
