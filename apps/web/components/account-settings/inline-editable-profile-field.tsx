"use client";

import type { LucideIcon } from "lucide-react";
import { Check, Pencil, X } from "lucide-react";
import type { ChangeEvent, FocusEvent, KeyboardEvent, ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";
import type { z } from "zod";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Card } from "@repo/ui/components/card";
import { Input } from "@repo/ui/components/input";
import { Textarea } from "@repo/ui/components/textarea";
import { cn } from "@repo/ui/lib/utils";

interface BaseProps {
  label: string;
  value?: string | null;
  emptyValue: string;
  placeholder?: string;
  isPending?: boolean;
  multiline?: boolean;
  /** Shows the icon in place of the visible label, which then only screen readers hear. */
  icon?: LucideIcon;
  emphasized?: boolean;
  readOnly?: boolean;
  /** Shown beside the value and outside the line that opens the editor, such as a link. */
  adornment?: ReactNode;
}

type InlineEditableProfileFieldProps = BaseProps &
  (
    | { schema?: undefined; maxLength?: undefined; onSave: (value: string) => Promise<void> }
    | {
        schema: z.ZodType<string | null, string | null>;
        maxLength: number;
        onSave: (value: string | null) => Promise<void>;
      }
  );

export function InlineEditableProfileField(props: InlineEditableProfileFieldProps) {
  const {
    label,
    value,
    emptyValue,
    placeholder,
    isPending = false,
    multiline = false,
    icon: Icon,
    emphasized = false,
    readOnly = false,
    adornment,
  } = props;
  const { t } = useTranslation("account");
  const inputId = useId();
  const errorId = useId();
  const openerRef = useRef<HTMLButtonElement>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editedValue, setEditedValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const returnFocus = useRef(false);
  const isEmpty = !value?.trim();
  const displayValue = isEmpty ? emptyValue : value;

  useEffect(() => {
    if (!isEditing && returnFocus.current) {
      returnFocus.current = false;
      openerRef.current?.focus();
    }
  }, [isEditing]);

  const startEditing = () => {
    setEditedValue(value ?? "");
    setError(null);
    setIsEditing(true);
  };

  const closeEditor = (focusOpener: boolean) => {
    setEditedValue("");
    setError(null);
    returnFocus.current = focusOpener;
    setIsEditing(false);
  };

  const save = async (next: string | null) => {
    try {
      if (props.schema) await props.onSave(next);
      else await props.onSave(next ?? "");
    } catch {
      // The page's own toast says why; the editor stays open with what was typed.
      return;
    }
    closeEditor(true);
  };

  const saveValue = async () => {
    if (props.schema) {
      const parsed = props.schema.safeParse(editedValue);
      if (!parsed.success) {
        setError(
          t("settings.ProfileInformationCard.tooLong", {
            max: props.maxLength,
            count: editedValue.trim().length,
          }),
        );
        return;
      }
      if (parsed.data === (value === "" || value === undefined ? null : value)) {
        closeEditor(true);
        return;
      }
      await save(parsed.data);
      return;
    }

    if (editedValue === (value ?? "")) {
      closeEditor(true);
      return;
    }
    await save(editedValue);
  };

  // Only focus leaving the editor closes it; moving between the text and its buttons does not.
  const handleBlur = (event: FocusEvent) => {
    if (event.currentTarget.contains(event.relatedTarget)) return;
    closeEditor(false);
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    setEditedValue(event.target.value);
    setError(null);
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Enter and Escape while an input method is composing belong to it, not to the editor.
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      void saveValue();
    }
    if (event.key === "Escape") {
      event.preventDefault();
      closeEditor(true);
    }
  };

  const actions = (
    <>
      <Button
        type="button"
        variant="secondary"
        size="icon"
        onClick={() => closeEditor(true)}
        disabled={isPending}
        aria-label={t("settings.cancel")}
      >
        <X className="h-4 w-4" />
      </Button>
      <Button
        type="button"
        size="icon"
        onClick={() => void saveValue()}
        disabled={isPending}
        aria-label={t("settings.save")}
      >
        <Check className="h-4 w-4" />
      </Button>
    </>
  );

  const errorLine = error ? (
    <p id={errorId} className="text-destructive text-xs">
      {error}
    </p>
  ) : null;

  const field = multiline ? (
    <Textarea
      id={inputId}
      value={editedValue}
      onChange={(event) => setEditedValue(event.target.value)}
      placeholder={placeholder}
      disabled={isPending}
      rows={4}
      autoFocus
    />
  ) : (
    <Input
      id={inputId}
      value={editedValue}
      onChange={handleInputChange}
      placeholder={placeholder ?? (Icon ? emptyValue : undefined)}
      disabled={isPending}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? errorId : undefined}
      autoFocus
      onKeyDown={handleInputKeyDown}
    />
  );

  if (isEditing && Icon) {
    return (
      <Card className="gap-0 p-3" onBlur={handleBlur}>
        <div className="flex items-start gap-3">
          <Icon className="text-muted-foreground mt-2.5 size-4 shrink-0" aria-hidden />
          <div className="min-w-0 flex-1 space-y-1">
            <label htmlFor={inputId} className="sr-only">
              {label}
            </label>
            {field}
            {errorLine}
          </div>
          <div className="flex shrink-0 gap-2">{actions}</div>
        </div>
      </Card>
    );
  }

  if (isEditing) {
    return (
      <Card className="gap-0 p-3" onBlur={handleBlur}>
        <label htmlFor={inputId} className="text-muted-foreground text-xs font-medium uppercase">
          {label}
        </label>
        <div className="mt-2 space-y-2">
          {field}
          {errorLine}
          <div className="flex justify-end gap-2">{actions}</div>
        </div>
      </Card>
    );
  }

  const valueText = (
    <span
      className={cn(
        Icon ? "" : "block break-words text-sm",
        isEmpty ? "text-muted-foreground" : "text-foreground",
        isEmpty && !Icon && "italic",
        emphasized && !isEmpty && "font-medium",
        // A multiline value shows its line breaks, as typed or imported.
        multiline && "whitespace-pre-line",
      )}
    >
      {displayValue}
    </span>
  );

  const content = Icon ? (
    <span className="flex min-w-0 flex-1 items-start gap-3">
      <Icon className="text-muted-foreground mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 break-words text-sm">
        <span className="sr-only">{label}: </span>
        {valueText}
      </span>
    </span>
  ) : (
    <span className="min-w-0 flex-1 space-y-1">
      <span className="text-muted-foreground block text-xs font-medium uppercase">{label}</span>
      {valueText}
    </span>
  );

  const line = readOnly ? (
    <div
      className={cn(
        "flex w-full items-start gap-4 rounded-md border border-transparent px-3 text-left",
        Icon ? "py-2" : "py-3",
      )}
    >
      {content}
    </div>
  ) : Icon ? (
    <Button
      ref={openerRef}
      type="button"
      variant="ghost"
      className="group flex h-auto w-full items-start justify-between gap-3 whitespace-normal px-3 py-2 text-left font-normal"
      onClick={startEditing}
    >
      {content}
      <Pencil className="text-muted-foreground mt-0.5 size-4 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
    </Button>
  ) : (
    <Button
      ref={openerRef}
      type="button"
      variant="ghost"
      // whitespace-normal: buttonVariants' base whitespace-nowrap left the
      // break-words below unable to act, so a long URL ran past the card edge.
      className="hover:border-primary/10 hover:bg-muted group flex h-auto w-full items-start justify-between gap-4 whitespace-normal rounded-md border border-transparent px-3 py-3 text-left font-normal"
      onClick={startEditing}
    >
      {content}
      <Pencil className="text-muted-foreground mt-1 h-4 w-4 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
    </Button>
  );

  if (!adornment) return line;

  return (
    <div className="flex items-center gap-2">
      <div className="min-w-0">{line}</div>
      <div className="shrink-0">{adornment}</div>
    </div>
  );
}
