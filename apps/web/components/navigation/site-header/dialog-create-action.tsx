"use client";

import { useDepartureRouter } from "@/components/navigation/list-departure/list-departure";
import { requestCreate } from "@/components/shortcuts/create-request";
import type { DialogCreateSection } from "@/components/shortcuts/create-request";
import { Plus } from "lucide-react";
import { usePathname } from "next/navigation";

import { Button } from "@repo/ui/components/button";

export function DialogCreateAction({
  section,
  locale,
  label,
}: {
  section: DialogCreateSection;
  locale: string;
  label: string;
}) {
  const router = useDepartureRouter();
  const pathname = usePathname();
  const onClick = () =>
    requestCreate(section, {
      locale,
      pathname,
      navigate: (path, onLeave) => router.push(path, undefined, onLeave),
    });
  return (
    <Button size="sm" title={label} aria-label={label} onClick={onClick}>
      <Plus className="size-4" aria-hidden />
      <span className="hidden sm:inline">{label}</span>
    </Button>
  );
}
