import { CheckCircle2 } from "lucide-react-native";
import React from "react";
import type { OfflineState } from "~/features/measurement-flow/hooks/use-experiments-flow-meta";
import { useTranslation } from "~/shared/i18n";
import { Tag } from "~/shared/ui/Tag";
import { useThemeColors } from "~/shared/ui/hooks/use-theme-colors";

/** Says whether the experiment can be measured without a connection. */
export function OfflineStateTag({ state }: { state: OfflineState | "no-workbook" }) {
  const colors = useThemeColors();
  const { t } = useTranslation("measurementFlow");

  if (state === "unknown") return null;
  if (state === "ready") {
    return (
      <Tag variant="synced" icon={<CheckCircle2 size={12} color={colors.statusActiveForeground} />}>
        {t("measurementFlow:offlineIndicator.ready")}
      </Tag>
    );
  }
  return state === "missing" ? (
    <Tag variant="queued">{t("measurementFlow:offlineIndicator.missing")}</Tag>
  ) : (
    <Tag>{t("measurementFlow:offlineIndicator.noWorkbook")}</Tag>
  );
}
