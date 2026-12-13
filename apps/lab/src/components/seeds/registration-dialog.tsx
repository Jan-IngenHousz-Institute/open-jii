import { useForm } from "@tanstack/react-form";
import { useId, useState } from "react";
import { z } from "zod";

import { Button } from "@repo/ui/components/button";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@repo/ui/components/dialog";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";
import { Textarea } from "@repo/ui/components/textarea";

import {
  createSeedGenotypeSchema,
  createSeedLotSchema,
} from "../../modules/seeds/core/models/registration.ts";
import type { SeedOverview } from "../../modules/seeds/presentation/seeds-query.ts";
import {
  createSeedGenotype,
  createSeedLot,
} from "../../modules/seeds/presentation/seeds-registration.functions.ts";
import { LabDialogContent } from "../dialog-focus.tsx";

const initialValues = {
  name: "",
  aliases: "",
  sourceReference: "",
  genotypeId: "",
  stockUnit: "",
  originTrial: "",
  originYear: "",
  originSite: "",
  originPlot: "",
  originReplicate: "",
  agreementSummary: "",
  agreementUrl: "",
};
interface FieldSpec {
  name: keyof typeof initialValues;
  label: string;
  required?: boolean;
  type?: "text" | "number" | "url" | "textarea" | "genotype" | "unit";
}
const genotypeFields: FieldSpec[] = [
  { name: "name", label: "Name", required: true },
  { name: "aliases", label: "Aliases (one per line)", type: "textarea" },
  { name: "sourceReference", label: "Source reference" },
];
const lotFields: FieldSpec[] = [
  { name: "genotypeId", label: "Genotype", type: "genotype" },
  {
    name: "stockUnit",
    label: "Packet stock unit",
    type: "unit",
    required: true,
  },
  { name: "originTrial", label: "Origin trial" },
  { name: "originYear", label: "Origin year", type: "number" },
  { name: "originSite", label: "Origin site" },
  { name: "originPlot", label: "Origin plot" },
  { name: "originReplicate", label: "Origin replicate" },
  { name: "agreementSummary", label: "Agreement summary", type: "textarea" },
  { name: "agreementUrl", label: "Agreement document link", type: "url" },
];
export function SeedRegistrationDialog({
  kind,
  genotypes,
  genotypeId = "",
  close,
  onCreated,
}: {
  kind: "genotype" | "lot";
  genotypes: SeedOverview["genotypes"];
  genotypeId?: string;
  close: () => void;
  onCreated: (result: { code: string }) => Promise<void>;
}) {
  const id = useId();
  const [requestId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const form = useForm({
    defaultValues: { ...initialValues, genotypeId },
    onSubmit: async ({ value }) => {
      setError("");
      setBusy(true);
      setUncertain(false);
      let sent = false;
      try {
        const data =
          kind === "genotype"
            ? createSeedGenotypeSchema.parse({
                requestId,
                name: value.name,
                aliases: value.aliases.split(/\r?\n/).filter((alias) => alias.trim()),
                sourceReference: value.sourceReference,
              })
            : createSeedLotSchema.parse({
                requestId,
                genotypeId: value.genotypeId || null,
                stockUnit: value.stockUnit,
                originTrial: value.originTrial,
                originYear: value.originYear === "" ? null : Number(value.originYear),
                originSite: value.originSite,
                originPlot: value.originPlot,
                originReplicate: value.originReplicate,
                agreementSummary: value.agreementSummary,
                agreementUrl: value.agreementUrl,
              });
        sent = true;
        const result =
          "name" in data ? await createSeedGenotype({ data }) : await createSeedLot({ data });
        await onCreated(result);
        close();
      } catch (reason) {
        setUncertain(sent);
        setError(
          reason instanceof z.ZodError
            ? (reason.issues[0]?.message ?? "Check the form details")
            : reason instanceof Error
              ? reason.message.startsWith("[")
                ? "Check the form details"
                : reason.message
              : "Registration failed. Please retry.",
        );
      } finally {
        setBusy(false);
      }
    },
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <LabDialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{kind === "genotype" ? "Register genotype" : "Register lot"}</DialogTitle>
          <DialogDescription>
            {kind === "genotype"
              ? "A genotype brings together its lots across trials and years."
              : "Creates one packet. Choose grams or seeds; its unit is permanent. Leave unknown origin fields empty."}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            event.stopPropagation();
            if (!busy) void form.handleSubmit();
          }}
          className="space-y-4"
        >
          <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
            {(kind === "genotype" ? genotypeFields : lotFields).map((spec) => (
              <form.Field
                key={spec.name}
                name={spec.name}
                validators={{
                  onChange: ({ value }) =>
                    spec.required && !value.trim() ? `${spec.label} is required` : undefined,
                  onSubmit: ({ value }) =>
                    spec.required && !value.trim() ? `${spec.label} is required` : undefined,
                }}
              >
                {(field) => {
                  const inputId = `${id}-${spec.name}`;
                  const invalid = field.state.meta.errors.length > 0;
                  const common = {
                    disabled: busy,
                    id: inputId,
                    value: field.state.value,
                    onBlur: field.handleBlur,
                    "aria-invalid": invalid,
                    "aria-describedby": invalid ? `${inputId}-error` : undefined,
                    required: spec.required,
                  };
                  return (
                    <div
                      className={
                        spec.type === "textarea" ||
                        spec.name === "name" ||
                        spec.name === "agreementUrl"
                          ? "space-y-2 sm:col-span-2"
                          : "space-y-2"
                      }
                    >
                      <Label htmlFor={inputId}>
                        {spec.label}
                        {!spec.required && " (optional)"}
                      </Label>
                      {spec.type === "genotype" || spec.type === "unit" ? (
                        <select
                          {...common}
                          className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-ring"
                          onChange={(event) => field.handleChange(event.target.value)}
                        >
                          {spec.type === "genotype" ? (
                            <>
                              <option value="">Unassigned</option>
                              {genotypes.map((g) => (
                                <option key={g.id} value={g.id}>
                                  {g.code} · {g.name}
                                </option>
                              ))}
                            </>
                          ) : (
                            <>
                              <option value="">Choose a unit</option>
                              <option value="grams">Grams</option>
                              <option value="seeds">Seeds (whole numbers)</option>
                            </>
                          )}
                        </select>
                      ) : spec.type === "textarea" ? (
                        <Textarea
                          {...common}
                          maxLength={spec.name === "aliases" ? 6000 : 2000}
                          onChange={(event) => field.handleChange(event.target.value)}
                        />
                      ) : (
                        <Input
                          {...common}
                          type={spec.type ?? "text"}
                          min={spec.type === "number" ? 1 : undefined}
                          max={spec.type === "number" ? 9999 : undefined}
                          step={spec.type === "number" ? 1 : undefined}
                          maxLength={spec.name === "name" ? 200 : 2000}
                          onChange={(event) => field.handleChange(event.target.value)}
                        />
                      )}
                      {invalid && (
                        <p id={`${inputId}-error`} className="text-sm text-destructive">
                          {field.state.meta.errors.join(", ")}
                        </p>
                      )}
                    </div>
                  );
                }}
              </form.Field>
            ))}
          </fieldset>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          {uncertain && (
            <p className="text-sm text-muted-foreground">
              Registration may have completed. Retry with the same details, or check the collection
              before registering again.
            </p>
          )}
          <div className="flex justify-end gap-3">
            <Button type="button" variant="outline" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : kind === "genotype" ? "Create genotype" : "Create lot and packet"}
            </Button>
          </div>
        </form>
      </LabDialogContent>
    </Dialog>
  );
}
