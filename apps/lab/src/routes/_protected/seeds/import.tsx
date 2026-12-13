import { useForm } from "@tanstack/react-form";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { z } from "zod";

import { SeedImportPreviewTable } from "../../../components/seeds/import-preview.tsx";
import { SeedQueueLabelsButton } from "../../../components/seeds/label-queue.tsx";
import { Button } from "../../../components/ui/button.tsx";
import { Input } from "../../../components/ui/input.tsx";
import { Label } from "../../../components/ui/label.tsx";
import { Textarea } from "../../../components/ui/textarea.tsx";
import {
  SEED_IMPORT_BYTES,
  seedImportTemplate,
} from "../../../modules/seeds/core/models/import.ts";
import type { SeedImportPreview } from "../../../modules/seeds/core/models/import.ts";
import {
  commitSeedImport,
  previewSeedImport,
} from "../../../modules/seeds/presentation/seeds-import.functions.ts";

export const Route = createFileRoute("/_protected/seeds/import")({
  component: SeedImportPage,
});
function quantity(n: number, word: string, plural = `${word}s`) {
  return `${n} ${n === 1 ? word : plural}`;
}
function SeedImportPage() {
  const { seedQueryScope } = Route.useRouteContext();
  const client = useQueryClient(),
    router = useRouter();
  const previewFn = useServerFn(previewSeedImport),
    commitFn = useServerFn(commitSeedImport);
  const [preview, setPreview] = useState<SeedImportPreview | null>(null);
  const [labelPacketIds, setLabelPacketIds] = useState<string[]>([]);
  const [requestId, setRequestId] = useState("");
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [result, setResult] = useState("");
  function changed() {
    setPreview(null);
    setResult("");
    setLabelPacketIds([]);
    setError("");
    setRequestId("");
  }
  const form = useForm({
    defaultValues: { text: "" },
    onSubmit: async ({ value }) => {
      setBusy(true);
      setError("");
      setResult("");
      setLabelPacketIds([]);
      try {
        setPreview(await previewFn({ data: { text: value.text } }));
        setRequestId(crypto.randomUUID());
      } catch (reason) {
        setPreview(null);
        setError(reason instanceof Error ? reason.message : "Preview failed");
      } finally {
        setBusy(false);
      }
    },
  });
  const errors = preview?.rows.filter((r) => r.state === "error").length ?? 0;
  const newLots = preview?.rows.filter((r) => r.state === "new").length ?? 0;
  const matching = preview?.rows.filter((r) => r.state === "matching").length ?? 0;
  async function save() {
    if (!preview || busy) return;
    setBusy(true);
    setError("");
    try {
      const saved = await commitFn({
        data: {
          requestId,
          text: form.getFieldValue("text"),
          previewHash: preview.previewHash,
        },
      });
      const ids = saved.rows.flatMap((row) =>
        typeof row.packetId === "string" && z.uuid().safeParse(row.packetId).success
          ? [row.packetId]
          : [],
      );
      setLabelPacketIds([...new Set(ids)]);
      setResult(
        saved.alreadyImported
          ? "This exact file was already imported. No opening stock was added."
          : `Imported ${quantity(saved.newLots, "lot")}, ${quantity(saved.newGenotypes, "genotype")} and ${quantity(saved.openingMovements, "opening stock receipt")}. ${quantity(saved.matchedLots, "matching lot")} left unchanged.`,
      );
      setPreview(null);
      await client.invalidateQueries({ queryKey: seedQueryScope });
      await router.invalidate();
    } catch (reason) {
      setError(
        `${reason instanceof Error ? reason.message : "Import could not be confirmed"}. Retrying the same preview is safe; the file cannot add opening stock twice.`,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="space-y-6">
      <div>
        <Link to="/seeds" className="text-primary underline">
          Seed collection
        </Link>
        <h1>Import seeds</h1>
      </div>
      <section className="space-y-2 rounded-lg border bg-secondary p-4">
        <h2>Provisional CSV template</h2>
        <p>
          The seed lab has not confirmed its spreadsheet mapping. Use this template while the real
          sheet is being agreed. Export codes and plot identifiers as text to preserve leading zeros
          and case.
        </p>
        <p className="text-sm">
          256 KiB maximum · 1000 rows · grams or whole seeds · existing storage paths only
        </p>
        <Button variant="outline" asChild>
          <a
            download="seeds-provisional-v1.csv"
            href={`data:text/csv;charset=utf-8,${encodeURIComponent(seedImportTemplate)}`}
          >
            Download CSV template
          </a>
        </Button>
      </section>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          void form.handleSubmit();
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="seed-import-file">CSV file</Label>
          <Input
            id="seed-import-file"
            type="file"
            accept=".csv,text/csv"
            disabled={busy}
            onChange={async (event) => {
              const file = event.target.files?.[0];
              if (!file) return;
              changed();
              setBusy(true);
              try {
                if (file.size > SEED_IMPORT_BYTES || !file.name.toLowerCase().endsWith(".csv"))
                  throw new Error("Use a UTF-8 .csv file of at most 256 KiB");
                const text = new TextDecoder("utf-8", {
                  fatal: true,
                  ignoreBOM: true,
                }).decode(await file.arrayBuffer());
                form.setFieldValue("text", text);
              } catch {
                form.setFieldValue("text", "");
                setError(
                  "File could not be read. Use a UTF-8 CSV file of at most 256 KiB, not XLSX.",
                );
              } finally {
                setBusy(false);
              }
            }}
          />
        </div>
        <form.Field name="text">
          {(field) => (
            <div className="space-y-2">
              <Label htmlFor="seed-import-text">CSV content</Label>
              <Textarea
                id="seed-import-text"
                rows={6}
                className="max-h-64 overflow-auto font-mono"
                disabled={busy}
                value={field.state.value}
                onChange={(event) => {
                  changed();
                  field.handleChange(event.target.value);
                }}
                onBlur={field.handleBlur}
              />
            </div>
          )}
        </form.Field>
        <Button type="submit" disabled={busy}>
          {busy ? "Working…" : "Preview every row"}
        </Button>
      </form>
      {error && (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      )}
      {result && <output className="block rounded-lg border bg-card p-4">{result}</output>}
      {labelPacketIds.length > 0 && (
        <SeedQueueLabelsButton source={{ kind: "packets", packetIds: labelPacketIds }}>
          Queue imported packet labels
        </SeedQueueLabelsButton>
      )}
      {preview && (
        <section className="space-y-4 rounded-lg border bg-card p-4 sm:p-6">
          <h2>
            {preview.alreadyImported ? "Already imported" : "Check every row before importing"}
          </h2>
          <output className="block">
            {preview.alreadyImported
              ? "This exact file was imported before. Opening stock will not be added again."
              : `${quantity(newLots, "new lot")} · ${quantity(matching, "matching lot")} · ${quantity(errors, "row")} with errors · nothing saved yet`}
          </output>
          {preview.errors.length > 0 && (
            <ul className="list-inside list-disc text-destructive" role="alert">
              {preview.errors.map((problem) => (
                <li key={problem}>{problem}</li>
              ))}
            </ul>
          )}
          {preview.rows.length > 0 && <SeedImportPreviewTable rows={preview.rows} />}
          <p className="text-sm text-muted-foreground">
            Blank amount means unknown; zero means known empty stock. Matching records are never
            overwritten. All rows save together, or none do. Review all fields before importing.
          </p>
          <Button
            disabled={
              busy ||
              preview.alreadyImported ||
              errors > 0 ||
              preview.errors.length > 0 ||
              preview.rows.length === 0
            }
            onClick={() => void save()}
          >
            {preview.alreadyImported
              ? "No changes to import"
              : `Import ${quantity(newLots, "new lot")}${matching ? ` and ${quantity(matching, "match", "matches")}` : ""}`}
          </Button>
        </section>
      )}
    </main>
  );
}
