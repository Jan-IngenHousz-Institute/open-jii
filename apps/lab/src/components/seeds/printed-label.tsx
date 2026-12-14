import { QrCode } from "@repo/ui/components/qr-code";

import type { SeedLabel } from "../../modules/seeds/core/models/label.ts";

export function PrintedSeedLabel({ label }: { label: SeedLabel }) {
  return (
    <div className="seed-packet-label">
      <QrCode
        value={label.scanText}
        size={88}
        level="L"
        color="#000000"
        title={`Seed packet ${label.packetCode}`}
      />
      <div className="seed-label-text">
        <strong>{label.lot.code}</strong>
        <span>{label.packetCode}</span>
        <span title={label.genotype?.name}>{label.genotype?.name ?? "Genotype unassigned"}</span>
        <span title={label.originPlot ?? undefined}>Plot {label.originPlot ?? "unknown"}</span>
        <code>{label.labelCode}</code>
      </div>
    </div>
  );
}
