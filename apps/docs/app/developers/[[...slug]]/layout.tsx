import { DocsPagesLayout } from "@/components/docs-pages-layout";
import { developersTree } from "@/lib/source";
import type { ReactNode } from "react";

export default function Layout({ children }: { children: ReactNode }) {
  return <DocsPagesLayout tree={developersTree}>{children}</DocsPagesLayout>;
}
