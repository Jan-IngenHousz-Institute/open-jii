import { DepartureLink } from "@/components/navigation/list-departure/departure-link";
import { Plus } from "lucide-react";

import { Button } from "@repo/ui/components/button";

export function CreateAction({ href, label }: { href: string; label: string }) {
  return (
    <Button asChild size="sm" title={label}>
      <DepartureLink href={href} aria-label={label}>
        <Plus className="size-4" aria-hidden />
        <span className="hidden sm:inline">{label}</span>
      </DepartureLink>
    </Button>
  );
}
