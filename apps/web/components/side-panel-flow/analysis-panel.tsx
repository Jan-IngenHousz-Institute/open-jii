"use client";

import { SettingsCard } from "@/components/shared/settings-card";
import { useProtocol } from "@/hooks/protocol/useProtocol/useProtocol";
import { useProtocolCompatibleMacros } from "@/hooks/protocol/useProtocolCompatibleMacros/useProtocolCompatibleMacros";
import { AlertTriangle } from "lucide-react";
import { useMemo } from "react";

import { useTranslation } from "@repo/i18n";

import { MacroSearchDropdown } from "../resource-search-dropdown";

interface AnalysisPanelProps {
  selectedMacroId?: string;
  onChange: (macroId: string) => void;
  disabled?: boolean;
  upstreamProtocolId?: string;
}

export function AnalysisPanel({
  selectedMacroId = "",
  onChange,
  disabled = false,
  upstreamProtocolId,
}: AnalysisPanelProps) {
  const { t } = useTranslation("common");

  // Fetch the upstream protocol name for recommendation context
  const { data: upstreamProtocol } = useProtocol(upstreamProtocolId ?? "", !!upstreamProtocolId);

  // Fetch compatible macros for the upstream protocol
  const { data: compatibleData } = useProtocolCompatibleMacros(
    upstreamProtocolId ?? "",
    !!upstreamProtocolId,
  );

  const compatibleMacroIds = useMemo(
    () => new Set((compatibleData ?? []).map((entry) => entry.macro.id)),
    [compatibleData],
  );
  const hasRecommendations = !!upstreamProtocolId && compatibleMacroIds.size > 0;
  const showIncompatibilityWarning =
    selectedMacroId && hasRecommendations && !compatibleMacroIds.has(selectedMacroId);

  return (
    <SettingsCard title={t("experiments.analysisPanelTitle")} contentClassName="space-y-3">
      <MacroSearchDropdown
        value={selectedMacroId}
        onSelect={({ id }) => onChange(id)}
        disabled={disabled}
        recommendedIds={hasRecommendations ? compatibleMacroIds : undefined}
        recommendedReason={
          hasRecommendations && upstreamProtocol?.name
            ? t("common.compatibleWithProtocol", { protocolName: upstreamProtocol.name })
            : undefined
        }
      />

      {showIncompatibilityWarning && (
        <div className="border-status-stale-foreground/30 bg-status-stale text-status-stale-foreground flex items-center gap-2 rounded-md border p-3 text-sm">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>{t("experiments.macroIncompatibilityWarning")}</span>
        </div>
      )}
    </SettingsCard>
  );
}
