"use client";

import { PlatformHeaderDetail } from "@/components/navigation/site-header/platform-header-context";
import { ProtocolLayoutContent } from "@/components/protocol-overview/protocol-layout-content";
import { EntityLayoutShell } from "@/components/shared/entity-layout-shell";
import { useProtocol } from "@/hooks/protocol/useProtocol/useProtocol";
import { ProtocolDraftContext } from "@/hooks/useProtocolDraft";
import { ArrowLeft, Play } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { useRef } from "react";

import { useTranslation } from "@repo/i18n";
import { Button } from "@repo/ui/components/button";

interface ProtocolLayoutProps {
  children: React.ReactNode;
}

export default function ProtocolLayout({ children }: ProtocolLayoutProps) {
  const { id, locale } = useParams<{ id: string; locale: string }>();
  const raw = useRef<string | undefined>(undefined);
  const pathname = usePathname();
  const { t } = useTranslation();
  const { data, isLoading, error } = useProtocol(id);

  const isOverview = pathname === `/${locale}/platform/protocols/${id}`;
  const isRun = pathname === `/${locale}/platform/protocols/${id}/run`;

  const connectButton = (
    <Button size="sm" asChild>
      <Link href={`/${locale}/platform/protocols/${id}/run`}>
        <Play className="mr-2 h-4 w-4" />
        {t("protocolSettings.testerTitle")}
      </Link>
    </Button>
  );
  const actions = isOverview ? (
    connectButton
  ) : isRun ? (
    <Button variant="outline" size="sm" asChild>
      <Link href={`/${locale}/platform/protocols/${id}`}>
        <ArrowLeft className="mr-2 h-4 w-4" />
        {t("experiments.back")}
      </Link>
    </Button>
  ) : undefined;

  return (
    <EntityLayoutShell
      isLoading={isLoading}
      error={error}
      hasData={!!data}
      loadingMessage={t("protocols.loadingProtocols")}
      errorDescription={t("protocols.notFoundDescription")}
    >
      {data && (
        <>
          <PlatformHeaderDetail href={`/${locale}/platform/protocols/${id}`} label={data.name} />
          <ProtocolLayoutContent id={id} protocol={data} actions={actions} showTabs={!isRun}>
            <ProtocolDraftContext.Provider value={raw}>{children}</ProtocolDraftContext.Provider>
          </ProtocolLayoutContent>
        </>
      )}
    </EntityLayoutShell>
  );
}
