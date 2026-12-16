"use client";

import { IotProtocolRunner } from "@/components/iot/iot-protocol-runner";
import { CodeTesterLayout } from "@/components/shared/code-tester-layout";
import { ProtocolCodePanel } from "@/components/shared/protocol-code-panel";
import { useProtocol } from "@/hooks/protocol/useProtocol/useProtocol";
import { useProtocolDraft } from "@/hooks/useProtocolDraft";
import { useIotBrowserSupport } from "~/hooks/iot/useIotBrowserSupport";

import { useTranslation } from "@repo/i18n";

interface ProtocolRunContentProps {
  protocolId: string;
}

export function ProtocolRunContent({ protocolId }: ProtocolRunContentProps) {
  const { data: protocolData, isLoading } = useProtocol(protocolId);
  const { t } = useTranslation();

  const family = protocolData?.family;
  const browserSupport = useIotBrowserSupport(family);

  const { editor } = useProtocolDraft(protocolId, protocolData);

  const protocol = protocolData;
  // Capability, not ownership — the run view edits the same protocol code
  // as the detail page, so it must honour the same grant-derived permission.
  const canEditCode = protocol?.capabilities.canUpdate ?? false;

  if (isLoading) {
    return <div>{t("common.loading")}</div>;
  }

  if (!protocol) {
    return (
      <div className="space-y-8">
        <div className="text-center">
          <h4 className="text-lg font-medium">{t("protocols.notFound")}</h4>
          <p className="text-muted-foreground text-sm">{t("protocols.notFoundDescription")}</p>
        </div>
      </div>
    );
  }

  const protocolCode = editor.isEditing ? editor.editedCode : protocol.code;
  const codePanel = (
    <ProtocolCodePanel
      {...editor}
      family={protocol.family}
      code={protocol.code}
      canEdit={canEditCode}
      placeholder={t("newProtocol.codePlaceholder")}
      height="100%"
      borderless
    />
  );

  return (
    <div className="flex h-[calc(100vh-10rem)] min-h-[500px] flex-col">
      <CodeTesterLayout
        codePanel={codePanel}
        testerPanel={
          <IotProtocolRunner
            protocolCode={protocolCode}
            sensorFamily={protocol.family}
            layout="vertical"
          />
        }
        testerTitle={t("protocolSettings.testerTitle")}
        browserSupport={browserSupport}
      />
    </div>
  );
}
