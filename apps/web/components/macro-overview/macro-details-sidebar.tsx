"use client";

import { IntentLink } from "@/components/navigation/intent-link/intent-link";
import { personName } from "@/components/people/person-name";
import { useMacroDelete } from "@/hooks/macro/useMacroDelete/useMacroDelete";
import { useMacroUpdate } from "@/hooks/macro/useMacroUpdate/useMacroUpdate";
import { useLocale } from "@/hooks/useLocale";
import { formatDate } from "@/util/date";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useFeatureFlagEnabled } from "~/providers/posthog-context";
import { parseApiError } from "~/util/apiError";

import { FEATURE_FLAGS } from "@repo/analytics/feature-flags";
import type { MacroDetail, MacroLanguage } from "@repo/api/domains/macro/macro.schema";
import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@repo/ui/components/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";
import { Separator } from "@repo/ui/components/separator";
import { toast } from "@repo/ui/hooks/use-toast";

import { useMacroCompatibleProtocols } from "../../hooks/macro/useMacroCompatibleProtocols/useMacroCompatibleProtocols";
import { MacroCompatibleProtocolsCard } from "../macro-settings/macro-compatible-protocols-card";
import { OwningOrganizationField } from "../organizations/owning-organization-field";
import { DetailsSidebarCard } from "../shared/details-sidebar-card";
import { ResourcePublishControl } from "../visibility/resource-publish-control";

interface MacroDetailsSidebarProps {
  macroId: string;
  macro: MacroDetail;
}

export function MacroDetailsSidebar({ macroId, macro }: MacroDetailsSidebarProps) {
  const { t } = useTranslation(["macro", "common"]);
  const { t: tCommon } = useTranslation("common");
  const locale = useLocale();
  const router = useRouter();

  // Capability, not ownership: an `admin` grantee edits, a `viewer` does
  // not, and deletion/publishing follow `manage` — all decided by the backend.
  const { canUpdate, canManage, canTransfer } = macro.capabilities;
  const isDeletionEnabled = useFeatureFlagEnabled(FEATURE_FLAGS.MACRO_DELETION);

  const { mutateAsync: updateMacro, isPending: isUpdating } = useMacroUpdate(macroId);
  const { mutateAsync: deleteMacro, isPending: isDeleting } = useMacroDelete();
  const { data: compatibleProtocolsData } = useMacroCompatibleProtocols(macroId);
  const compatibleProtocolsCount = compatibleProtocolsData?.length ?? 0;

  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);

  const handleLanguageChange = async (newLanguage: string) => {
    await updateMacro(
      {
        id: macroId,
        language: newLanguage as MacroLanguage,
      },
      {
        onSuccess: () => {
          toast({ description: t("macros.macroUpdated") });
        },
        onError: (err) => {
          toast({ description: parseApiError(err)?.message, variant: "destructive" });
        },
      },
    );
  };

  const handleDelete = async () => {
    await deleteMacro({ id: macroId });
    setIsDeleteDialogOpen(false);
    router.push(`/${locale}/platform/macros`);
  };

  return (
    <DetailsSidebarCard
      title={t("macros.detailsTitle")}
      collapsedSummary={`${tCommon("common.updated")} ${formatDate(macro.updatedAt)}, ${t("macros.macroId")} ${macro.id.slice(0, 8)}...`}
    >
      <div className="space-y-1">
        <h4 className="text-sm font-medium">{t("macros.macroId")}</h4>
        <p className="font-mono text-sm text-muted-foreground">{macro.id}</p>
      </div>

      <div className="space-y-1">
        <h4 className="text-sm font-medium">{t("macros.language")}</h4>
        {canUpdate ? (
          <Select value={macro.language} onValueChange={handleLanguageChange} disabled={isUpdating}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="python">Python</SelectItem>
              <SelectItem value="r">R</SelectItem>
              <SelectItem value="javascript">JavaScript</SelectItem>
            </SelectContent>
          </Select>
        ) : (
          <p className="text-sm text-muted-foreground capitalize">{macro.language}</p>
        )}
      </div>

      <div className="space-y-1">
        <h4 className="text-sm font-medium">{tCommon("common.updated")}</h4>
        <p className="text-sm text-muted-foreground">{formatDate(macro.updatedAt)}</p>
      </div>

      <div className="space-y-1">
        <h4 className="text-sm font-medium">{tCommon("common.created")}</h4>
        <p className="text-sm text-muted-foreground">{formatDate(macro.createdAt)}</p>
      </div>

      <div className="space-y-1">
        <h4 className="text-sm font-medium">{tCommon("common.createdBy")}</h4>
        <p className="text-sm text-muted-foreground">
          {personName({ displayName: macro.createdByName }, tCommon)}
        </p>
      </div>

      <OwningOrganizationField
        resourceType="macro"
        resourceId={macroId}
        organizationId={macro.organizationId}
        organizationName={macro.organizationName}
        canTransfer={canTransfer}
      />

      {macro.forkedFrom ? (
        <div className="space-y-1">
          <h4 className="text-sm font-medium">{tCommon("common.forkedFrom")}</h4>
          <IntentLink
            href={`/${locale}/platform/macros/${macro.forkedFrom}`}
            className="block w-fit text-sm text-primary underline underline-offset-2 hover:text-primary/80"
          >
            {tCommon("common.viewOriginal")}
          </IntentLink>
        </div>
      ) : null}

      {/* Visibility + the one-way publish action. */}
      <ResourcePublishControl
        resourceType="macro"
        resourceId={macroId}
        visibility={macro.visibility}
        canManage={canManage}
      />

      {/* Compatible Protocols Section */}
      <Separator decorative={false} />

      {canUpdate ? (
        <MacroCompatibleProtocolsCard macroId={macroId} embedded />
      ) : (
        <div className="space-y-1">
          <h4 className="text-sm font-medium">{t("macroSettings.compatibleProtocols")}</h4>
          <p className="text-sm text-muted-foreground">
            {compatibleProtocolsCount > 0
              ? `${compatibleProtocolsCount} ${compatibleProtocolsCount === 1 ? "protocol" : "protocols"}`
              : t("macroSettings.noCompatibleProtocols")}
          </p>
        </div>
      )}

      {/* Danger Zone */}
      {canManage && isDeletionEnabled && (
        <>
          <Separator decorative={false} />
          <div>
            <h5 className="mb-2 text-base font-medium text-destructive">
              {t("macroSettings.dangerZone")}
            </h5>
            <p className="mb-4 text-sm text-muted-foreground">{t("macroSettings.deleteWarning")}</p>
            <Dialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
              <DialogTrigger asChild>
                <Button variant="destructive">{t("macroSettings.deleteMacro")}</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle className="text-destructive">
                    {t("macroSettings.deleteMacro")}
                  </DialogTitle>
                  <DialogDescription>
                    {tCommon("common.confirmDelete", { name: macro.name })}
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter className="mt-4">
                  <Button variant="outline" onClick={() => setIsDeleteDialogOpen(false)}>
                    {t("macroSettings.cancel")}
                  </Button>
                  <Button variant="destructive" onClick={handleDelete} disabled={isDeleting}>
                    {isDeleting ? t("macroSettings.deleting") : t("macroSettings.delete")}
                  </Button>
                </DialogFooter>
              </DialogContent>
            </Dialog>
          </div>
        </>
      )}
    </DetailsSidebarCard>
  );
}
