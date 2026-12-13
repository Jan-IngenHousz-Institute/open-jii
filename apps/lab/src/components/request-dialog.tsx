import { useForm } from "@tanstack/react-form";
import { HotkeysProvider } from "@tanstack/react-hotkeys";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { z } from "zod";

import { Button } from "@repo/ui/components/button";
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

import { runTrackedRequest as runRequest } from "../modules/analytics/presentation/tracked-commands.ts";
import { capacityQuery, requestCommand } from "../modules/equipment/core/models/request.ts";
import { locationLabel } from "../modules/equipment/core/rules/locations.ts";
import type { Register } from "../modules/equipment/presentation/register-query.ts";
import { getCapacity } from "../modules/equipment/presentation/requests.functions.ts";
import { LabDialogContent } from "./dialog-focus.tsx";
import { Choice } from "./ui/choice.tsx";
import { FieldError, fieldAccessibility, submitAccessibleForm } from "./ui/field-error.tsx";

export function utcTime(date: Date) {
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}
export function localInput(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
export function Capacity({
  typeId,
  startsAt,
  endsAt,
  excludeRequestId,
}: {
  typeId: string;
  startsAt: string;
  endsAt: string;
  excludeRequestId?: string;
}) {
  const parsed = capacityQuery.safeParse({
    typeId,
    startsAt,
    endsAt,
    excludeRequestId,
  });
  const { data, error, isFetching } = useQuery({
    queryKey: ["capacity", typeId, startsAt, endsAt, excludeRequestId],
    queryFn: () => {
      if (!parsed.success) throw new Error("Choose a type and valid window");
      return getCapacity({ data: parsed.data });
    },
    enabled: parsed.success && new Date(endsAt) > new Date(startsAt),
  });
  return (
    <div className="rounded-md border p-3 text-sm" aria-live="polite">
      {data ? (
        <>
          <p className={data.available < 0 ? "font-medium text-destructive" : "font-medium"}>
            {data.available} available · {data.total} eligible units
          </p>
          <p className="text-muted-foreground">
            {data.occupied} reserved or allocated · {data.committed} remaining approved commitments.
            Capacity is advisory.
          </p>
        </>
      ) : error ? (
        <p role="alert" className="text-destructive">
          {error.message}
        </p>
      ) : (
        <p className="text-muted-foreground">
          {isFetching ? "Checking capacity…" : "Choose a type and window to check capacity."}
        </p>
      )}
    </div>
  );
}
const iso = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
};
export function RequestDialog({
  mode,
  register,
  close,
  tag = "",
}: {
  mode: "request" | "reserve";
  register: Register;
  close: () => void;
  tag?: string;
}) {
  const scope = useId();
  const client = useQueryClient();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const form = useForm({
    defaultValues: {
      personId: "",
      projectId: "",
      typeId: register.types[0]?.id ?? "",
      quantity: "1",
      locationId: "",
      tag,
      startsAt: localInput(new Date(Date.now() + 86400000)),
      endsAt: localInput(new Date(Date.now() + 7 * 86400000)),
      notes: "",
    },
    onSubmit: async ({ value }) => {
      setError("");
      setBusy(true);
      try {
        const common = {
          personId: value.personId,
          projectId: value.projectId || null,
          locationId: value.locationId,
          startsAt: iso(value.startsAt),
          endsAt: iso(value.endsAt),
          notes: value.notes,
        };
        const command = requestCommand.parse(
          mode === "request"
            ? {
                ...common,
                action: "createRequest",
                requesterPersonId: value.personId,
                typeId: value.typeId,
                quantity: Number(value.quantity),
              }
            : { ...common, action: "reserve", tag: value.tag },
        );
        await runRequest({ data: command });
        await Promise.all(
          ["requests", "register", "capacity", "timeline", "proposals"].map((key) =>
            client.invalidateQueries({ queryKey: [key] }),
          ),
        );
        close();
      } catch (reason) {
        setError(
          reason instanceof z.ZodError
            ? reason.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ")
            : reason instanceof Error
              ? reason.message
              : "Could not save",
        );
      } finally {
        setBusy(false);
      }
    },
  });
  const specs: {
    key: keyof typeof form.state.values;
    label: string;
    options?: { value: string; label: string }[];
    type?: string;
    required?: boolean;
  }[] = [
    {
      key: "personId",
      label: mode === "request" ? "Requester" : "Holder",
      required: true,
      options: register.people.map((p) => ({ value: p.id, label: p.name })),
    },
    {
      key: "projectId",
      label: "Project",
      options: register.projects.map((p) => ({ value: p.id, label: p.name })),
    },
    ...(mode === "request"
      ? [
          {
            key: "typeId" as const,
            label: "Instrument type",
            required: true,
            options: register.types.map((t) => ({
              value: t.id,
              label: t.name,
            })),
          },
          {
            key: "quantity" as const,
            label: "Quantity",
            required: true,
            type: "number",
          },
        ]
      : [
          {
            key: "tag" as const,
            label: "Unit",
            required: true,
            options: register.assets
              .filter((u) => !["retired", "lost"].includes(u.status))
              .map((u) => ({
                value: u.assetTag,
                label: `${u.assetTag} · ${u.typeName}`,
              })),
          },
        ]),
    {
      key: "locationId",
      label: "Location",
      required: true,
      options: register.locations.map((p) => ({
        value: p.id,
        label: locationLabel(p),
      })),
    },
    { key: "startsAt", label: "Start", required: true, type: "datetime-local" },
    { key: "endsAt", label: "End", required: true, type: "datetime-local" },
    { key: "notes", label: "Notes" },
  ];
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
            <DialogTitle>
              {mode === "request" ? "Request instruments" : "Reserve a unit"}
            </DialogTitle>
            <DialogDescription>
              {mode === "request"
                ? "Request a quantity by type. Specific units are chosen at fulfilment."
                : "Reserve this individual unit. Attached kit units are reserved separately."}
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submitAccessibleForm(event.currentTarget, () => form.handleSubmit());
            }}
          >
            {specs.map((spec) => (
              <form.Field
                key={spec.key}
                name={spec.key}
                validators={{
                  onSubmit: ({ value }) =>
                    spec.required && !value.trim() ? `${spec.label} is required` : undefined,
                }}
              >
                {(field) => (
                  <div className="space-y-2">
                    <Label htmlFor={`request-${spec.key}`}>
                      {spec.label}
                      {spec.required ? " *" : ""}
                    </Label>
                    {spec.options ? (
                      <Choice
                        id={`request-${spec.key}`}
                        {...fieldAccessibility(
                          `request-${spec.key}`,
                          field.state.meta.errors,
                          spec.required,
                        )}
                        label={spec.label}
                        value={field.state.value}
                        onChange={field.handleChange}
                        options={[
                          {
                            value: "",
                            label: spec.required ? "Choose…" : "None",
                          },
                          ...spec.options,
                        ]}
                      />
                    ) : spec.key === "notes" ? (
                      <Textarea
                        id={`request-${spec.key}`}
                        {...fieldAccessibility(
                          `request-${spec.key}`,
                          field.state.meta.errors,
                          spec.required,
                        )}
                        value={field.state.value}
                        onChange={(event) => field.handleChange(event.target.value)}
                      />
                    ) : (
                      <Input
                        id={`request-${spec.key}`}
                        {...fieldAccessibility(
                          `request-${spec.key}`,
                          field.state.meta.errors,
                          spec.required,
                        )}
                        type={spec.type ?? "text"}
                        min={spec.type === "number" ? 1 : undefined}
                        max={spec.type === "number" ? 1000 : undefined}
                        value={field.state.value}
                        onBlur={field.handleBlur}
                        onChange={(event) => field.handleChange(event.target.value)}
                      />
                    )}
                    <FieldError id={`request-${spec.key}`} errors={field.state.meta.errors} />
                  </div>
                )}
              </form.Field>
            ))}
            <form.Subscribe selector={(state) => state.values}>
              {(values) => (
                <Capacity
                  typeId={
                    mode === "request"
                      ? values.typeId
                      : (register.assets.find((u) => u.assetTag === values.tag)?.typeId ?? "")
                  }
                  startsAt={iso(values.startsAt)}
                  endsAt={iso(values.endsAt)}
                />
              )}
            </form.Subscribe>
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={busy} onClick={close}>
                Cancel
              </Button>
              <Button type="submit" isLoading={busy}>
                Save
              </Button>
            </DialogFooter>
          </form>
        </LabDialogContent>
      </Dialog>
    </HotkeysProvider>
  );
}
