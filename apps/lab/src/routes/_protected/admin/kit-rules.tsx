import { useQueryClient, useSuspenseQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "@repo/ui/components/button";
import { Card, CardContent, CardHeader, CardTitle } from "@repo/ui/components/card";

import { DataTable } from "../../../components/data-table.tsx";
import type { DataColumn } from "../../../components/data-table.tsx";
import {
  ConsumableEditor,
  KitParametersEditor,
  KitRuleEditor,
} from "../../../components/kit-rule-editor.tsx";
import { utcTime } from "../../../components/request-dialog.tsx";
import {
  kitBasisLabels,
  kitConditionLabels,
  parameterLabels,
} from "../../../modules/equipment/core/models/kit-administration.ts";
import { proposalSettingLabels } from "../../../modules/equipment/core/models/proposal.ts";
import { kitAdministrationQuery } from "../../../modules/equipment/presentation/kit-rules-query.ts";
import type { KitAdministration } from "../../../modules/equipment/presentation/kit-rules-query.ts";
import { ensureAdmin } from "../../../modules/identity/presentation/auth.functions.ts";
export const Route = createFileRoute("/_protected/admin/kit-rules")({
  beforeLoad: () => ensureAdmin(),
  loader: ({ context }) => context.queryClient.fetchQuery(kitAdministrationQuery),
  component: KitRules,
});
function KitRules() {
  const { data } = useSuspenseQuery(kitAdministrationQuery),
    client = useQueryClient();
  const [rule, setRule] = useState<KitAdministration["rules"][number] | null | undefined>(
    undefined,
  );
  const [parameters, setParameters] = useState(false);
  const [consumable, setConsumable] = useState<
    KitAdministration["consumables"][number] | null | undefined
  >(undefined);
  const columns: DataColumn<KitAdministration["rules"][number] & { id: string }>[] = [
    { id: "order", label: "Order", value: (row) => row.order },
    {
      id: "when",
      label: "When",
      value: (row) =>
        `${row.settings.map((setting) => proposalSettingLabels[setting]).join(", ")} · ${kitConditionLabels[row.condition]}${row.requiresContinuous ? " · continuous kit required" : ""}`,
    },
    {
      id: "item",
      label: "Item",
      value: (row) =>
        row.itemKind === "asset_type"
          ? (data.types.find((type) => type.key === row.assetTypeKey)?.name ??
            `Unmapped: ${row.unmappedTypeKey}`)
          : row.itemKind === "consumable"
            ? `${data.consumables.find((item) => item.key === row.consumableKey)?.name ?? row.consumableKey} (consumable)`
            : row.itemKind === "flag"
              ? "Flag for the team"
              : "Information only",
    },
    {
      id: "countRole",
      label: "Counting role (fixed)",
      value: (row) => row.countRole,
    },
    { id: "basis", label: "Basis", value: (row) => kitBasisLabels[row.basis] },
    { id: "quantity", label: "Quantity", value: (row) => row.quantity },
    {
      id: "reason",
      label: "Reason shown to the researcher",
      value: (row) => row.reason,
      render: (row) => <p className="max-w-sm min-w-64">{row.reason}</p>,
    },
    {
      id: "active",
      label: "Active",
      value: (row) => (row.active ? "Yes" : "No"),
    },
    {
      id: "actions",
      label: "Edit",
      value: () => "",
      render: (row) => (
        <Button variant="outline" size="sm" onClick={() => setRule(row)}>
          {row.mappingIssue ? "Map type" : "Edit rule"}
        </Button>
      ),
    },
  ];
  return (
    <main>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1>Kit rules</h1>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            What the wizard suggests, and why. Changes apply to new suggestions. Submitted proposals
            keep their stored kit. Every change is audited.
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() =>
              void client.invalidateQueries({
                queryKey: ["kit-administration"],
              })
            }
          >
            Reload settings
          </Button>
          <Button onClick={() => setRule(null)}>Add rule</Button>
        </div>
      </div>
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-3">
            <CardTitle>
              <h2>Parameters</h2>
            </CardTitle>
            <Button variant="outline" onClick={() => setParameters(true)}>
              Edit parameters
            </Button>
          </div>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {data.parameters.map((row) => (
              <div key={row.key}>
                <dt className="text-sm text-muted-foreground">{parameterLabels[row.key]}</dt>
                <dd className="text-lg font-medium">{row.value}</dd>
                <dd className="text-xs text-muted-foreground">
                  Last changed {utcTime(new Date(row.updatedAt))}
                </dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>
      {data.rules.some((row) => row.mappingIssue) && (
        <section
          aria-label="Unmapped kit rules"
          className="space-y-2 rounded-md border p-4 text-sm"
        >
          <h2>Kit rules need a catalogue mapping</h2>
          <ul className="space-y-2">
            {data.rules
              .filter((row) => row.mappingIssue)
              .map((row) => (
                <li key={row.key}>
                  <p>
                    {row.key}: {row.mappingIssue}
                  </p>
                  <Button variant="outline" size="sm" onClick={() => setRule(row)}>
                    Map {row.key}
                  </Button>
                </li>
              ))}
          </ul>
        </section>
      )}
      <section
        aria-label="Kit rules table"
        className="space-y-3 [&_table]:min-w-[64rem] [&_td]:align-top [&_td]:whitespace-normal [&_th_button]:h-auto [&_th_button]:text-left [&_th_button]:whitespace-normal"
      >
        <h2>Rules</h2>
        <p className="text-sm text-muted-foreground">
          Default continuous-kit conditions and counting roles are fixed. Edit opens the settings,
          condition, item, basis, quantity, reason and active choice. Custom rules count no upstream
          instruments.
        </p>
        <DataTable
          label="Kit rules"
          data={data.rules.map((row) => ({ ...row, id: row.key }))}
          columns={columns}
        />
      </section>
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2>Consumables</h2>
          <Button variant="outline" onClick={() => setConsumable(null)}>
            Add consumable
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          Proposal quantities, ticked off at handover. Disable or remap their active rules before
          deactivating an item.
        </p>
        <DataTable
          label="Consumables"
          data={data.consumables.map((row) => ({ ...row, id: row.key }))}
          columns={[
            { id: "name", label: "Name", value: (row) => row.name },
            { id: "key", label: "Catalogue key", value: (row) => row.key },
            {
              id: "active",
              label: "Active",
              value: (row) => (row.active ? "Yes" : "No"),
            },
            {
              id: "actions",
              label: "Edit",
              value: () => "",
              render: (row) => (
                <Button variant="outline" size="sm" onClick={() => setConsumable(row)}>
                  Edit consumable
                </Button>
              ),
            },
          ]}
        />
      </section>
      {rule !== undefined && (
        <KitRuleEditor data={data} rule={rule} close={() => setRule(undefined)} />
      )}
      {parameters && <KitParametersEditor data={data} close={() => setParameters(false)} />}
      {consumable !== undefined && (
        <ConsumableEditor data={data} item={consumable} close={() => setConsumable(undefined)} />
      )}
    </main>
  );
}
