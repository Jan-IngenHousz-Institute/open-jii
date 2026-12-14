"use client";

import { overviewProps } from "@/components/resource-list/overview-props";
import { Cpu } from "lucide-react";
import { getProtocolColumns } from "~/components/overview-table/protocol-columns";
import { ResourceList } from "~/components/resource-list/resource-list";
import {
  resourceListFilter,
  visibilityFilter,
} from "~/components/resource-list/resource-list-filter";
import { useProtocols } from "~/hooks/protocol/useProtocols/useProtocols";
import { useLocale } from "~/hooks/useLocale";
import { getSensorFamilyLabel } from "~/util/sensor-family";

import { useTranslation } from "@repo/i18n";

export function ListProtocols() {
  const list = useProtocols();
  const { t } = useTranslation("common");
  const locale = useLocale();

  return (
    <ResourceList
      list={list}
      filters={[
        resourceListFilter(list, "family", {
          label: t("protocols.columns.family"),
          icon: Cpu,
          optionLabel: getSensorFamilyLabel,
        }),
        visibilityFilter(list, "protocols", t),
      ]}
      {...overviewProps("protocols", locale, t, {
        empty: t("protocols.noProtocols"),
        placeholder: t("protocols.searchProtocols"),
        loadingLabel: t("protocols.loadingProtocols"),
        errorMessage: t("errors.failedToLoadProtocol"),
      })}
      columns={getProtocolColumns(t, locale)}
    />
  );
}
