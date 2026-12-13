import { QRCodeSVG } from "qrcode.react";

import type { SeedLabel } from "../../modules/seeds/core/models/label.ts";

export function PrintedSeedLabel({ label }: { label: SeedLabel }) {
  return (
    <div className="seed-packet-label">
      <QRCodeSVG
        value={label.scanText}
        size={88}
        marginSize={4}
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
