"use client";

import { SettingsCard } from "@/components/shared/settings-card";
import { useLocale } from "@/hooks/useLocale";
import { formatDate } from "@/util/date";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useFeatureFlagEnabled } from "~/providers/posthog-context";

import { FEATURE_FLAGS } from "@repo/analytics/feature-flags";
import type { Protocol } from "@repo/api/domains/protocol/protocol.schema";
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

import { useProtocolDelete } from "../../hooks/protocol/useProtocolDelete/useProtocolDelete";

interface ProtocolInfoCardProps {
  protocolId: string;
  protocol: Protocol;
}

export function ProtocolInfoCard({ protocolId, protocol }: ProtocolInfoCardProps) {
  const { mutateAsync: deleteProtocol, isPending: isDeleting } = useProtocolDelete(protocolId);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const router = useRouter();
  const { t } = useTranslation();
  const locale = useLocale();
  const isDeletionEnabled = useFeatureFlagEnabled(FEATURE_FLAGS.PROTOCOL_DELETION);

  const handleDeleteProtocol = async () => {
    await deleteProtocol({ id: protocolId });
    setIsDeleteDialogOpen(false);
    // Navigate to protocols list
    router.push(`/${locale}/platform/protocols`);
  };

  return (
    <SettingsCard
      title={t("protocolSettings.protocolInfo")}
      description={t("protocolSettings.protocolInfoDescription")}
      contentClassName="space-y-6"
    >
      <div className="space-y-2 text-sm">
        <div>
          <span className="font-medium">{t("protocolSettings.created")}:</span>{" "}
          {formatDate(protocol.createdAt)}
        </div>
        <div>
          <span className="font-medium">{t("protocolSettings.updated")}:</span>{" "}
          {formatDate(protocol.updatedAt)}
        </div>
        <div>
          <span className="font-medium">{t("protocols.protocolId")}:</span>{" "}
          <span className="font-mono text-xs">{protocol.id}</span>
        </div>
      </div>

      {isDeletionEnabled && (
        <div className="border-t pt-4">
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
                  {t("common.confirmDelete", { name: protocol.name })}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter className="mt-4">
                <Button variant="outline" onClick={() => setIsDeleteDialogOpen(false)}>
                  {t("protocolSettings.cancel")}
                </Button>
                <Button variant="destructive" onClick={handleDeleteProtocol} disabled={isDeleting}>
                  {isDeleting ? t("protocolSettings.deleting") : t("protocolSettings.delete")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      )}
    </SettingsCard>
  );
}
