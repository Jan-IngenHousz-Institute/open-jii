"use client";

import type { LucideIcon } from "lucide-react";
import { Check, Pencil, X } from "lucide-react";
import type { ChangeEvent, FocusEvent, KeyboardEvent, ReactNode, RefObject } from "react";
import { useEffect, useId, useRef, useState } from "react";
import type { z } from "zod";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import { Card } from "@repo/ui/components/card";
import { Input } from "@repo/ui/components/input";
import { Popover, PopoverAnchor } from "@repo/ui/components/popover";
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
  /**
   * Shown beside the value and outside the line that opens the editor, such as a link. `null`
   * keeps a place for one that may come, so the line is not rebuilt when it does.
   */
  adornment?: ReactNode | null;
  /** Drawn under the box while it is edited, in a popover anchored to it. */
  suggestions?: (editor: FieldSuggestions) => ReactNode;
}

/** What a field's suggestions need to draw and act while its editor is open. */
export interface FieldSuggestions {
  /** What the box holds. */
  text: string;
  /** Whether the person has typed since the editor opened. */
  hasTyped: boolean;
  anchorRef: RefObject<HTMLInputElement | null>;
  /** For the list's popover content: the box closes the list on Escape, so it does not close itself. */
  onEscapeKeyDown: (event: Event) => void;
  /** Saves the typed text, as Enter and the tick do. */
  save: () => void;
  /** Closes the editor and puts focus back on the line. */
  finish: () => void;
  isPending: boolean;
  /** Connects the suggestions to the box while they are drawn, `null` to let go. */
  setBox: (box: SuggestionBox | null) => void;
}

/** What the suggestions tell the box: the keys they take and the suggestion they point at. */
export interface SuggestionBox {
  /** Hears the box's keys while the list is open, before the field; a key it takes it prevents. */
  onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
  /** The id of the list the suggestions are in, while one is shown. */
  controls?: string;
  /** The id of the suggestion Enter would pick. */
  activeDescendant?: string;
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
    suggestions,
  } = props;
  const { t } = useTranslation("account");
  const inputId = useId();
  const errorId = useId();
  const openerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editedValue, setEditedValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [hasTyped, setHasTyped] = useState(false);
  const [isListOpen, setIsListOpen] = useState(false);
  const [box, setBox] = useState<SuggestionBox | null>(null);
  const returnFocus = useRef(false);
  const isEmpty = !value?.trim();
  const displayValue = isEmpty ? emptyValue : value;

  useEffect(() => {
    if (!isEditing && returnFocus.current) {
      returnFocus.current = false;
      openerRef.current?.focus();
    }
  }, [isEditing]);

  // A save turns the box off, which takes its focus; a failed one gives it back.
  useEffect(() => {
    if (isEditing && !isPending) (multiline ? textareaRef : inputRef).current?.focus();
  }, [isEditing, isPending, multiline]);

  const startEditing = () => {
    setEditedValue(value ?? "");
    setError(null);
    setHasTyped(false);
    setIsListOpen(false);
    setIsEditing(true);
  };

  const closeEditor = (focusOpener: boolean) => {
    setEditedValue("");
    setError(null);
    setIsListOpen(false);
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

  // Text the field would refuse is offered no suggestions.
  const isOverLimit = (text: string) =>
    props.schema !== undefined && text.trim().length > props.maxLength;

  const saveValue = async () => {
    if (props.schema) {
      const parsed = props.schema.safeParse(editedValue);
      if (!parsed.success) {
        // The message goes under the box, where an open list would hang over it.
        setIsListOpen(false);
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
    // Turning the box off while a save runs takes its focus; that is not leaving.
    if (isPending) return;
    if (event.currentTarget.contains(event.relatedTarget)) return;
    closeEditor(false);
  };

  const handleInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    setEditedValue(event.target.value);
    setHasTyped(true);
    setError(null);
    if (suggestions) {
      setIsListOpen(event.target.value.length > 0 && !isOverLimit(event.target.value));
    }
  };

  const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Enter and Escape while an input method is composing belong to it, not to the editor.
    if (event.nativeEvent.isComposing) return;
    let taken = false;
    if (isListOpen && box) {
      box.onKeyDown(event);
      taken = event.defaultPrevented;
    }
    // The box decides both Escapes, whichever layer heard it first: the list, then the editor.
    if (event.key === "Escape") {
      event.preventDefault();
      if (isListOpen) setIsListOpen(false);
      else closeEditor(true);
      return;
    }
    if (taken) return;
    if (
      suggestions &&
      event.key === "ArrowDown" &&
      !isListOpen &&
      editedValue.length > 0 &&
      !isOverLimit(editedValue)
    ) {
      event.preventDefault();
      setIsListOpen(true);
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      void saveValue();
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
      ref={textareaRef}
      onChange={(event) => setEditedValue(event.target.value)}
      placeholder={placeholder}
      disabled={isPending}
      rows={4}
      autoFocus
    />
  ) : (
    <Input
      id={inputId}
      ref={inputRef}
      value={editedValue}
      onChange={handleInputChange}
      placeholder={placeholder ?? (Icon ? emptyValue : undefined)}
      disabled={isPending}
      aria-invalid={error ? true : undefined}
      aria-describedby={error ? errorId : undefined}
      autoFocus
      onKeyDown={handleInputKeyDown}
      {...(suggestions
        ? {
            role: "combobox",
            "aria-autocomplete": "list" as const,
            "aria-expanded": isListOpen,
            "aria-controls": isListOpen ? box?.controls : undefined,
            "aria-activedescendant": isListOpen ? box?.activeDescendant : undefined,
          }
        : {})}
    />
  );

  const body =
    suggestions && !multiline ? (
      <Popover open={isListOpen} onOpenChange={setIsListOpen}>
        <PopoverAnchor asChild>{field}</PopoverAnchor>
        {errorLine}
        {suggestions({
          text: editedValue,
          hasTyped,
          anchorRef: inputRef,
          onEscapeKeyDown: (event) => event.preventDefault(),
          save: () => void saveValue(),
          finish: () => closeEditor(true),
          isPending,
          setBox,
        })}
      </Popover>
    ) : (
      <>
        {field}
        {errorLine}
      </>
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
            {body}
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
          {body}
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

  if (adornment === undefined) return line;

  return (
    <div className="flex items-center gap-2">
      <div className={adornment ? "min-w-0" : "min-w-0 flex-1"}>{line}</div>
      {adornment ? <div className="shrink-0">{adornment}</div> : null}
    </div>
  );
}
