"use client";

import { SettingsCard } from "@/components/shared/settings-card";

import { useTranslation } from "@repo/i18n";

import { ProtocolSearchDropdown } from "../resource-search-dropdown";

interface MeasurementPanelProps {
  selectedProtocolId?: string;
  onChange: (protocolId: string) => void;
  disabled?: boolean;
}

export function MeasurementPanel({
  selectedProtocolId = "",
  onChange,
  disabled = false,
}: MeasurementPanelProps) {
  const { t } = useTranslation("common");

  return (
    <SettingsCard title={t("experiments.measurementPanelTitle")}>
      <ProtocolSearchDropdown
        value={selectedProtocolId}
        onSelect={({ id }) => onChange(id)}
        disabled={disabled}
      />
    </SettingsCard>
  );
}
