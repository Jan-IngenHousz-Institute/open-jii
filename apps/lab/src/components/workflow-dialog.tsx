import { useForm } from "@tanstack/react-form";
import { HotkeysProvider } from "@tanstack/react-hotkeys";
import { useAsyncQueuer } from "@tanstack/react-pacer";
import { useQueryClient } from "@tanstack/react-query";
import { useId, useRef, useState } from "react";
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

import { runTrackedWorkflow as runWorkflow } from "../modules/analytics/presentation/tracked-commands.ts";
import { workflowSchema } from "../modules/equipment/core/models/workflow.ts";
import type { Workflow } from "../modules/equipment/core/models/workflow.ts";
import { locationLabel } from "../modules/equipment/core/rules/locations.ts";
import { validateTypeFields } from "../modules/equipment/core/rules/type-fields.ts";
import type { FieldValues, TypeFields } from "../modules/equipment/core/rules/type-fields.ts";
import { canonicalSerial } from "../modules/equipment/core/rules/unit-identity.ts";
import type { Register } from "../modules/equipment/presentation/register-query.ts";
import { LabDialogContent } from "./dialog-focus.tsx";
import { PanelPolarityFields } from "./panel-polarity-fields.tsx";
import type { PanelChecks } from "./panel-polarity-fields.tsx";
import { Choice } from "./ui/choice.tsx";
import { FieldError, fieldAccessibility, submitAccessibleForm } from "./ui/field-error.tsx";

