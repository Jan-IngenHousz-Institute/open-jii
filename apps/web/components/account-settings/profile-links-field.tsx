"use client";

import { Pencil } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import type { ProfileLink } from "@repo/api/domains/user/user.schema";
import { PROFILE_LINKS_MAX } from "@repo/api/domains/user/user.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

import { ProfileLinksEditor } from "./profile-links-editor";

interface ProfileLinksFieldProps {
  links: ProfileLink[];
  /** The new list, and the list the editor opened with. */
  onSave: (links: ProfileLink[], startedFrom: ProfileLink[]) => Promise<void>;
  isPending?: boolean;
  readOnly?: boolean;
}

export function ProfileLinksField({
  links,
  onSave,
  isPending = false,
  readOnly = false,
}: ProfileLinksFieldProps) {
  const { t } = useTranslation("account");
  const headingId = useId();
  const openerRef = useRef<HTMLButtonElement>(null);
  const [isEditing, setIsEditing] = useState(false);
  const returnFocus = useRef(false);

  useEffect(() => {
    if (!isEditing && returnFocus.current) {
      returnFocus.current = false;
      openerRef.current?.focus();
    }
  }, [isEditing]);

  const counter = t("settings.ProfileInformationCard.countOfMax", {
    count: links.length,
    max: PROFILE_LINKS_MAX,
  });

  const closeEditor = () => {
    returnFocus.current = true;
    setIsEditing(false);
  };

  if (isEditing) {
    return (
      <ProfileLinksEditor
        links={links}
        onSave={onSave}
        onClose={closeEditor}
        isPending={isPending}
      />
    );
  }

  const heading = (
    <span className="min-w-0 flex-1 space-y-1">
      <span className="flex items-center justify-between gap-3">
        <span id={headingId} className="text-xs font-medium text-muted-foreground uppercase">
          {t("settings.ProfileInformationCard.linksHeading")}
        </span>
        {/* The pencil sits before the counter so both counters on the card end at one edge. */}
        <span className="flex items-center gap-2">
          {readOnly ? null : (
            <Pencil className="size-4 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100" />
          )}
          {links.length > 0 ? (
            <span className="text-xs text-muted-foreground">{counter}</span>
          ) : null}
        </span>
      </span>
      {links.length === 0 ? (
        <span className="block text-sm text-muted-foreground">
          {t("settings.ProfileInformationCard.linksEmpty")}
        </span>
      ) : null}
    </span>
  );

  return (
    <section aria-labelledby={headingId} className="space-y-1">
      {readOnly ? (
        <div className="flex w-full items-start gap-3 px-3 py-2 text-left">{heading}</div>
      ) : (
        <Button
          ref={openerRef}
          type="button"
          variant="ghost"
          className="group flex h-auto w-full items-start justify-between gap-3 px-3 py-2 text-left font-normal whitespace-normal"
          onClick={() => setIsEditing(true)}
        >
          {heading}
        </Button>
      )}
      {links.length > 0 ? (
        <ul className="space-y-1 px-3">
          {/* Keyed by position: two links can be identical, and this list is never reordered. */}
          {links.map((link, index) => (
            <li key={index} className="min-w-0 text-sm break-words">
              <span className="font-medium">{link.label}</span>{" "}
              <a
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                className="break-all text-primary underline underline-offset-2"
              >
                {link.url}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
