import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState } from "react";

import { Button } from "@repo/ui/components/button";
import { Dialog, DialogDescription, DialogHeader, DialogTitle } from "@repo/ui/components/dialog";
import { Input } from "@repo/ui/components/input";
import { Label } from "@repo/ui/components/label";

import { SOWING_LIST_MAX_BYTES } from "../../modules/seeds/core/models/sowing-list.ts";
import type {
  SowingListInput,
  SowingListPreviewRow,
} from "../../modules/seeds/core/models/sowing-list.ts";
import {
  confirmSeedSowingList,
  previewSeedSowingList,
} from "../../modules/seeds/presentation/seeds-sowing-list.functions.ts";
import { DataTable } from "../data-table.tsx";
import type { DataColumn } from "../data-table.tsx";
import { LabDialogContent } from "../dialog-focus.tsx";

const columns: DataColumn<SowingListPreviewRow>[] = [
  { id: "row", label: "CSV row", value: (r) => r.row },
  {
    id: "plot",
    label: "Plot identifier",
    value: (r) => r.identifier,
    render: (r) => <span className="font-mono whitespace-pre-wrap">{r.identifier}</span>,
  },
  {
    id: "replicate",
    label: "Replicate",
    value: (r) => r.replicate,
    render: (r) => <span className="font-mono whitespace-pre-wrap">{r.replicate}</span>,
  },
  {
    id: "lot",
    label: "Lot / packet",
    value: (r) => `${r.lotCode} / ${r.packetCode || "Not resolved"}`,
  },
  {
    id: "amount",
    label: "Amount",
    value: (r) => `${r.amount} ${r.unit ?? ""}`,
  },
  {
    id: "status",
    label: "Status",
    value: (r) => (r.errors.length ? r.errors.join(" ") : "Ready"),
    render: (r) => (
      <span className={r.errors.length ? "text-destructive" : ""}>
        {r.errors.length ? r.errors.join(" ") : "Ready"}
      </span>
    ),
  },
];
export function SeedSowingListImport({
  trialId,
  onChanged,
}: {
  trialId: string;
  onChanged: () => Promise<void>;
}) {
  const previewList = useServerFn(previewSeedSowingList);
  const confirmList = useServerFn(confirmSeedSowingList);
  const [open, setOpen] = useState(false);
  const [csv, setCsv] = useState("");
  const [sownOn, setSownOn] = useState(() => new Date().toISOString().slice(0, 10));
  const [fileError, setFileError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [saved, setSaved] = useState<number | null>(null);
  const fileGeneration = useRef(0);
  const payload: SowingListInput = { trialId, sownOn, csv };
  const preview = useMutation({
    mutationFn: async (input: SowingListInput) => ({
      input,
      result: await previewList({ data: input }),
    }),
  });
  const confirm = useMutation({
    mutationFn: async (input: SowingListInput) => {
      const result = await confirmList({ data: input });
      await onChanged();
      setSaved(result.sowingIds.length);
    },
  });
  const busy = reading || preview.isPending || confirm.isPending;
  const result =
    preview.data && JSON.stringify(preview.data.input) === JSON.stringify(payload)
      ? preview.data.result
      : null;
  function reset() {
    preview.reset();
    confirm.reset();
    setSaved(null);
    setFileError(null);
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) {
          setOpen(next);
          if (!next) {
            reset();
            setCsv("");
          }
        }
      }}
    >
      <Button variant="outline" onClick={() => setOpen(true)}>
        Import sowing list
      </Button>
      <LabDialogContent
        className="max-h-[90dvh] overflow-y-auto sm:max-w-5xl"
        onEscapeKeyDown={(event) => {
          if (busy) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle>Import sowing list</DialogTitle>
          <DialogDescription>
            Preview a CSV, then confirm every sowing and withdrawal together. Up to 200 rows; one
            sowing date in UTC. Preview does not change stock.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="sowing-list-date">Sowing date (UTC)</Label>
            <Input
              id="sowing-list-date"
              type="date"
              value={sownOn}
              disabled={busy}
              onChange={(event) => {
                setSownOn(event.target.value);
                reset();
              }}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="sowing-list-file">Sowing list (CSV)</Label>
            <Input
              id="sowing-list-file"
              type="file"
              accept=".csv,text/csv"
              disabled={busy}
              onChange={async (event) => {
                const file = event.target.files?.[0];
                const generation = ++fileGeneration.current;
                setCsv("");
                reset();
                if (!file) return;
                if (file.size > SOWING_LIST_MAX_BYTES) {
                  setFileError("Choose a CSV of at most 200 KB.");
                  return;
                }
                setReading(true);
                try {
                  const text = await file.text();
                  if (generation === fileGeneration.current) setCsv(text);
                } catch {
                  setFileError("The file could not be read. Choose it again.");
                } finally {
                  if (generation === fileGeneration.current) setReading(false);
                }
              }}
            />
          </div>
        </div>
        <p className="text-sm">
          Required headers: <code>plot_identifier,replicate,lot_code,amount</code>. Optional:{" "}
          <code>packet_code</code>. Amounts use the packet's permanent unit. When a lot has more
          than one packet, add its packet code. Store plot identifiers as text in the spreadsheet to
          retain leading zeros.
        </p>
        <p className="text-sm text-muted-foreground">
          A confirmed list is remembered for this trial and date, even if rows are reordered.
          Uploading it again never withdraws seed twice. To correct a confirmed sowing, use its
          cancellation workflow.
        </p>
        {(fileError || preview.error || confirm.error) && (
          <p role="alert" className="text-sm text-destructive">
            {fileError ?? preview.error?.message ?? confirm.error?.message}
          </p>
        )}
        {saved !== null ? (
          <output className="block">
            Imported {saved} sowings. Every withdrawal was recorded.
          </output>
        ) : result?.alreadyImported ? (
          <output className="block">
            This list was already imported. No seed was withdrawn again.
          </output>
        ) : (
          result && (
            <div className="space-y-3">
              <p>
                {result.rows.filter((r) => !r.errors.length).length} ready ·{" "}
                {result.rows.filter((r) => r.errors.length).length} errors
              </p>
              <DataTable label="Sowing import preview" data={result.rows} columns={columns} />
              <p className="text-sm">
                Fix every error before confirming. Stock and plots are checked again when you
                confirm; either all rows succeed or none are recorded.
              </p>
            </div>
          )
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="outline"
            disabled={busy}
            onClick={() => {
              setOpen(false);
              reset();
              setCsv("");
            }}
          >
            {saved !== null || result?.alreadyImported ? "Close" : "Cancel"}
          </Button>
          {saved === null && !result?.alreadyImported && (
            <>
              <Button
                variant="outline"
                disabled={busy || !csv || !sownOn}
                onClick={() => {
                  setSaved(null);
                  confirm.reset();
                  preview.mutate(payload);
                }}
              >
                {preview.isPending ? "Checking…" : "Preview list"}
              </Button>
              <Button
                disabled={busy || !result?.canConfirm}
                onClick={() => confirm.mutate(payload)}
              >
                {confirm.isPending ? "Recording…" : "Confirm all sowings"}
              </Button>
            </>
          )}
        </div>
      </LabDialogContent>
    </Dialog>
  );
}
