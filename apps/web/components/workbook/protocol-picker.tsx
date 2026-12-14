"use client";

import { useProtocolCreate } from "@/hooks/protocol/useProtocolCreate/useProtocolCreate";
import { useProtocolPicker } from "@/hooks/usePickerSearch";
import { SENSOR_FAMILY_OPTIONS } from "@/util/sensor-family";
import type { ReactNode } from "react";
import { useState } from "react";

import type { ProtocolFamily, SensorFamily } from "@repo/api/domains/protocol/protocol.schema";
import { zProtocolFamily } from "@repo/api/domains/protocol/protocol.schema";
import type { ProtocolCell } from "@repo/api/domains/workbook/workbook-cells.schema";
import { useTranslation } from "@repo/i18n";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@repo/ui/components/select";

import { CellPicker, PickerFamilyLabel } from "./cell-picker";

const isDisabledFamily = (family: SensorFamily) =>
  SENSOR_FAMILY_OPTIONS.find((o) => o.value === family)?.disabled ?? false;

interface ProtocolPickerProps {
  sensorFamily?: SensorFamily;
  onSelect: (cell: ProtocolCell) => void;
  children: ReactNode;
}

export function ProtocolPicker({
  sensorFamily = "multispeq",
  onSelect,
  children,
}: ProtocolPickerProps) {
  const { t } = useTranslation("common");
  const picker = useProtocolPicker();
  // Ingest-only sensor families cannot create a locally runnable protocol.
  const creatableFamily = isDisabledFamily(sensorFamily)
    ? "multispeq"
    : zProtocolFamily.parse(sensorFamily);
  const [newFamily, setNewFamily] = useState<ProtocolFamily>(creatableFamily);
  const createProtocol = useProtocolCreate();

  function select({ id, name }: { id: string; name: string }) {
    onSelect({
      id: crypto.randomUUID(),
      type: "protocol",
      isCollapsed: false,
      payload: { protocolId: id, version: 1, name },
    });
  }

  return (
    <CellPicker
      kind="protocol"
      picker={picker}
      onSelect={select}
      onReset={() => setNewFamily(creatableFamily)}
      onCreate={async (name) => {
        if (isDisabledFamily(newFamily)) return;
        const { id } = await createProtocol.mutateAsync({ name, family: newFamily, code: [] });
        select({ id, name });
      }}
      createOptions={
        <Select value={newFamily} onValueChange={(v) => setNewFamily(zProtocolFamily.parse(v))}>
          <SelectTrigger aria-label={t("protocols.family")} className="h-8 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {SENSOR_FAMILY_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value} disabled={opt.disabled}>
                <PickerFamilyLabel family={opt.value} />
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
    >
      {children}
    </CellPicker>
  );
}
