"use client";

import type { ChangeEvent } from "react";

import { Label } from "@repo/ui/components/label";

interface FlashFileFieldProps {
  label: string;
  offset: number;
  onPick: (offset: number, file: File | undefined) => void;
}

/** One image for one flash offset. */
export function FlashFileField({ label, offset, onPick }: FlashFileFieldProps) {
  const id = `flash-file-${offset.toString(16)}`;

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    onPick(offset, event.target.files?.[0]);
  }

  return (
    <div className="grid gap-1">
      <Label htmlFor={id}>
        {label} at 0x{offset.toString(16)}
      </Label>
      <input id={id} type="file" accept=".bin" onChange={handleChange} className="text-sm" />
    </div>
  );
}
