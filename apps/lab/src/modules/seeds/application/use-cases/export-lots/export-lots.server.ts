import { stringify } from "csv-stringify/sync";

import { spreadsheetCsv } from "../../../../../common/spreadsheet-csv.ts";
import type { Database } from "../../../../../db/client.server.ts";
import type { SeedFinderInput } from "../../../core/models/finder.ts";
import type { SeedAuthorization } from "../../services/seed-authorization.server.ts";
import { findLots } from "../find-lots/find-lots.server.ts";

export async function exportLots(
  db: Database,
  authorize: SeedAuthorization,
  input: SeedFinderInput,
) {
  const { lots } = await findLots(db, authorize, input);
  return stringify(
    lots.map((lot) => ({
      lot_code: lot.code,
      genotype_code: lot.genotype?.code ?? "",
      genotype_name: lot.genotype?.name ?? "",
      genotype_aliases: lot.genotype?.aliases.join("; ") ?? "",
      trial: lot.originTrial ?? "",
      year: lot.originYear ?? "",
      site: lot.originSite ?? "",
      plot: lot.originPlot ?? "",
      replicate: lot.originReplicate ?? "",
      lifecycle: lot.lifecycle,
      stock_attention: lot.stock,
      stock_balance: lot.balance ?? "",
      stock_unit: lot.stockUnit ?? "",
      storage: lot.storage.join("; "),
    })),
    {
      ...spreadsheetCsv,
      columns: [
        "lot_code",
        "genotype_code",
        "genotype_name",
        "genotype_aliases",
        "trial",
        "year",
        "site",
        "plot",
        "replicate",
        "lifecycle",
        "stock_attention",
        "stock_balance",
        "stock_unit",
        "storage",
      ],
    },
  );
}
