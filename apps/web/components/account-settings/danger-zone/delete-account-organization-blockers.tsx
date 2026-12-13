"use client";

import { InsetPanel } from "@/components/shared/inset-panel";
import { Building2, ExternalLink } from "lucide-react";

import type { DeletionBlockerOrganization } from "@repo/api/domains/user/user.schema";
import { useTranslation } from "@repo/i18n";

interface DeleteAccountOrganizationBlockersProps {
  organizations: DeletionBlockerOrganization[];
  locale: string;
  hasResourceBlockers?: boolean;
}

/**
 * The organizations the user is the last owner of. Nothing here can be cleared from the
 * dialog — promoting an owner and deleting the organization both live on its own pages —
 * so each row is a link there rather than a picker.
 *
 * Deliberately the first thing in the dialog body. A resource is blocked when nobody
 * else can administer it, and being its owning organization's only owner is one of the
 * two ways that happens — so promoting a second owner here clears this section *and*
 * every resource row that this organization owns. Presenting the two as independent work
 * is what made people do it twice.
 */
export function DeleteAccountOrganizationBlockers({
  organizations,
  locale,
  hasResourceBlockers = false,
}: DeleteAccountOrganizationBlockersProps) {
  const { t } = useTranslation("account");

  return (
    <InsetPanel tone="destructive" className="flex shrink-0 flex-col gap-3 text-sm">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-destructive/10 text-destructive">
          <Building2 className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <p className="font-medium text-destructive">
            {t("dangerZone.delete.organizationBlockers.title")}
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t("dangerZone.delete.organizationBlockers.description")}
          </p>
          {hasResourceBlockers && (
            <p className="text-xs leading-relaxed font-medium text-foreground">
              {t("dangerZone.delete.organizationBlockers.alsoClearsResources")}
            </p>
          )}
        </div>
      </div>

      <ul className="space-y-2">
        {organizations.map((organization) => (
          <li
            key={organization.id}
            className="flex items-center justify-between gap-2 rounded-md border border-border bg-background p-3 shadow-sm"
          >
            <span className="min-w-0 truncate font-medium">{organization.name}</span>
            <a
              href={`/${locale}/platform/organizations/${organization.id}/members`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-7 max-w-[46%] min-w-0 shrink-0 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground sm:max-w-none"
            >
              <span className="truncate">
                {t("dangerZone.delete.organizationBlockers.manageLink")}
              </span>
              <ExternalLink className="h-3 w-3" />
            </a>
          </li>
        ))}
      </ul>
    </InsetPanel>
  );
}
