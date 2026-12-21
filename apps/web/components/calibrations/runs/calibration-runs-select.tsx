"use client";

import { Label } from "@repo/ui/components/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

interface CalibrationRunsSelectProps {
  id: string;
  label: string;
  value: string;
  options: string[];
  onChange: (value: string) => void;
}

/** A labelled choice among names a run produced, such as its blocks or coefficients. */
export function CalibrationRunsSelect({
  id,
  label,
  value,
  options,
  onChange,
}: CalibrationRunsSelectProps) {
  function renderOption(option: string) {
    return (
      <SelectItem key={option} value={option}>
        {option}
      </SelectItem>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <Label htmlFor={id} className="text-muted-foreground text-xs">
        {label}
      </Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} aria-label={label} className="h-8 w-40 text-xs">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>{options.map(renderOption)}</SelectContent>
      </Select>
    </div>
  );
}
