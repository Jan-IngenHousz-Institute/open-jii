import { useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { z } from "zod";

import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@repo/ui/components/dialog";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Textarea } from "@repo/ui/components/textarea";

import {
  kitBasisLabels,
  kitConditionLabels,
  parameterBounds,
  parameterLabels,
} from "../modules/equipment/core/models/kit-administration.ts";
import type { KitAdministrationInput } from "../modules/equipment/core/models/kit-administration.ts";
import { kitBasis, kitCondition } from "../modules/equipment/core/models/kit-rule.ts";
import type { KitParameters } from "../modules/equipment/core/models/kit-rule.ts";
import { proposalSettingLabels } from "../modules/equipment/core/models/proposal.ts";
import { kitRoleLabels, mappingKitRole } from "../modules/equipment/core/rules/kit-role-policy.ts";
import { fixedContinuousGuard } from "../modules/equipment/core/rules/kit-rule-conditions.ts";
import type { KitAdministration } from "../modules/equipment/presentation/kit-rules-query.ts";
import { updateKitAdministration } from "../modules/equipment/presentation/kit-rules.functions.ts";
import { LabDialogContent } from "./dialog-focus.tsx";

const selectClass =
  "h-9 w-full rounded-md border border-muted-foreground bg-background px-3 text-sm";
function useKitCommand(close: () => void) {
  const client = useQueryClient(),
    save = useServerFn(updateKitAdministration);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function submit(data: KitAdministrationInput) {
    setBusy(true);
    setError("");
    try {
      await save({ data });
      await Promise.all(
        ["kit-administration", "kit-mapping-notices", "proposal-catalogue", "register"].map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
      close();
    } catch (error) {
      setError(
        error instanceof z.ZodError
          ? error.issues.map((issue) => issue.message).join("; ")
          : error instanceof Error
            ? error.message
            : "Could not save kit settings",
      );
    } finally {
      setBusy(false);
    }
  }
  return { submit, busy, error };
}
function Actions({ busy, error, close }: { busy: boolean; error: string; close: () => void }) {
  return (
    <>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={busy} onClick={close}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          Save changes
        </Button>
      </DialogFooter>
    </>
  );
}
export function KitRuleEditor({
  data,
  rule,
  close,
}: {
  data: KitAdministration;
  rule: KitAdministration["rules"][number] | null;
  close: () => void;
}) {
  const [revision] = useState(data.revision),
    [key] = useState(() => rule?.key ?? `custom_${crypto.randomUUID().replaceAll("-", "")}`);
  const [order, setOrder] = useState(
    String(rule?.order ?? Math.min(1000, Math.max(0, ...data.rules.map((row) => row.order)) + 1)),
  );
  const [settings, setSettings] = useState<KitAdministration["rules"][number]["settings"]>(
    rule?.settings ?? ["field"],
  );
  const [condition, setCondition] = useState(rule?.condition ?? "always"),
    [requiresContinuous, setRequiresContinuous] = useState(rule?.requiresContinuous ?? true);
  const [itemKind, setItemKind] = useState(rule?.itemKind ?? "asset_type"),
    [itemKey, setItemKey] = useState(rule?.assetTypeKey ?? rule?.consumableKey ?? "");
  const [basis, setBasis] = useState(rule?.basis ?? "per_site"),
    [quantity, setQuantity] = useState(String(rule?.quantity ?? 1));
  const [reason, setReason] = useState(rule?.reason ?? ""),
    [active, setActive] = useState(rule?.active ?? true),
    [changeReason, setChangeReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const { submit, busy, error } = useKitCommand(close);
  const countRole = rule?.countRole ?? "none",
    fixed = fixedContinuousGuard(key);
  const target = data.types.find((type) => type.key === itemKey);
  const mappingChanged =
    itemKind === "asset_type" &&
    !!target &&
    (rule?.itemKind !== "asset_type" ||
      rule.assetTypeKey !== target.key ||
      rule.unmappedTypeKey !== null);
  const effect = mappingKitRole({ key, countRole });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <LabDialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {rule ? `Edit ${rule.key.replace("rule_", "rule ")}` : "Add rule"}
          </DialogTitle>
          <DialogDescription>
            Changes apply when a kit is recomputed. Submitted suggestions keep their stored
            quantities and reasons.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit({
              action: "rule",
              revision,
              create: !rule,
              key,
              order: Number(order),
              settings,
              condition,
              requiresContinuous: fixed ?? requiresContinuous,
              itemKind,
              itemKey:
                itemKind === "asset_type" || itemKind === "consumable" ? itemKey || null : null,
              basis,
              quantity: Number(quantity),
              reason,
              active,
              changeReason,
              mappingConfirmed: confirmed,
            });
          }}
        >
          <fieldset disabled={busy} className="space-y-4">
            <p className="text-sm">
              Counting role (fixed): <strong>{countRole}</strong>
            </p>
            <Label htmlFor="kit-rule-order">Order</Label>
            <Input
              disabled={busy}
              id="kit-rule-order"
              type="number"
              required
              min="1"
              max="1000"
              value={order}
              onChange={(event) => setOrder(event.target.value)}
            />
            <fieldset className="space-y-2">
              <legend className="mb-2 text-sm font-medium">Settings</legend>
              <div className="flex flex-wrap gap-4">
                {Object.entries(proposalSettingLabels).map(([setting, label]) => (
                  <label
                    key={setting}
                    htmlFor={`kit-setting-${setting}`}
                    className="flex items-center gap-2 text-sm"
                  >
                    <Checkbox
                      disabled={busy}
                      id={`kit-setting-${setting}`}
                      checked={settings.includes(setting as (typeof settings)[number])}
                      onCheckedChange={(checked) =>
                        setSettings((previous) =>
                          checked
                            ? [...previous, setting as (typeof settings)[number]]
                            : previous.filter((value) => value !== setting),
                        )
                      }
                    />
                    {label}
                  </label>
                ))}
              </div>
            </fieldset>
            <Label htmlFor="kit-rule-condition">Condition</Label>
            <select
              disabled={busy}
              id="kit-rule-condition"
              className={selectClass}
              value={condition}
              onChange={(event) => setCondition(kitCondition.parse(event.target.value))}
            >
              {kitCondition.options.map((value) => (
                <option key={value} value={value}>
                  {kitConditionLabels[value]}
                </option>
              ))}
            </select>
            {fixed !== undefined ? (
              <p className="rounded-md border p-3 text-sm">
                Fixed condition:{" "}
                {fixed
                  ? "Requires continuous measurement and at least one continuously measured plot at the site."
                  : "No additional continuous-kit requirement."}
              </p>
            ) : (
              <label className="flex items-center gap-2 text-sm" htmlFor="kit-custom-continuous">
                <Checkbox
                  disabled={busy}
                  id="kit-custom-continuous"
                  checked={requiresContinuous}
                  onCheckedChange={(checked) => setRequiresContinuous(checked === true)}
                />
                Require continuous measurement and plots at the site
              </label>
            )}
            <Label htmlFor="kit-rule-kind">Item kind</Label>
            <select
              id="kit-rule-kind"
              className={selectClass}
              disabled={busy || countRole !== "none"}
              value={itemKind}
              onChange={(event) => {
                setItemKind(
                  z.enum(["asset_type", "consumable", "notice", "flag"]).parse(event.target.value),
                );
                setItemKey("");
                setConfirmed(false);
              }}
            >
              <option value="asset_type">Tracked type</option>
              <option value="consumable">Consumable</option>
              <option value="notice">Information only</option>
              <option value="flag">Flag for the team</option>
            </select>
            {(itemKind === "asset_type" || itemKind === "consumable") && (
              <>
                <Label htmlFor="kit-rule-item">
                  {itemKind === "asset_type" ? "Mapped type" : "Consumable"}
                </Label>
                <select
                  disabled={busy}
                  id="kit-rule-item"
                  required
                  className={selectClass}
                  value={itemKey}
                  onChange={(event) => {
                    setItemKey(event.target.value);
                    setConfirmed(false);
                  }}
                >
                  <option value="">Choose an item</option>
                  {(itemKind === "asset_type"
                    ? data.types
                    : data.consumables.filter((row) => row.active || row.key === itemKey)
                  ).map((row) => (
                    <option key={row.key} value={row.key}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </>
            )}
            {rule?.mappingIssue && (
              <p className="rounded-md border p-3 text-sm">{rule.mappingIssue}</p>
            )}
            {mappingChanged && target && (
              <div className="space-y-3 rounded-md border p-3 text-sm">
                <p>
                  {target.name} currently has kit role {kitRoleLabels[target.kitRole]}.{" "}
                  {effect
                    ? `Saving this mapping sets its kit role to ${kitRoleLabels[effect]}.`
                    : `This mapping leaves its kit role unchanged. Use Types to change the role separately.`}
                </p>
                <p>
                  Existing custody is kept. Attached children and active gateway custody can prevent
                  a role change.
                </p>
                <label className="flex items-center gap-2" htmlFor="kit-mapping-confirmed">
                  <Checkbox
                    disabled={busy}
                    id="kit-mapping-confirmed"
                    checked={confirmed}
                    onCheckedChange={(checked) => setConfirmed(checked === true)}
                  />
                  Confirm this type mapping and kit-role effect
                </label>
              </div>
            )}
            <Label htmlFor="kit-rule-basis">Quantity basis</Label>
            <select
              disabled={busy}
              id="kit-rule-basis"
              className={selectClass}
              value={basis}
              onChange={(event) => setBasis(kitBasis.parse(event.target.value))}
            >
              {kitBasis.options.map((value) => (
                <option key={value} value={value}>
                  {kitBasisLabels[value]}
                </option>
              ))}
            </select>
            <Label htmlFor="kit-rule-quantity">Quantity</Label>
            <Input
              disabled={busy}
              id="kit-rule-quantity"
              required
              type="number"
              min="1"
              max="1000"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
            />
            <Label htmlFor="kit-rule-reason">Reason shown to the researcher</Label>
            <Textarea
              disabled={busy}
              id="kit-rule-reason"
              required
              maxLength={2000}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Reasons can include {"{ambitsPerAmbyte}"}, {"{batteryDays}"}, {"{spareAfterDays}"},{" "}
              {"{mainsDistanceMetres}"} or {"{routerBatteryQuantity}"}.
            </p>
            <label className="flex items-center gap-2 text-sm" htmlFor="kit-rule-active">
              <Checkbox
                disabled={busy}
                id="kit-rule-active"
                checked={active}
                onCheckedChange={(checked) => setActive(checked === true)}
              />
              Active
            </label>
            <Label htmlFor="kit-rule-change-reason">Change note, optional</Label>
            <Textarea
              disabled={busy}
              id="kit-rule-change-reason"
              maxLength={2000}
              value={changeReason}
              onChange={(event) => setChangeReason(event.target.value)}
            />
          </fieldset>
          <Actions busy={busy} error={error} close={close} />
        </form>
      </LabDialogContent>
    </Dialog>
  );
}
export function KitParametersEditor({
  data,
  close,
}: {
  data: KitAdministration;
  close: () => void;
}) {
  const [revision] = useState(data.revision);
  const [values, setValues] = useState(() =>
    Object.fromEntries(data.parameters.map((row) => [row.key, String(row.value)])),
  );
  const [changeReason, setChangeReason] = useState("");
  const { submit, busy, error } = useKitCommand(close);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <LabDialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Edit kit parameters</DialogTitle>
          <DialogDescription>
            These numbers apply to new suggestions and recomputed drafts.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit({
              action: "parameters",
              revision,
              values: Object.fromEntries(
                Object.entries(values).map(([key, value]) => [key, Number(value)]),
              ) as KitParameters,
              changeReason,
            });
          }}
        >
          <fieldset disabled={busy} className="space-y-3">
            {Object.entries(parameterLabels).map(([key, label]) => (
              <div key={key} className="space-y-1.5">
                <Label htmlFor={`kit-parameter-${key}`}>{label}</Label>
                <Input
                  disabled={busy}
                  id={`kit-parameter-${key}`}
                  required
                  type="number"
                  min={parameterBounds[key as keyof typeof parameterBounds][0]}
                  max={parameterBounds[key as keyof typeof parameterBounds][1]}
                  value={values[key] ?? ""}
                  onChange={(event) =>
                    setValues((previous) => ({
                      ...previous,
                      [key]: event.target.value,
                    }))
                  }
                />
              </div>
            ))}
            <Label htmlFor="kit-parameters-change-reason">Change note, optional</Label>
            <Textarea
              disabled={busy}
              id="kit-parameters-change-reason"
              maxLength={2000}
              value={changeReason}
              onChange={(event) => setChangeReason(event.target.value)}
            />
          </fieldset>
          <Actions busy={busy} error={error} close={close} />
        </form>
      </LabDialogContent>
    </Dialog>
  );
}
export function ConsumableEditor({
  data,
  item,
  close,
}: {
  data: KitAdministration;
  item: KitAdministration["consumables"][number] | null;
  close: () => void;
}) {
  const [revision] = useState(data.revision),
    [key, setKey] = useState(item?.key ?? ""),
    [name, setName] = useState(item?.name ?? ""),
    [active, setActive] = useState(item?.active ?? true),
    [changeReason, setChangeReason] = useState("");
  const { submit, busy, error } = useKitCommand(close);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <LabDialogContent>
        <DialogHeader>
          <DialogTitle>{item ? "Edit consumable" : "Add consumable"}</DialogTitle>
          <DialogDescription>
            Consumables are proposal quantities, never tagged register units. The team records their
            handover.
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit({
              action: "consumable",
              revision,
              create: !item,
              key,
              name,
              active,
              changeReason,
            });
          }}
        >
          <fieldset disabled={busy} className="space-y-3">
            <Label htmlFor="consumable-key">Catalogue key</Label>
            <Input
              disabled={busy}
              id="consumable-key"
              required
              readOnly={!!item}
              pattern="[a-z][a-z0-9_-]{0,63}"
              maxLength={64}
              value={key}
              onChange={(event) => setKey(event.target.value)}
            />
            <Label htmlFor="consumable-name">Name</Label>
            <Input
              disabled={busy}
              id="consumable-name"
              required
              maxLength={200}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
            <label className="flex items-center gap-2 text-sm" htmlFor="consumable-active">
              <Checkbox
                disabled={busy}
                id="consumable-active"
                checked={active}
                onCheckedChange={(checked) => setActive(checked === true)}
              />
              Active
            </label>
            <Label htmlFor="consumable-change-reason">Change note, optional</Label>
            <Textarea
              disabled={busy}
              id="consumable-change-reason"
              maxLength={2000}
              value={changeReason}
              onChange={(event) => setChangeReason(event.target.value)}
            />
          </fieldset>
          <Actions busy={busy} error={error} close={close} />
        </form>
      </LabDialogContent>
    </Dialog>
  );
}
