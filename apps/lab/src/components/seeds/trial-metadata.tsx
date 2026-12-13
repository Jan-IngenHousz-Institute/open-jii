import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useId, useRef, useState } from "react";

import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@repo/ui/components/dialog";
import { Label } from "@repo/ui/components/label";

import {
  METADATA_CONTENT_TYPE,
  minimalMetadataFields,
  scientificMetadataFields,
  seedMetadataFields,
  seedMetadataLabels,
} from "../../modules/seeds/core/models/metadata.ts";
import type { SeedMetadataField } from "../../modules/seeds/core/models/metadata.ts";
import {
  getSeedMetadataHistory,
  getSeedMetadataPreview,
  prepareSeedMetadata,
} from "../../modules/seeds/presentation/seeds-metadata.functions.ts";
import type { SeedQueryScope } from "../../modules/seeds/presentation/seeds-query.ts";
import { LabDialogContent } from "../dialog-focus.tsx";

interface Props {
  trialId: string;
  queryScope: SeedQueryScope;
}
const freshness = { staleTime: 0, gcTime: 0, retry: false } as const;
export function SeedMetadataDownload({ trialId, queryScope }: Props) {
  const [open, setOpen] = useState(false);
  const preparing = useRef(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!preparing.current) setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">Download metadata</Button>
      </DialogTrigger>
      <LabDialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Download trial metadata</DialogTitle>
          <DialogDescription>
            Choose the fields to share with an openJII experiment.
          </DialogDescription>
        </DialogHeader>
        {open && (
          <MetadataPicker
            trialId={trialId}
            queryScope={queryScope}
            onPreparing={(value) => {
              preparing.current = value;
            }}
          />
        )}
      </LabDialogContent>
    </Dialog>
  );
}
function MetadataPicker({
  trialId,
  queryScope,
  onPreparing,
}: Props & { onPreparing: (value: boolean) => void }) {
  const id = useId();
  const client = useQueryClient();
  const prepare = useServerFn(prepareSeedMetadata);
  const [selected, setSelected] = useState<SeedMetadataField[]>([...minimalMetadataFields]);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const [notice, setNotice] = useState("");
  const preview = useQuery({
    queryKey: [...queryScope, "metadata-preview", trialId],
    queryFn: () => getSeedMetadataPreview({ data: { trialId } }),
    ...freshness,
  });
  async function download() {
    if (inFlight.current) return;
    inFlight.current = true;
    onPreparing(true);
    setBusy(true);
    setNotice("");
    try {
      const result = await prepare({
        data: { requestId: crypto.randomUUID(), trialId, fields: selected },
      });
      const bytes = Uint8Array.from(atob(result.data), (character) => character.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: METADATA_CONTENT_TYPE }));
      try {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = result.filename;
        document.body.append(anchor);
        anchor.click();
        anchor.remove();
      } finally {
        URL.revokeObjectURL(url);
      }
      setNotice("Metadata file prepared. Browser delivery is not confirmed; check your downloads.");
    } catch (error) {
      setNotice(
        error instanceof Error ? error.message : "The metadata file could not be prepared.",
      );
    } finally {
      await client.invalidateQueries({
        queryKey: [...queryScope, "metadata-history", trialId],
      });
      await client.invalidateQueries({
        queryKey: [...queryScope, "metadata-preview", trialId],
      });
      inFlight.current = false;
      onPreparing(false);
      setBusy(false);
    }
  }
  return (
    <div className="space-y-5" aria-busy={busy}>
      <p className="text-sm">
        Check the experiment’s visibility in openJII before uploading. Its saved reference does not
        verify privacy or manage permission.
      </p>
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">Metadata field presets</legend>
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => setSelected([...minimalMetadataFields])}
        >
          Minimal public
        </Button>
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => setSelected([...scientificMetadataFields])}
        >
          Genotype, origin and date
        </Button>
        <Button
          variant="outline"
          disabled={busy}
          onClick={() => setSelected([...seedMetadataFields])}
        >
          Full fields · private experiment
        </Button>
      </fieldset>
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <legend className="mb-3 font-medium">Fields in the sheet</legend>
        {seedMetadataFields.map((field) => (
          <div key={field} className="flex items-center gap-2">
            <Checkbox
              id={`${id}-${field}`}
              checked={selected.includes(field)}
              disabled={busy || minimalMetadataFields.includes(field)}
              onCheckedChange={(checked) =>
                setSelected((prior) =>
                  checked ? [...prior, field] : prior.filter((key) => key !== field),
                )
              }
            />
            <Label htmlFor={`${id}-${field}`}>
              {seedMetadataLabels[field]}
              {minimalMetadataFields.includes(field) ? " (required)" : ""}
            </Label>
          </div>
        ))}
      </fieldset>
      <p className="text-sm text-muted-foreground">
        Notes, agreements and user details are excluded. The file preserves exact plot identifiers,
        including zeros, spaces and case.
      </p>
      {preview.isPending ? (
        <output>Loading metadata preview…</output>
      ) : preview.isError ? (
        <div className="space-y-2">
          <p role="alert">{preview.error.message}</p>
          <Button variant="outline" onClick={() => void preview.refetch()}>
            Retry preview
          </Button>
        </div>
      ) : (
        <section className="space-y-3" aria-label="Metadata rows">
          <h3>
            {preview.data.rows.length} eligible · {preview.data.excluded.length} excluded plots
          </h3>
          {preview.data.rows.length ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr>
                    <th className="p-2 text-left">Plot</th>
                    <th className="p-2 text-left">Lot</th>
                    <th className="p-2 text-left">Sowing state</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.data.rows.slice(0, 20).map((row) => (
                    <tr key={row.plot_id} className="border-t">
                      <td className="p-2 font-mono whitespace-pre-wrap">{row.plot_id}</td>
                      <td className="p-2 font-mono">{row.lot_code}</td>
                      <td className="p-2">{row.sowing_state}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.data.rows.length > 20 && (
                <p className="text-sm">
                  Showing the first 20 rows. The file includes every eligible plot.
                </p>
              )}
            </div>
          ) : (
            <p>No eligible confirmed sowings. Check the reasons below.</p>
          )}
          {preview.data.excluded.length > 0 && (
            <div className="space-y-2 rounded-md border p-3">
              <h4 className="font-medium">Plots left out of the file</h4>
              <ul className="space-y-2 text-sm">
                {preview.data.excluded.map((plot) => (
                  <li key={plot.identifier}>
                    <span className="font-mono whitespace-pre-wrap">{plot.identifier}</span> —{" "}
                    {plot.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
      <p className="rounded-md border p-3 text-sm">
        <strong>A smaller sheet does not remove older metadata in openJII.</strong> Review or remove
        the previous upload if it contains fields or plot mappings you no longer want to share.
      </p>
      <p className="text-sm">
        Upload the Excel file directly in the experiment’s Data tab. Set <code>plot_id</code> as the
        identifier and choose the question with the exact plot answer. Uploaded data tables do not
        receive these columns.
      </p>
      <Button disabled={busy || !preview.data?.rows.length} onClick={() => void download()}>
        {busy
          ? "Preparing…"
          : `Download ${preview.data?.rows.length ?? 0} ${preview.data?.rows.length === 1 ? "row" : "rows"}`}
      </Button>
      {notice && <output className="block">{notice}</output>}
    </div>
  );
}
type Cursor = NonNullable<Awaited<ReturnType<typeof getSeedMetadataHistory>>["nextCursor"]>;
export function SeedMetadataHistory({ trialId, queryScope }: Props) {
  const [cursors, setCursors] = useState<(Cursor | undefined)[]>([undefined]);
  const cursor = cursors.at(-1);
  const history = useQuery({
    queryKey: [...queryScope, "metadata-history", trialId, cursor],
    queryFn: () => getSeedMetadataHistory({ data: { trialId, cursor } }),
    ...freshness,
  });
  return (
    <section className="space-y-3" aria-label="Metadata downloads">
      <h2>Metadata downloads</h2>
      <p className="text-sm text-muted-foreground">
        Records when a file was prepared, by whom and with which fields. Browser delivery is not
        confirmed. Files are not stored here; each new preparation uses the trial’s current data.
      </p>
      {history.isPending ? (
        <output>Loading metadata downloads…</output>
      ) : history.isError ? (
        <div>
          <p role="alert">{history.error.message}</p>
          <Button variant="outline" onClick={() => void history.refetch()}>
            Retry history
          </Button>
        </div>
      ) : history.data.rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr>
                <th className="p-2 text-left">Prepared (UTC)</th>
                <th className="p-2 text-left">By</th>
                <th className="p-2 text-left">Fields</th>
              </tr>
            </thead>
            <tbody>
              {history.data.rows.map((row) => (
                <tr key={row.id} className="border-t">
                  <td className="p-2 whitespace-nowrap">
                    {new Date(row.createdAt).toISOString().slice(0, 19).replace("T", " ")}
                  </td>
                  <td className="p-2">{row.author}</td>
                  <td className="p-2 font-mono">{row.fields.join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>No metadata files have been prepared.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={cursors.length === 1}
          onClick={() => setCursors((prior) => prior.slice(0, -1))}
        >
          Previous downloads
        </Button>
        <Button
          variant="outline"
          disabled={!history.data?.nextCursor}
          onClick={() => {
            const next = history.data?.nextCursor;
            if (next) setCursors((prior) => [...prior, next]);
          }}
        >
          Older downloads
        </Button>
      </div>
    </section>
  );
}
