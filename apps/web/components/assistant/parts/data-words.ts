import { formatList } from "@/components/calibrations/format-list";

import type { AssistantSource } from "@repo/api/domains/assistant/assistant.schema";
import { useTranslation } from "@repo/i18n";

// Any other dot is part of a column's name.
const OWNER = /^(?:(contributor)\.(?:id|name)|(device)\.\w+)$/;
const JOINED = "second__";

/** Names the columns of a data source, and says what was calculated from them. */
export function useDataWords({
  aggregation,
  join,
}: Pick<Extract<AssistantSource, { kind: "data" }>, "aggregation" | "join">) {
  const { t, i18n } = useTranslation("assistant");

  const nameOf = (column: string) => {
    const [, contributor, device] = OWNER.exec(column) ?? [];
    if (contributor || device) return t(`sources.columns.${contributor || device}`);
    if (!join || !column.startsWith(JOINED)) return column;
    return t("sources.columns.joined", {
      column: column.slice(JOINED.length),
      table: join.tableName,
    });
  };

  const { functions = [], groupBy = [] } = aggregation ?? {};
  const results = functions.map((item) => {
    const { function: name, column, secondColumn, partitionColumn, orderColumn } = item;
    let calculated = t(`sources.calculated.${name}`, {
      context: column === "*" ? "rows" : undefined,
      column: nameOf(column),
      second: secondColumn && nameOf(secondColumn),
    });
    if (partitionColumn) {
      calculated = t("sources.countedPer", { calculated, column: nameOf(partitionColumn) });
    }
    if (orderColumn) {
      calculated = t("sources.orderedBy", { calculated, column: nameOf(orderColumn) });
    }
    return calculated;
  });
  const groups = groupBy.map(({ column, timeBucket, widthBucket }) => {
    const bucket = timeBucket ?? (widthBucket && "step");
    return bucket ? t(`sources.per.${bucket}`, { column: nameOf(column) }) : nameOf(column);
  });
  const [calculated, columns] = [results, groups].map((names) => formatList(i18n.language, names));

  return {
    nameOf,
    /** Empty when nothing was calculated. */
    calculated: !columns
      ? calculated
      : calculated
        ? t("sources.calculatedBy", { calculated, columns })
        : t("sources.groupedBy", { columns }),
    isGrouped: groups.length > 0,
  };
}
