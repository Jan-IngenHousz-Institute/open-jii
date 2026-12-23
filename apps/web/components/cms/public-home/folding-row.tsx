import { Plus } from "lucide-react";
import type { ReactNode } from "react";

/** A line that opens to show more. It works without scripts. */
export function FoldingRow({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="border-border group border-t">
      <summary className="hover:text-primary flex cursor-pointer list-none items-start justify-between gap-6 py-5 focus-visible:rounded-[4px] [&::-webkit-details-marker]:hidden">
        <h3 className="text-[1.1875rem] leading-[1.3]">{title}</h3>
        <Plus
          aria-hidden
          className="text-primary size-6 shrink-0 transition-transform duration-300 group-open:rotate-45 motion-reduce:transition-none"
        />
      </summary>
      <div className="grid gap-3 pb-7 pr-10">{children}</div>
    </details>
  );
}
