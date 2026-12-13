"use client";

import { X } from "lucide-react";

import { Button } from "../button";
import type { ListFilter, ListFilterLabels, ListFilterOption } from "../list-filter-menu";

interface ValueChipProps {
  filter: ListFilter;
  option: ListFilterOption<string>;
  labels: ListFilterLabels;
  /** Whether this filter's value list is open. */
  expanded: boolean;
  onToggleValues: () => void;
}

/** One picked value, as in "Status is Draft", whose value opens the list and whose cross removes it. */
export function ValueChip({ filter, option, labels, expanded, onToggleValues }: ValueChipProps) {
  const Icon = filter.icon;

  return (
    <div
      role="group"
      aria-label={labels.chip(filter.label, option.label)}
      className="inline-flex h-7 items-center rounded-md border bg-background text-xs shadow-xs"
    >
      <span className="flex items-center gap-1.5 px-2 font-medium">
        <Icon aria-hidden="true" className="size-3.5 text-muted-foreground" />
        {filter.label}
      </span>
      <span className="border-l px-2 text-muted-foreground">{labels.is}</span>
      <Button
        variant="ghost"
        size="xs"
        className="h-full rounded-none border-l font-normal hover:bg-muted/50"
        aria-haspopup="listbox"
        aria-expanded={expanded}
        onClick={onToggleValues}
      >
        {option.label}
      </Button>
      <Button
        variant="ghost"
        size="icon-xs"
        className="h-full w-6 rounded-l-none border-l text-muted-foreground hover:bg-muted/50 hover:text-destructive"
        aria-label={labels.removeValue(filter.label, option.label)}
        onClick={() => filter.onChange(filter.selected.filter((value) => value !== option.value))}
      >
        <X aria-hidden="true" />
      </Button>
    </div>
  );
}
