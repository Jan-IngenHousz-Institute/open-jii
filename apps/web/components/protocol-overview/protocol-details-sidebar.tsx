"use client";

import { IntentLink } from "@/components/navigation/intent-link/intent-link";
import { personName } from "@/components/people/person-name";
import { useProtocolUpdate } from "@/hooks/protocol/useProtocolUpdate/useProtocolUpdate";
import { useLocale } from "@/hooks/useLocale";
import { formatDate } from "@/util/date";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useFeatureFlagEnabled } from "~/providers/posthog-context";
import { parseApiError } from "~/util/apiError";
import { getSensorFamilyLabel, SENSOR_FAMILY_OPTIONS } from "~/util/sensor-family";

import { FEATURE_FLAGS } from "@repo/analytics/feature-flags";
import type { ProtocolDetail } from "@repo/api/domains/protocol/protocol.schema";
import { zProtocolFamily } from "@repo/api/domains/protocol/protocol.schema";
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

import { useProtocolCompatibleMacros } from "../../hooks/protocol/useProtocolCompatibleMacros/useProtocolCompatibleMacros";
import { useProtocolDelete } from "../../hooks/protocol/useProtocolDelete/useProtocolDelete";
import { OwningOrganizationField } from "../organizations/owning-organization-field";
import { ProtocolCompatibleMacrosCard } from "../protocol-settings/protocol-compatible-macros-card";
import { DetailsSidebarCard } from "../shared/details-sidebar-card";
import { ResourcePublishControl } from "../visibility/resource-publish-control";

interface ProtocolDetailsSidebarProps {
  protocolId: string;
  protocol: ProtocolDetail;
}

export function ProtocolDetailsSidebar({ protocolId, protocol }: ProtocolDetailsSidebarProps) {
  const { t } = useTranslation();
  const { t: tCommon } = useTranslation("common");
  const locale = useLocale();
  const router = useRouter();

  // Capability, not ownership — see the macro sidebar.
  const { canUpdate, canManage, canTransfer } = protocol.capabilities;
  const isDeletionEnabled = useFeatureFlagEnabled(FEATURE_FLAGS.PROTOCOL_DELETION);

  const { mutateAsync: updateProtocol, isPending: isUpdating } = useProtocolUpdate(protocolId);
  const { mutateAsync: deleteProtocol, isPending: isDeleting } = useProtocolDelete(protocolId);
  const { data: compatibleMacrosData } = useProtocolCompatibleMacros(protocolId);
  const compatibleMacrosCount = compatibleMacrosData?.length ?? 0;

  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);

  const handleFamilyChange = async (newFamily: string) => {
    await updateProtocol(
      {
        id: protocolId,
        // Parsed, not cast: the select lists selectable families only, the
        // contract confirms it.
        family: zProtocolFamily.parse(newFamily),
      },
      {
        onSuccess: () => {
          toast({ description: t("protocols.protocolUpdated") });
        },
        onError: (err) => {
          toast({ description: parseApiError(err)?.message, variant: "destructive" });
        },
      },
    );
  };

  const handleDelete = async () => {
    await deleteProtocol({ id: protocolId });
    setIsDeleteDialogOpen(false);
    router.push(`/${locale}/platform/protocols`);
  };

  return (
    <DetailsSidebarCard
      title={t("protocols.detailsTitle")}
      collapsedSummary={`${tCommon("common.updated")} ${formatDate(protocol.updatedAt)}, ${t("protocols.protocolId")} ${protocol.id.slice(0, 8)}...`}
    >
      <div className="space-y-1">
        <h4 className="text-sm font-medium">{t("protocols.protocolId")}</h4>
        <p className="font-mono text-sm text-muted-foreground">{protocol.id}</p>
      </div>

      <div className="space-y-1">
        <h4 className="text-sm font-medium">{t("protocols.family")}</h4>
        {canUpdate ? (
          <Select value={protocol.family} onValueChange={handleFamilyChange} disabled={isUpdating}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SENSOR_FAMILY_OPTIONS.map((opt) => (
                <SelectItem key={opt.value} value={opt.value} disabled={opt.disabled}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <p className="text-sm text-muted-foreground capitalize">
            {getSensorFamilyLabel(protocol.family)}
          </p>
        )}
      </div>

      <div className="space-y-1">
        <h4 className="text-sm font-medium">{tCommon("common.updated")}</h4>
        <p className="text-sm text-muted-foreground">{formatDate(protocol.updatedAt)}</p>
      </div>

      <div className="space-y-1">
        <h4 className="text-sm font-medium">{tCommon("common.created")}</h4>
        <p className="text-sm text-muted-foreground">{formatDate(protocol.createdAt)}</p>
      </div>

      <div className="space-y-1">
        <h4 className="text-sm font-medium">{t("experiments.createdBy")}</h4>
        <p className="text-sm text-muted-foreground">
          {personName({ displayName: protocol.createdByName }, tCommon)}
        </p>
      </div>

      <OwningOrganizationField
        resourceType="protocol"
        resourceId={protocolId}
        organizationId={protocol.organizationId}
        organizationName={protocol.organizationName}
        canTransfer={canTransfer}
      />

      {protocol.forkedFrom ? (
        <div className="space-y-1">
          <h4 className="text-sm font-medium">{tCommon("common.forkedFrom")}</h4>
          <IntentLink
            href={`/${locale}/platform/protocols/${protocol.forkedFrom}`}
            className="block w-fit text-sm text-primary underline underline-offset-2 hover:text-primary/80"
          >
            {tCommon("common.viewOriginal")}
          </IntentLink>
        </div>
      ) : null}

      {/* Visibility + the one-way publish action. */}
      <ResourcePublishControl
        resourceType="protocol"
        resourceId={protocolId}
        visibility={protocol.visibility}
        canManage={canManage}
      />

      {/* Compatible Macros Section */}
      <Separator decorative={false} />

      {canUpdate ? (
        <ProtocolCompatibleMacrosCard protocolId={protocolId} embedded />
      ) : (
        <div className="space-y-1">
          <h4 className="text-sm font-medium">{t("protocolSettings.compatibleMacros")}</h4>
          <p className="text-sm text-muted-foreground">
            {compatibleMacrosCount > 0
              ? `${compatibleMacrosCount} ${compatibleMacrosCount === 1 ? "macro" : "macros"}`
              : t("protocolSettings.noCompatibleMacros")}
          </p>
        </div>
      )}

      {/* Danger Zone */}
      {canManage && isDeletionEnabled && (
        <>
          <Separator decorative={false} />
          <div>
            <h5 className="mb-2 text-base font-medium text-destructive">
              {t("protocolSettings.dangerZone")}
            </h5>
            <p className="mb-4 text-sm text-muted-foreground">
              {t("protocolSettings.deleteWarning")}
            </p>
            <Dialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
              <DialogTrigger asChild>
                <Button variant="destructive">{t("protocolSettings.deleteProtocol")}</Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle className="text-destructive">
                    {t("protocolSettings.deleteProtocol")}
                  </DialogTitle>
                  <DialogDescription>
                    {tCommon("common.confirmDelete", { name: protocol.name })}
                  </DialogDescription>
                </DialogHeader>
                <DialogFooter className="mt-4">
                  <Button variant="outline" onClick={() => setIsDeleteDialogOpen(false)}>
                    {t("protocolSettings.cancel")}
                  </Button>
                  <Button variant="destructive" onClick={handleDelete} disabled={isDeleting}>
                    {isDeleting ? t("protocolSettings.deleting") : t("protocolSettings.delete")}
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
