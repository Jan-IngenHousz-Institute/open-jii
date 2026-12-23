import { DocsRowWithPages } from "@/components/docs-row";
import type { Root } from "fumadocs-core/page-tree";
import { DocsLayout } from "fumadocs-ui/layouts/notebook";
import type { ReactNode } from "react";

/** A page of the Guide or the Developers part, with the list of all its pages at the side. */
export function DocsPagesLayout({ tree, children }: { tree: Root; children: ReactNode }) {
  return (
    <DocsLayout
      tree={tree}
      tabs={false}
      nav={{ mode: "top" }}
      slots={{ header: DocsRowWithPages }}
      sidebar={{ collapsible: false }}
      searchToggle={{ enabled: false }}
      themeSwitch={{ enabled: false }}
    >
      {children}
    </DocsLayout>
  );
}
