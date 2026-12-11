"use client";

import type { DialogCreateSection } from "@/components/shortcuts/create-request";
import { useRequestCreate } from "@/components/shortcuts/use-request-create";
import { Plus } from "lucide-react";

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
  const requestCreate = useRequestCreate(locale);
  const onClick = () => requestCreate(section);
  return (
    <Button size="sm" title={label} aria-label={label} onClick={onClick}>
      <Plus className="size-4" aria-hidden />
      <span className="hidden sm:inline">{label}</span>
    </Button>
  );
}
