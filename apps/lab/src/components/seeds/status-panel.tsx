import { useForm } from "@tanstack/react-form";
import { useQuery } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
import { z } from "zod";

import { Badge } from "@repo/ui/components/badge";
import { Button } from "@repo/ui/components/button";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Textarea } from "@repo/ui/components/textarea";

import {
  seedDefaultThresholdsSchema,
  seedLotLifecycleSchema,
  seedLotThresholdSchema,
} from "../../modules/seeds/core/models/status.ts";
import type { SeedLotAttention } from "../../modules/seeds/core/models/status.ts";
import { parseSeedAmount } from "../../modules/seeds/core/rules/seed-amount.ts";
import type { SeedQueryScope } from "../../modules/seeds/presentation/seeds-query.ts";
import {
  seedLotStatusQuery,
  seedStatusSettingsQuery,
} from "../../modules/seeds/presentation/seeds-status-query.ts";
import {
  setSeedDefaultThresholds,
  setSeedLotLifecycle,
  setSeedLotThreshold,
} from "../../modules/seeds/presentation/seeds-status.functions.ts";

const attentionLabels: Record<SeedLotAttention, string> = {
  unknown: "Stock unknown",
  normal: "Stock available",
  low: "Low stock",
  used_up: "Used up",
};
export function SeedStatusBadges({
  attention,
  lifecycle,
}: {
  attention: SeedLotAttention;
  lifecycle: string;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      <Badge variant={attention === "low" || attention === "used_up" ? "secondary" : "outline"}>
        {attentionLabels[attention]}
      </Badge>
      <Badge variant="outline">{lifecycle.charAt(0).toUpperCase() + lifecycle.slice(1)}</Badge>
    </div>
  );
}
interface Values {
  primary: string;
  secondary: string;
  reason: string;
}
interface Field {
  name: "primary" | "secondary";
  label: string;
  options?: readonly { value: string; label: string }[];
  inputMode?: "decimal" | "numeric";
}
function ReasonedForm({
  title,
  description,
  initial,
  fields,
  prepare,
  onChanged,
  onRefresh,
}: {
  title: string;
  description: string;
  initial: Pick<Values, "primary" | "secondary">;
  fields: Field[];
  prepare: (requestId: string, value: Values) => () => Promise<unknown>;
  onChanged: () => Promise<void>;
  onRefresh: () => Promise<unknown>;
}) {
  const id = useId();
  const requestId = useRef(crypto.randomUUID());
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState("");
  const form = useForm({
    defaultValues: { ...initial, reason: "" },
    onSubmit: async ({ value }) => {
      if (submitting.current) return;
      submitting.current = true;
      setBusy(true);
      setError("");
      let sent = false;
      try {
        const send = prepare(requestId.current, value);
        sent = true;
        await send();
        await onChanged();
        requestId.current = crypto.randomUUID();
        setUncertain(false);
        form.reset({ ...value, reason: "" });
      } catch (reason) {
        setUncertain(sent);
        setError(
          reason instanceof z.ZodError
            ? (reason.issues[0]?.message ?? "Check the details")
            : reason instanceof Error
              ? reason.message
              : "Could not save the change",
        );
      } finally {
        submitting.current = false;
        setBusy(false);
      }
    },
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (!busy) void form.handleSubmit();
      }}
    >
      <div>
        <h3 className="text-base font-medium">{title}</h3>
        <p className="text-sm text-muted-foreground">{description}</p>
      </div>
      <fieldset disabled={busy || uncertain} className="space-y-4">
        {fields.map((spec) => (
          <form.Field key={spec.name} name={spec.name}>
            {(field) => (
              <div className="space-y-2">
                <Label htmlFor={`${id}-${spec.name}`}>{spec.label}</Label>
                {spec.options ? (
                  <select
                    id={`${id}-${spec.name}`}
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                  >
                    {spec.options.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <Input
                    id={`${id}-${spec.name}`}
                    maxLength={24}
                    inputMode={spec.inputMode}
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                  />
                )}
              </div>
            )}
          </form.Field>
        ))}
        <form.Field name="reason">
          {(field) => (
            <div className="space-y-2">
              <Label htmlFor={`${id}-reason`}>Reason</Label>
              <Textarea
                id={`${id}-reason`}
                required
                maxLength={2000}
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
              />
            </div>
          )}
        </form.Field>
      </fieldset>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {uncertain && (
        <p className="text-sm text-muted-foreground">
          The save was refused or its result could not be confirmed. Retry the same details, or
          refresh current values before editing.
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : uncertain ? "Retry same change" : `Save ${title.toLowerCase()}`}
        </Button>
        {uncertain && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={async () => {
              if (submitting.current) return;
              submitting.current = true;
              setBusy(true);
              try {
                await onRefresh();
                requestId.current = crypto.randomUUID();
                form.reset({ ...initial, reason: "" });
                setUncertain(false);
                setError("");
              } catch {
                setError("Could not refresh. Retry the same change or refresh again.");
              } finally {
                submitting.current = false;
                setBusy(false);
              }
            }}
          >
            Refresh current values
          </Button>
        )}
      </div>
    </form>
  );
}
const lifecycleOptions = [
  { value: "active", label: "Active" },
  { value: "discarded", label: "Discarded" },
  { value: "quarantined", label: "Quarantined" },
];
const unknownLabels = {
  no_packets: "There are no packets to total.",
  mixed_units:
    "Packets use different units. The total and stock status are unknown; threshold changes are unavailable.",
  unknown_balance:
    "At least one packet has an unknown balance, so the total and stock status are unknown.",
};
export function SeedStatusPanel({
  lotId,
  queryScope,
  onChanged,
}: {
  lotId: string;
  queryScope: SeedQueryScope;
  onChanged: () => Promise<void>;
}) {
  const query = useQuery(seedLotStatusQuery(queryScope, lotId));
  if (query.isPending) return <output>Loading stock status…</output>;
  if (query.isError)
    return (
      <p role="alert">
        Could not load stock status.{" "}
        <Button variant="outline" onClick={() => void query.refetch()}>
          Retry stock status
        </Button>
      </p>
    );
  const lot = query.data;
  const refresh = async () => {
    const result = await query.refetch();
    if (result.error) throw result.error;
  };
  return (
    <section
      className="space-y-6 rounded-lg border bg-card p-4 sm:p-6"
      aria-label="Stock and lifecycle"
    >
      <div className="space-y-3">
        <h2>Stock and lifecycle</h2>
        <SeedStatusBadges attention={lot.attention} lifecycle={lot.lifecycle} />
        <p className="text-lg font-medium">
          {lot.balance === null ? "Total unknown" : `${lot.balance} ${lot.unit}`}
        </p>
        {lot.unknownReason && (
          <p className="text-sm text-muted-foreground">{unknownLabels[lot.unknownReason]}</p>
        )}
        <p className="text-sm text-muted-foreground">
          {lot.thresholdSource === "lot"
            ? "Lot override"
            : lot.thresholdSource === "collection"
              ? "Collection default"
              : "No low-stock threshold"}
          {lot.threshold !== null && `: ${lot.threshold} ${lot.unit}`}. Zero stock is always used
          up; low stock includes positive totals at or below the threshold.
        </p>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <ReasonedForm
          key={`lifecycle-${lot.lifecycle}`}
          title="Lifecycle"
          description="Saved separately from stock. Changing lifecycle does not change any packet balance."
          initial={{ primary: lot.lifecycle, secondary: "" }}
          fields={[{ name: "primary", label: "Lifecycle", options: lifecycleOptions }]}
          onChanged={onChanged}
          onRefresh={refresh}
          prepare={(requestId, value) => {
            const data = seedLotLifecycleSchema.parse({
              requestId,
              lotId,
              lifecycle: value.primary,
              reason: value.reason,
            });
            return () => setSeedLotLifecycle({ data });
          }}
        />
        {lot.thresholdEditable && lot.unit ? (
          <ReasonedForm
            key={`threshold-${lot.thresholdOverride}-${lot.unit}`}
            title="Lot threshold"
            description="Leave empty to use the collection default. Grams allow three decimals; seeds must be whole numbers."
            initial={{ primary: lot.thresholdOverride ?? "", secondary: "" }}
            fields={[
              {
                name: "primary",
                label: `Low-stock threshold (${lot.unit}, optional)`,
                inputMode: lot.unit === "grams" ? "decimal" : "numeric",
              },
            ]}
            onChanged={onChanged}
            onRefresh={refresh}
            prepare={(requestId, value) => {
              const data = seedLotThresholdSchema.parse({
                requestId,
                lotId,
                threshold: value.primary || null,
                reason: value.reason,
              });
              if (data.threshold !== null && lot.unit) parseSeedAmount(data.threshold, lot.unit);
              return () => setSeedLotThreshold({ data });
            }}
          />
        ) : (
          <p className="text-sm text-muted-foreground">
            A lot needs packets with one common stock unit before its threshold can be edited.
          </p>
        )}
      </div>
    </section>
  );
}
export function SeedCollectionDefaultsPanel({
  queryScope,
  onChanged,
}: {
  queryScope: SeedQueryScope;
  onChanged: () => Promise<void>;
}) {
  const query = useQuery(seedStatusSettingsQuery(queryScope));
  if (query.isPending) return <output>Loading stock thresholds…</output>;
  if (query.isError)
    return (
      <p role="alert">
        Could not load stock thresholds.{" "}
        <Button variant="outline" onClick={() => void query.refetch()}>
          Retry thresholds
        </Button>
      </p>
    );
  const settings = query.data;
  return (
    <section
      className="space-y-4 rounded-lg border bg-card p-4 sm:p-6"
      aria-label="Collection stock thresholds"
    >
      <h2>Collection stock thresholds</h2>
      {settings.canEditDefaults ? (
        <ReasonedForm
          key={`${settings.grams}-${settings.seeds}`}
          title="Collection thresholds"
          description="Separate defaults for grams and seeds. Leave empty to disable low-stock alerts for that unit; zero stock is still used up. Lot overrides take precedence."
          initial={{
            primary: settings.grams ?? "",
            secondary: settings.seeds ?? "",
          }}
          fields={[
            {
              name: "primary",
              label: "Grams threshold (optional)",
              inputMode: "decimal",
            },
            {
              name: "secondary",
              label: "Seeds threshold (optional, whole numbers)",
              inputMode: "numeric",
            },
          ]}
          onChanged={onChanged}
          onRefresh={async () => {
            const result = await query.refetch();
            if (result.error) throw result.error;
          }}
          prepare={(requestId, value) => {
            const data = seedDefaultThresholdsSchema.parse({
              requestId,
              grams: value.primary || null,
              seeds: value.secondary || null,
              reason: value.reason,
            });
            if (data.grams !== null) parseSeedAmount(data.grams, "grams");
            if (data.seeds !== null) parseSeedAmount(data.seeds, "seeds");
            return () => setSeedDefaultThresholds({ data });
          }}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          Grams: {settings.grams ?? "No threshold"}. Seeds: {settings.seeds ?? "No threshold"}. A
          collection administrator can change these defaults; collection members can set a lot
          override.
        </p>
      )}
    </section>
  );
}