type Action = Workflow["action"];
interface Field {
  key: string;
  label: string;
  required?: boolean;
  kind?: "text" | "textarea" | "datetime-local" | "date" | "select" | "checkbox";
  options?: string[];
  choices?: "types" | "people" | "projects" | "locations" | "ambytes" | "typeIds";
}
const field = (key: string, label: string, required = false): Field => ({
  key,
  label,
  required,
});
const notes: Field = { key: "notes", label: "Notes", kind: "textarea" };
const place: Field = {
  key: "locationId",
  label: "Location",
  required: true,
  kind: "select",
  choices: "locations",
};
const fields: Record<Action, Field[]> = {
  setTypeKitRole: [
    {
      key: "typeId",
      label: "Type",
      kind: "select",
      required: true,
      choices: "typeIds",
    },
    {
      key: "kitRole",
      label: "Kit role",
      kind: "select",
      options: ["gateway", "child", "none"],
    },
    field("reason", "Reason", true),
  ],
  updateFields: [],
  register: [
    {
      key: "typeKey",
      label: "Type",
      required: true,
      kind: "select",
      choices: "types",
    },
    field("serialNumber", "Serial number", true),
    {
      ...place,
      key: "homeLocationId",
      label: "Home location",
      required: false,
    },
    field("hwRevision", "Hardware revision"),
    field("fwVersion", "Firmware"),
    field("supplier", "Supplier"),
    { key: "purchaseDate", label: "Purchase date", kind: "date" },
    notes,
  ],
  registerKit: [
    field("serialNumber", "Ambyte MAC", true),
    {
      key: "ambitSerials",
      label: "Ambit MACs (one per line)",
      kind: "textarea",
      required: true,
    },
    {
      ...place,
      key: "homeLocationId",
      label: "Home location",
      required: false,
    },
    notes,
  ],
  allocate: [
    {
      key: "personId",
      label: "Holder",
      required: true,
      kind: "select",
      choices: "people",
    },
    { key: "projectId", label: "Project", kind: "select", choices: "projects" },
    place,
    {
      key: "expectedEndAt",
      label: "Expected return (empty = indefinite)",
      kind: "datetime-local",
    },
    field("purpose", "Purpose"),
    {
      key: "includeChildren",
      label: "Include attached units",
      kind: "checkbox",
    },
    notes,
  ],
  return: [
    { ...place, label: "Return location (empty = home)", required: false },
    {
      key: "condition",
      label: "Condition",
      kind: "select",
      options: ["good", "maintenance", "damaged"],
    },
    {
      key: "includeChildren",
      label: "Return attached units",
      kind: "checkbox",
    },
    field("errorMessage", "Report condition issue (optional)"),
    notes,
  ],
  move: [place, notes],
  reportError: [
    field("code", "Issue code", true),
    {
      key: "message",
      label: "What is wrong?",
      required: true,
      kind: "textarea",
    },
    {
      key: "severity",
      label: "Severity",
      kind: "select",
      options: ["info", "warning", "fault"],
    },
  ],
  resolveError: [
    {
      key: "resolution",
      label: "Resolution",
      required: true,
      kind: "textarea",
    },
  ],
  attach: [
    {
      key: "parentTag",
      label: "Ambyte",
      required: true,
      kind: "select",
      choices: "ambytes",
    },
  ],
  detach: [],
  maintenance: [
    {
      key: "mode",
      label: "Maintenance",
      kind: "select",
      options: ["in", "out"],
    },
    field("reason", "Reason", true),
  ],
  retire: [field("reason", "Retirement reason", true)],
  lost: [field("reason", "Reason", true)],
  found: [field("reason", "Where was it found?", true)],
  note: [{ ...notes, required: true }],
  createLocation: [
    field("name", "Name", true),
    field("address", "Address", true),
    {
      key: "kind",
      label: "Kind",
      kind: "select",
      options: ["institute", "storage", "field_site", "external_org"],
    },
  ],
  createPerson: [field("name", "Name", true), field("email", "Email")],
  createProject: [
    field("name", "Name", true),
    {
      key: "piPersonId",
      label: "Principal investigator",
      kind: "select",
      choices: "people",
    },
    { key: "startsOn", label: "Start", kind: "date" },
    { key: "endsOn", label: "End", kind: "date" },
    notes,
  ],
  createType: [
    field("key", "Type key (lowercase)", true),
    field("name", "Name", true),
    field("labelPrefix", "Label prefix (uppercase)", true),
    field("activityWindowHours", "Activity window (hours, empty = manual)"),
    { key: "fieldSchema", label: "Type field schema (JSON)", kind: "textarea" },
  ],
};
export const actionLabels: Record<Action, string> = {
  updateFields: "Edit type fields",
  register: "Register asset",
  registerKit: "Register kit",
  allocate: "Allocate",
  return: "Return",
  move: "Move",
  reportError: "Report error",
  resolveError: "Resolve error",
  attach: "Attach to kit",
  detach: "Detach from kit",
  maintenance: "Maintenance",
  retire: "Retire",
  lost: "Mark lost",
  found: "Found",
  note: "Add note",
  createLocation: "Add location",
  createPerson: "Add person",
  createProject: "Add project",
  createType: "Add asset type",
  setTypeKitRole: "Change kit role",
};
function submission(
  action: Action,
  values: Record<string, string>,
  tags: string[],
  errorId?: string,
  requestId?: string,
  definitions: TypeFields = {},
  reservationId?: string,
) {
  const fieldValues: FieldValues = {};
  for (const [name, spec] of Object.entries(definitions)) {
    const raw = values[`type_${name}`] ?? "";
    if (raw !== "")
      fieldValues[name] =
        spec.type === "number" ? Number(raw) : spec.type === "boolean" ? raw === "true" : raw;
  }
  validateTypeFields(definitions, fieldValues);
  const panelChecks: unknown = JSON.parse(values.panelChecks || "[]");
  const fieldSchema: unknown = JSON.parse(values.fieldSchema || "{}");
  const draft = {
    ...values,
    action,
    tags,
    tag: tags[0],
    errorId,
    requestId,
    reservationId,
    panelChecks,
    fieldValues,
    includeChildren: values.includeChildren === "yes",
    excludeTags: values.excludeTags?.split(",").filter(Boolean) ?? [],
    personId: values.personId || undefined,
    locationId: values.locationId || null,
    projectId: values.projectId || null,
    homeLocationId: values.homeLocationId || null,
    piPersonId: values.piPersonId || null,
    expectedEndAt: values.expectedEndAt ? new Date(values.expectedEndAt).toISOString() : null,
    purchaseDate: values.purchaseDate || null,
    startsOn: values.startsOn || null,
    endsOn: values.endsOn || null,
    email: values.email || null,
    activityWindowHours: values.activityWindowHours ? Number(values.activityWindowHours) : null,
    fieldSchema,
  };
  if (action === "register") return workflowSchema.parse({ action, assets: [draft] });
  if (action === "registerKit")
    return workflowSchema.parse({
      action,
      ambyte: draft,
      ambitSerials: values.ambitSerials
        .split(/[\n;,]+/)
        .map((value) => value.trim())
        .filter(Boolean),
    });
  return workflowSchema.parse(draft);
}
export function WorkflowDialog({
  action,
  tags = [],
  register,
  close,
  errorId,
  requestId,
  reservationId,
  prefill,
}: {
  action: Action;
  tags?: string[];
  register: Register;
  close: () => void;
  errorId?: string;
  requestId?: string;
  reservationId?: string;
  prefill?: Record<string, string>;
}) {
  const queryClient = useQueryClient();
  const scope = useId();
  const [error, setError] = useState("");
  const [panelChecks, setPanelChecks] = useState<PanelChecks>({});
  const [savedWarnings, setSavedWarnings] = useState<string[]>([]);
  const [savedCount, setSavedCount] = useState<number | null>(null);
  const warningsRef = useRef<string[]>([]);
  function saved(result: Awaited<ReturnType<typeof runWorkflow>>) {
    setSavedCount(result.tags.length);
    warningsRef.current = result.warnings ?? [];
    setSavedWarnings(warningsRef.current);
  }
  const [busy, setBusy] = useState(false);
  const failed = useRef(false);
  const [completedUnits, setCompletedUnits] = useState(0);
  const [totalUnits, setTotalUnits] = useState(0);
  const selected = register.assets.filter((unit) => tags.includes(unit.assetTag));
  const kitChildren = register.assets.filter((unit) =>
    selected.some((root) => unit.parentAssetId === root.id),
  );
  function checkoutPanels(values: Record<string, string>) {
    const excluded = values.excludeTags?.split(",") ?? [];
    const panelType = register.types.find((type) => type.key === "solar_panel");
    return [
      ...new Map(
        [...selected, ...(values.includeChildren === "yes" ? kitChildren : [])].map((unit) => [
          unit.id,
          unit,
        ]),
      ).values(),
    ].filter((unit) => unit.typeId === panelType?.id && !excluded.includes(unit.assetTag));
  }
  const queue = useAsyncQueuer(
    async (command: Workflow) => runWorkflow({ data: command }),
    {
      concurrency: 1,
      started: false,
      throwOnError: false,
      onSuccess: (value: unknown) => {
        const result = z
          .object({ tags: z.array(z.string()), warnings: z.array(z.string()).optional() })
          .parse(value);
        saved(result);
        setCompletedUnits(result.tags.length);
      },
      onError: (reason) => {
        failed.current = true;
        setError(reason instanceof Error ? reason.message : "A bulk item failed");
      },
    },
    (state) => ({
      done: state.settleCount,
      success: state.successCount,
      errors: state.errorCount,
    }),
  );
  const initial: Record<string, string> = {
    typeKey: register.types[0]?.key ?? "",
    source: "standard",
    severity: "warning",
    condition: "good",
    mode: selected[0]?.status === "maintenance" ? "out" : "in",
    kind: "institute",
    includeChildren: "yes",
    fieldSchema: "{}",
    homeLocationId: selected[0]?.homeLocationId ?? "",
    excludeTags: "",
  };
  for (const field of fields[action]) initial[field.key] ??= "";
  for (const type of register.types)
    for (const name of Object.keys(type.fieldSchema)) initial[`type_${name}`] = "";
  if (action === "updateFields")
    for (const [name, value] of Object.entries(selected[0]?.fieldValues ?? {}))
      initial[`type_${name}`] = String(value);
  const reservation = register.allocations.find((row) => row.id === reservationId);
  if (reservation)
    Object.assign(initial, {
      personId: reservation.personId,
      projectId: reservation.projectId ?? "",
      locationId: reservation.locationId,
      expectedEndAt: reservation.expectedEndAt?.toISOString().slice(0, 16) ?? "",
    });
  Object.assign(initial, prefill);
  const form = useForm({
    defaultValues: initial,
    onSubmit: async ({ value }) => {
      if (savedWarnings.length) return;
      warningsRef.current = [];
      setError("");
      setBusy(true);
      failed.current = false;
      try {
        const type =
          action === "updateFields"
            ? register.types.find((type) => type.id === selected[0]?.typeId)
            : action === "register"
              ? register.types.find((type) => type.key === value.typeKey)
              : undefined;
        const command = submission(
          action,
          {
            ...value,
            panelChecks: JSON.stringify(
              checkoutPanels(value).flatMap((panel) =>
                panelChecks[panel.assetTag]
                  ? [
                      {
                        tag: panel.assetTag,
                        polarity: panelChecks[panel.assetTag],
                      },
                    ]
                  : [],
              ),
            ),
          },
          tags,
          errorId,
          requestId,
          type?.fieldSchema,
          reservationId,
        );
        if (
          (command.action === "allocate" ||
            command.action === "return" ||
            command.action === "move") &&
          tags.length > 1
        ) {
          const batchUnits =
            command.action === "move" || !command.includeChildren
              ? selected
              : [
                  ...new Map([...selected, ...kitChildren].map((unit) => [unit.id, unit])).values(),
                ].filter((unit) => !command.excludeTags.includes(unit.assetTag));
          setTotalUnits(batchUnits.length);
          setCompletedUnits(0);
          queue.addItem(command);
          await queue.flush();
        } else saved(await runWorkflow({ data: command }));
        await queryClient.invalidateQueries({ queryKey: ["register"] });
        await queryClient.invalidateQueries({ queryKey: ["timeline"] });
        await queryClient.invalidateQueries({ queryKey: ["requests"] });
        await queryClient.invalidateQueries({ queryKey: ["proposals"] });
        await queryClient.invalidateQueries({ queryKey: ["capacity"] });
        if (!failed.current && !warningsRef.current.length) close();
      } catch (reason) {
        setError(
          reason instanceof z.ZodError
            ? reason.issues.map((issue) => issue.message).join("; ")
            : reason instanceof Error
              ? reason.message
              : "Could not save",
        );
      } finally {
        setBusy(false);
      }
    },
  });
  function options(spec: Field) {
    let items: { value: string; label: string }[] =
      spec.options?.map((value) => ({
        value,
        label:
          spec.key === "kitRole"
            ? ({ gateway: "Gateway", child: "Kit child", none: "None" }[value] ?? value)
            : value.replaceAll("_", " "),
      })) ?? [];
    if (spec.choices === "types")
      items = register.types.map((type) => ({
        value: type.key,
        label: type.name,
      }));
    if (spec.choices === "people")
      items = register.people.map((person) => ({
        value: person.id,
        label: person.name,
      }));
    if (spec.choices === "projects")
      items = register.projects.map((project) => ({
        value: project.id,
        label: project.name,
      }));
    if (spec.choices === "locations")
      items = register.locations.map((place) => ({
        value: place.id,
        label: locationLabel(place),
      }));
    if (spec.choices === "typeIds")
      items = register.types.map((type) => ({
        value: type.id,
        label: type.name,
      }));
    if (spec.choices === "ambytes")
      items = register.assets
        .filter((unit) => unit.kitRole === "gateway" && unit.status !== "retired")
        .map((unit) => ({ value: unit.assetTag, label: unit.assetTag }));
    return [{ value: "", label: spec.required ? "Choose…" : "None" }, ...items];
  }
  const visibleFields = fields[action].filter(
    (spec) =>
      !reservationId ||
      !["personId", "projectId", "locationId", "expectedEndAt", "purpose", "notes"].includes(
        spec.key,
      ),
  );
  return (
    <HotkeysProvider scope={scope} exclusive>
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open && !busy) close();
        }}
      >
        <LabDialogContent showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>{actionLabels[action]}</DialogTitle>
            <DialogDescription>
              {action === "setTypeKitRole"
                ? "Gateway units carry kit children. Your reason is recorded in history."
                : tags.length
                  ? tags.join(", ")
                  : "Create a record in the institute register."}
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submitAccessibleForm(event.currentTarget, () => form.handleSubmit());
            }}
          >
            {reservation && (
              <p className="text-sm text-muted-foreground">
                Reserved for{" "}
                {register.people.find((person) => person.id === reservation.personId)?.name} at{" "}
                {register.locations.find((place) => place.id === reservation.locationId)?.name}.{" "}
                {reservation.expectedEndAt
                  ? `Expected return: ${reservation.expectedEndAt.toISOString().slice(0, 16).replace("T", " ")} UTC.`
                  : "Indefinite custody."}{" "}
                Saved reservation details are retained.
              </p>
            )}
            {visibleFields.map((spec) => (
              <form.Field
                key={spec.key}
                name={spec.key}
                validators={{
                  onChange: ({ value }) =>
                    spec.required && !value.trim()
                      ? `${spec.label} is required`
                      : spec.key === "serialNumber" && value
                        ? (() => {
                            try {
                              canonicalSerial(
                                action === "registerKit" ? "ambyte" : form.getFieldValue("typeKey"),
                                value,
                              );
                            } catch (reason) {
                              return reason instanceof Error ? reason.message : "Invalid identity";
                            }
                          })()
                        : undefined,
                  onSubmit: ({ value }) =>
                    spec.required && !value.trim() ? `${spec.label} is required` : undefined,
                }}
              >
                {(field) => (
                  <div className="space-y-2">
                    <Label htmlFor={`workflow-${spec.key}`}>
                      {spec.label}
                      {spec.required ? " *" : ""}
                    </Label>
                    {spec.kind === "select" ? (
                      <Choice
                        id={`workflow-${spec.key}`}
                        {...fieldAccessibility(
                          `workflow-${spec.key}`,
                          field.state.meta.errors,
                          spec.required,
                        )}
                        label={spec.label}
                        value={field.state.value}
                        onChange={(value) => {
                          if (spec.key === "typeKey")
                            for (const type of register.types)
                              for (const name of Object.keys(type.fieldSchema))
                                form.setFieldValue(`type_${name}`, "");
                          field.handleChange(value);
                        }}
                        options={options(spec)}
                      />
                    ) : spec.kind === "checkbox" ? (
                      <Checkbox
                        id={`workflow-${spec.key}`}
                        {...fieldAccessibility(
                          `workflow-${spec.key}`,
                          field.state.meta.errors,
                          spec.required,
                        )}
                        checked={field.state.value === "yes"}
                        onCheckedChange={(value) => field.handleChange(value ? "yes" : "no")}
                      />
                    ) : spec.kind === "textarea" ? (
                      <Textarea
                        id={`workflow-${spec.key}`}
                        {...fieldAccessibility(
                          `workflow-${spec.key}`,
                          field.state.meta.errors,
                          spec.required,
                        )}
                        value={field.state.value}
                        onChange={(event) => field.handleChange(event.target.value)}
                        onBlur={field.handleBlur}
                      />
                    ) : (
                      <Input
                        id={`workflow-${spec.key}`}
                        {...fieldAccessibility(
                          `workflow-${spec.key}`,
                          field.state.meta.errors,
                          spec.required,
                        )}
                        type={spec.kind ?? "text"}
                        disabled={!!requestId && spec.key === "expectedEndAt"}
                        value={field.state.value}
                        onChange={(event) => field.handleChange(event.target.value)}
                        onBlur={field.handleBlur}
                      />
                    )}
                    {spec.key === "fieldSchema" && (
                      <p className="text-xs text-muted-foreground">
                        Up to 20 named text, number, boolean or date fields. Example:{" "}
                        {`{"gain":{"type":"number","label":"Gain","required":true,"min":0,"max":10}}`}
                        . Numbers allow min/max; text allows maxLength up to 2000.
                      </p>
                    )}
                    <FieldError id={`workflow-${spec.key}`} errors={field.state.meta.errors} />
                  </div>
                )}
              </form.Field>
            ))}
            {(action === "register" || action === "updateFields") && (
              <form.Subscribe selector={(state) => state.values.typeKey}>
                {(typeKey) => {
                  const type =
                    action === "updateFields"
                      ? register.types.find((type) => type.id === selected[0]?.typeId)
                      : register.types.find((type) => type.key === typeKey);
                  return Object.entries(type?.fieldSchema ?? {}).map(([name, spec]) => (
                    <form.Field
                      key={`${type?.id}-${name}`}
                      name={`type_${name}`}
                      validators={{
                        onChange: ({ value }) => {
                          try {
                            const parsed =
                              value === ""
                                ? {}
                                : {
                                    [name]:
                                      spec.type === "number"
                                        ? Number(value)
                                        : spec.type === "boolean"
                                          ? value === "true"
                                          : value,
                                  };
                            validateTypeFields({ [name]: spec }, parsed);
                          } catch (reason) {
                            return reason instanceof z.ZodError
                              ? reason.issues.map((issue) => issue.message).join("; ")
                              : reason instanceof Error
                                ? reason.message
                                : "Invalid value";
                          }
                        },
                      }}
                    >
                      {(field) => (
                        <div className="space-y-2">
                          <Label htmlFor={`type-${name}`}>
                            {spec.label ?? name}
                            {spec.required ? " *" : ""}
                          </Label>
                          {spec.type === "boolean" ? (
                            <Choice
                              id={`type-${name}`}
                              {...fieldAccessibility(
                                `type-${name}`,
                                field.state.meta.errors,
                                spec.required,
                              )}
                              label={spec.label ?? name}
                              value={field.state.value ?? ""}
                              onChange={field.handleChange}
                              options={[
                                { value: "", label: "Choose…" },
                                { value: "true", label: "Yes" },
                                { value: "false", label: "No" },
                              ]}
                            />
                          ) : (
                            <Input
                              id={`type-${name}`}
                              {...fieldAccessibility(
                                `type-${name}`,
                                field.state.meta.errors,
                                spec.required,
                              )}
                              type={
                                spec.type === "number"
                                  ? "number"
                                  : spec.type === "date"
                                    ? "date"
                                    : "text"
                              }
                              step={spec.type === "number" ? "any" : undefined}
                              min={spec.min}
                              max={spec.max}
                              maxLength={spec.maxLength}
                              value={field.state.value ?? ""}
                              onChange={(event) => field.handleChange(event.target.value)}
                              onBlur={field.handleBlur}
                            />
                          )}
                          <FieldError id={`type-${name}`} errors={field.state.meta.errors} />
                        </div>
                      )}
                    </form.Field>
                  ));
                }}
              </form.Subscribe>
            )}
            {action === "attach" &&
              selected.some((unit) => unit.typeKey === "solar_panel" && !unit.allocation) && (
                <form.Subscribe selector={(state) => state.values.parentTag}>
                  {(parentTag) =>
                    register.assets.find((unit) => unit.assetTag === parentTag)?.allocation ? (
                      <p aria-live="polite" className="text-sm text-destructive">
                        Warning: this panel will inherit the kit's custody without a recorded
                        connector polarity check. Measure its polarity before handing it out.
                      </p>
                    ) : null
                  }
                </form.Subscribe>
              )}
            {action === "allocate" && (
              <form.Subscribe selector={(state) => state.values}>
                {(values) => (
                  <PanelPolarityFields
                    panels={checkoutPanels(values)}
                    checks={panelChecks}
                    change={(tag, value) => {
                      if (value === "" || value === "correct" || value === "reversed")
                        setPanelChecks((prior) => ({ ...prior, [tag]: value }));
                    }}
                  />
                )}
              </form.Subscribe>
            )}
            {(action === "allocate" || action === "return") && kitChildren.length > 0 && (
              <form.Field name="excludeTags">
                {(field) => (
                  <fieldset className="space-y-2 rounded-md border p-3">
                    <legend className="px-1 text-sm">Exclude individual attached units</legend>
                    {kitChildren.map((unit) => (
                      <label
                        htmlFor={`exclude-${unit.id}`}
                        key={unit.id}
                        className="flex items-center gap-2 text-sm"
                      >
                        <Checkbox
                          id={`exclude-${unit.id}`}
                          checked={field.state.value.split(",").includes(unit.assetTag)}
                          onCheckedChange={(checked) => {
                            const excluded = new Set(field.state.value.split(",").filter(Boolean));
                            if (checked) excluded.add(unit.assetTag);
                            else excluded.delete(unit.assetTag);
                            field.handleChange([...excluded].join(","));
                          }}
                        />
                        {unit.assetTag}
                      </label>
                    ))}
                  </fieldset>
                )}
              </form.Field>
            )}
            {totalUnits > 0 && (
              <output className="block text-sm">
                {savedCount === null
                  ? `Bulk progress: ${completedUnits}/${totalUnits} units completed`
                  : `Saved: ${savedCount} units ${action === "allocate" ? "checked out" : "updated"}`}{" "}
                · {queue.state.errors} failed batches
              </output>
            )}
            {savedWarnings.length > 0 && (
              <section aria-live="polite" className="space-y-2 rounded-md border p-3 text-sm">
                <p className="font-medium">
                  {savedCount === 0
                    ? "Nothing checked out"
                    : action === "allocate"
                      ? "Checkout saved"
                      : "Changes saved"}
                </p>
                {savedWarnings.map((warning) => (
                  <p key={warning}>{warning}</p>
                ))}
              </section>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={close}>
                {savedWarnings.length ? "Done" : "Cancel"}
              </Button>
              <Button type="submit" isLoading={busy} disabled={savedWarnings.length > 0}>
                Save
              </Button>
            </DialogFooter>
          </form>
        </LabDialogContent>
      </Dialog>
    </HotkeysProvider>
  );
}
