import { IntentLink } from "@/components/navigation/intent-link/intent-link";
import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";

interface ActionChipLinkProps {
  href: string;
  children: ReactNode;
}

/** The next-action chip shell: one look for every computed-step deep link. */
export function ActionChipLink({ href, children }: ActionChipLinkProps) {
  return (
    <IntentLink
      href={href}
      className="inline-flex items-center gap-1.5 rounded-full bg-secondary px-3 py-1 text-xs font-medium text-secondary-foreground hover:opacity-90 focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:outline-hidden"
    >
      {children}
      <ArrowRight className="size-3.5" aria-hidden />
    </IntentLink>
  );
}
