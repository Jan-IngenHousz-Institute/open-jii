import { useForm } from "@tanstack/react-form";
import { useDebouncedCallback } from "@tanstack/react-pacer";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "../../../components/ui/button.tsx";
import { Choice } from "../../../components/ui/choice.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { ScrollRegion } from "../../../components/ui/scroll-region.tsx";
import { Textarea } from "../../../components/ui/textarea.tsx";
import { importCsv } from "../../../modules/equipment/presentation/csv.functions.ts";
import { ensureAdmin } from "../../../modules/identity/presentation/auth.functions.ts";
export const Route = createFileRoute("/_protected/admin/import")({
  beforeLoad: () => ensureAdmin(),
  component: Import,
});
function Import() {
  const client = useQueryClient();
  const [error, setError] = useState("");
  const [result, setResult] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [preview, setPreview] = useState("");
  const previewCsv = useDebouncedCallback(
    (text: string) => setPreview(text.split("\n").slice(0, 6).join("\n")),
    { wait: 300 },
  );
  const form = useForm({
    defaultValues: { format: "single", text: "" },
    onSubmit: async ({ value }) => {
      setError("");
      setResult("");
      setWarnings([]);
      try {
        const response = await importCsv({
          data: {
            text: value.text,
            format:
              value.format === "kit"
                ? "kit"
                : value.format === "calibration-rig"
                  ? "calibration-rig"
                  : "single",
          },
        });
        await client.invalidateQueries({ queryKey: ["register"] });
        setWarnings(response.warnings ?? []);
        setResult(`Registered ${response.tags.length} units: ${response.tags.join(", ")}`);
      } catch (reason) {
        setError(reason instanceof Error ? reason.message : "Import failed");
      }
    },
  });
  return (
    <main>
      <h1>Import instruments</h1>
      <p className="text-sm text-muted-foreground">
        The whole file is validated and registered in one transaction. Duplicate identities leave
        every row unchanged.
      </p>
      <form
        className="max-w-3xl space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <form.Field name="format">
          {(field) => (
            <div className="space-y-2">
              <Label htmlFor="csv-format">Format</Label>
              <Choice
                id="csv-format"
                label="Format"
                value={field.state.value}
                onChange={field.handleChange}
                options={[
                  { value: "single", label: "Single assets" },
                  { value: "kit", label: "Ambyte kits" },
                  { value: "calibration-rig", label: "Calibration-rig Ambits" },
                ]}
              />
            </div>
          )}
        </form.Field>
        <div className="space-y-2">
          <Label htmlFor="csv-file">CSV file</Label>
          <Input
            id="csv-file"
            type="file"
            accept=".csv,text/csv"
            onChange={async (event) => {
              const file = event.target.files?.[0];
              if (file) {
                const text = await file.text();
                form.setFieldValue("text", text);
                previewCsv(text);
              }
            }}
          />
        </div>
        <form.Field
          name="text"
          validators={{
            onChange: ({ value }) => (value.trim() ? undefined : "CSV content is required"),
          }}
        >
          {(field) => (
            <div className="space-y-2">
              <Label htmlFor="csv-text">CSV content</Label>
              <Textarea
                id="csv-text"
                rows={10}
                value={field.state.value}
                onChange={(event) => {
                  field.handleChange(event.target.value);
                  previewCsv(event.target.value);
                }}
                onBlur={field.handleBlur}
              />
              {field.state.meta.errors.map((message) => (
                <p key={String(message)} className="text-sm text-destructive">
                  {message}
                </p>
              ))}
            </div>
          )}
        </form.Field>
        {preview && (
          <ScrollRegion label="CSV example">
            <pre className="rounded-md bg-muted p-3 text-xs">{preview}</pre>
          </ScrollRegion>
        )}
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {result && <output className="block text-sm">{result}</output>}
        {warnings.map((warning) => (
          <p key={warning} aria-live="polite" className="text-sm text-destructive">
            Warning: {warning}
          </p>
        ))}
        <form.Subscribe selector={(state) => state.isSubmitting}>
          {(pending) => (
            <Button type="submit" isLoading={pending}>
              Validate and import
            </Button>
          )}
        </form.Subscribe>
      </form>
      <section className="space-y-3 text-sm">
        <h2>CSV formats</h2>
        <p>
          Use existing location names or UUIDs in the optional <code>home_location</code> column.
          Other optional columns: notes, hw_revision, fw_version, supplier, purchase_date.
        </p>
        <ScrollRegion label="CSV example">
          <pre className="rounded-md bg-muted p-3">
            {
              '# Single\ntype,serial_number\nambyte,20:6E:F1:FA:79:9C\n\n# Kit\nambyte_serial,ambit_serials\n20:6E:F1:FA:79:9C,"3C:DC:75:0B:F1:BC;3C:DC:75:0B:F1:BD"\n\n# Calibration rig (byte-reversed compact IDs)\ndevice_id\nbcf10b75dc3c'
            }
          </pre>
        </ScrollRegion>
      </section>
    </main>
  );
}
