import { CodeDiff } from "@/components/workbook/upgrade/code-diff";
import { useLocale } from "@/hooks/useLocale";
import { formatDateTime } from "@/util/date";
import * as React from "react";
import { z } from "zod";

import type { AssistantChange } from "@repo/api/domains/assistant/assistant.schema";
import { zGranteeType } from "@repo/api/domains/sharing/sharing.schema";
import type { SharingGranteeType } from "@repo/api/domains/sharing/sharing.schema";
import { useTranslation } from "@repo/i18n";
import { cn } from "@repo/ui/lib/utils";

type Field = AssistantChange["fields"][number];

const LONG = 160;
const CONTEXT_LINES = 3;
const zTime = z.iso.datetime();
const zPlain = z.union([z.string(), z.number(), z.boolean(), z.null()]);
/** What reads well in one line. Anything else is shown as JSON. */
const zPlainValues = z.union([z.array(zPlain), zPlain.transform((value) => [value])]);

const GRANTEE_TYPES: Record<SharingGranteeType, string> = {
  user: "sharing.granteeTypeUser",
  team: "sharing.granteeTypeTeam",
  organization: "sharing.granteeTypeOrganization",
};

/** Such as "Embargo until" for `embargoUntil`. */
const inWords = (name: string) => {
  const words = name
    .replace(/Ids?$/, "")
    .replace(/([A-Z])/g, " $1")
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Every field that is sent, with what it replaces. */
export function ChangeFields({ change: { fields, names, state } }: { change: AssistantChange }) {
  const { t } = useTranslation("assistant");
  const { t: tCommon } = useTranslation("common");
  const locale = useLocale();

  const inOneLine = (value: z.infer<typeof zPlain>): string => {
    if (value === null || value === "") return t("change.empty");
    if (typeof value === "boolean") return t(value ? "change.yes" : "change.no");
    if (typeof value === "number") return String(value);
    if (zTime.safeParse(value).success) return formatDateTime(value, locale);
    return names[value] ?? value;
  };
  const shown = (value: Field["after"]): string => {
    const values = zPlainValues.safeParse(value).data;
    if (!values) return JSON.stringify(value, null, 2);
    return values.map(inOneLine).join(", ") || t("change.empty");
  };

  const valueOf = (name: string) => fields.find((field) => field.name === name)?.after;
  // A person, a team and an organization can have the same name.
  const granteeType = zGranteeType.safeParse(valueOf("granteeType")).data;
  const granteeId = valueOf("granteeId");
  const granteeName = typeof granteeId === "string" ? names[granteeId] : undefined;
  const grantee =
    granteeType && granteeName && `${granteeName} (${tCommon(GRANTEE_TYPES[granteeType])})`;

  const shownIn = (name: string, value: Field["after"]) => {
    if (name === "organizationId" && value === null) {
      return tCommon("organizations.picker.personal");
    }
    return name === "granteeId" && grantee ? grantee : shown(value);
  };

  const isSaved = state === "done" || state === "undone";
  const told = fields.filter(({ name }) => !(grantee && name === "granteeType"));
  return told.map(({ name, ...sent }) => {
    // An undo wrote the earlier value over the one that was sent.
    const isBack = state === "undone" && sent.before !== undefined;
    const { before, after } = isBack ? { before: sent.after, after: sent.before ?? null } : sent;
    const now = shownIn(name, after);
    const old = before === undefined ? null : shown(before);
    const isLong = [now, old ?? ""].some((text) => text.length > LONG || text.includes("\n"));
    return (
      <React.Fragment key={name}>
        <dt className={cn("text-muted-foreground wrap-anywhere", isLong && "col-span-2")}>
          {t(`change.fields.${name}`, inWords(name))}
        </dt>
        <dd className={cn("wrap-anywhere min-w-0", isLong && "col-span-2")}>
          {isLong ? (
            // Nobody should say yes to something that is folded away.
            <details open={state === "waiting"}>
              <summary className="focus-visible:ring-ring cursor-pointer rounded-sm font-medium outline-none focus-visible:ring-2">
                {t(old === null ? "change.show" : "change.compare")}
              </summary>
              <div className="pt-1.5">
                {old === null ? (
                  <pre className="bg-muted wrap-anywhere max-h-64 overflow-auto whitespace-pre-wrap rounded-md border p-2 text-[11px] leading-relaxed">
                    {now}
                  </pre>
                ) : (
                  <CodeDiff oldText={old} newText={now} contextLines={CONTEXT_LINES} />
                )}
              </div>
            </details>
          ) : (
            <>
              {old !== null && (
                <>
                  <span className="sr-only">{t(isSaved ? "change.was" : "change.from")} </span>
                  <del className="text-muted-foreground">{old}</del>
                  <span aria-hidden> → </span>
                  <span className="sr-only">{t(isSaved ? "change.now" : "change.to")} </span>
                </>
              )}
              <ins className="font-medium no-underline">{now}</ins>
            </>
          )}
        </dd>
      </React.Fragment>
    );
  });
}
