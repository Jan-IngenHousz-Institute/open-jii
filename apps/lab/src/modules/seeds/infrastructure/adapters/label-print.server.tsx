import { stringify } from "csv-stringify/sync";
import { renderToStaticMarkup } from "react-dom/server";

import { spreadsheetCsv } from "../../../../common/spreadsheet-csv.ts";
import { PrintedSeedLabel } from "../../../../components/seeds/printed-label.tsx";
import labelCss from "../../../../components/seeds/seed-labels.css?inline";
import type { SeedLabel } from "../../core/models/label.ts";

export function seedLabelCsv(labels: SeedLabel[]) {
  return stringify(
    labels.map((label) => ({
      packet_code: label.packetCode,
      lot_code: label.lot.code,
      genotype: label.genotype?.name ?? "",
      origin_plot: label.originPlot ?? "",
      label_code: label.labelCode,
      scan_text: label.scanText,
    })),
    {
      ...spreadsheetCsv,
      columns: ["packet_code", "lot_code", "genotype", "origin_plot", "label_code", "scan_text"],
    },
  );
}

// A self-contained HTML download prints offline or saves as PDF with the
// browser. React escapes recorded text; no external assets or scripts load.
export function seedLabelSheet(labels: SeedLabel[]) {
  return (
    "<!doctype html>" +
    renderToStaticMarkup(
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width,initial-scale=1" />
          <meta
            httpEquiv="Content-Security-Policy"
            content="default-src 'none'; style-src 'unsafe-inline'"
          />
          <title>Seed packet labels</title>
          <style>{`@page { size:A4; margin:8mm; } body { margin:0; font:14px system-ui,sans-serif; } .seed-label-sheet { display:grid; grid-template-columns:repeat(3,62mm); gap:3mm; } .seed-packet-label { width:62mm; height:28mm; } ${labelCss}`}</style>
        </head>
        <body>
          <div className="seed-label-sheet">
            {labels.map((label) => (
              <PrintedSeedLabel key={label.packetId} label={label} />
            ))}
          </div>
        </body>
      </html>,
    )
  );
}
