"use client";

import { ErrorDisplay } from "@/components/error-display";
import { ProtocolDetailsSidebar } from "@/components/protocol-overview/protocol-details-sidebar";
import { InlineEditableDescription } from "@/components/shared/inline-editable-description";
import { ProtocolCodePanel } from "@/components/shared/protocol-code-panel";
import { useProtocol } from "@/hooks/protocol/useProtocol/useProtocol";
import { useProtocolDraft } from "@/hooks/useProtocolDraft";
import { useRecordVisit } from "@/hooks/visits/useRecordVisit/useRecordVisit";
import { use } from "react";
import { parseApiError } from "~/util/apiError";

import { useTranslation } from "@repo/i18n";
import { toast } from "@repo/ui/hooks/use-toast";

interface ProtocolOverviewPageProps {
  params: Promise<{ id: string }>;
}

export default function ProtocolOverviewPage({ params }: ProtocolOverviewPageProps) {
  const { id } = use(params);
  const { data, isLoading, error } = useProtocol(id);
  useRecordVisit("protocol", id, Boolean(data));
  const { t } = useTranslation();
  const { editor, updateProtocol, isUpdating } = useProtocolDraft(id, data);

  if (isLoading) {
    return <div>{t("common.loading")}</div>;
  }

  if (error) {
    return <ErrorDisplay error={error} title={t("errors.failedToLoadProtocol")} />;
  }

  if (!data) {
    return <div>{t("protocols.notFound")}</div>;
  }

  const protocol = data;
  // Capability, not ownership: a "Can edit" grantee edits here too.
  const { canUpdate } = protocol.capabilities;

  const handleDescriptionSave = async (newDescription: string) => {
    await updateProtocol(
      { id, description: newDescription },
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

  return (
    <div className="flex flex-col gap-6 lg:flex-row">
      <ProtocolDetailsSidebar protocolId={id} protocol={protocol} />

      <div className="min-w-0 flex-1 space-y-10 lg:order-1">
        <InlineEditableDescription
          description={protocol.description ?? ""}
          hasAccess={canUpdate}
          onSave={handleDescriptionSave}
          isPending={isUpdating}
          title={t("protocols.descriptionTitle")}
          saveLabel={t("common.save")}
          cancelLabel={t("common.cancel")}
          placeholder={t("protocols.descriptionPlaceholder")}
        />

        <ProtocolCodePanel
          {...editor}
          family={protocol.family}
          code={protocol.code}
          canEdit={canUpdate}
          title={t("protocols.codeTitle")}
          placeholder={t("protocols.codePlaceholder")}
        />
      </div>
    </div>
  );
}
