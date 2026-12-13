import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { useSeedLabelQueue } from "../../../components/seeds/label-queue.tsx";
import { PrintedSeedLabel } from "../../../components/seeds/printed-label.tsx";
import { Button } from "../../../components/ui/button.tsx";
import {
  downloadSeedLabelList,
  downloadSeedLabelSheet,
  getSeedLabelPreview,
} from "../../../modules/seeds/presentation/seeds-labels.functions.ts";
import "../../../components/seeds/seed-labels.css";
export const Route = createFileRoute("/_protected/seeds/labels")({
  component: Labels,
});
function Labels() {
  const queue = useSeedLabelQueue();
  return (
    <main className="space-y-6">
      <h1>Label queue</h1>
      <p>
        Up to 250 packets. This queue stays in this tab while you use Seeds and clears when you
        reload or change accounts. Reprinting keeps the same code and stock.
      </p>
      {queue.packetIds.length ? (
        <LabelPreview />
      ) : (
        <p>Your queue is empty. Add packets from a lot, genotype or completed import.</p>
      )}
    </main>
  );
}
function LabelPreview() {
  const { packetIds, remove, clear } = useSeedLabelQueue();
  const { seedQueryScope } = Route.useRouteContext();
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  const source = { kind: "packets" as const, packetIds };
  const preview = useQuery({
    queryKey: [...seedQueryScope, "labels", packetIds],
    queryFn: () => getSeedLabelPreview({ data: source }),
    retry: false,
  });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  async function download(kind: "sheet" | "list") {
    setBusy(true);
    setError("");
    try {
      const content = await (kind === "sheet"
        ? downloadSeedLabelSheet({ data: source })
        : downloadSeedLabelList({ data: source }));
      if (!active.current) return;
      const url = URL.createObjectURL(
        new Blob([content], {
          type: kind === "sheet" ? "text/html;charset=utf-8" : "text/csv;charset=utf-8",
        }),
      );
      const a = document.createElement("a");
      a.href = url;
      a.download = kind === "sheet" ? "seed-labels.html" : "seed-labels.csv";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError("Could not download labels. Check your access and retry the preview.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <div className="flex flex-wrap gap-3">
        <Button disabled={!preview.isSuccess || busy} onClick={() => void download("sheet")}>
          Download printable sheet
        </Button>
        <Button
          variant="outline"
          disabled={!preview.isSuccess || busy}
          onClick={() => void download("list")}
        >
          Download scan list (CSV)
        </Button>
        <Button variant="outline" onClick={clear}>
          Clear queue
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Open the downloaded sheet in your browser and print at actual size on A4, or save as PDF.
        Check the fit on plain paper first; printer and label stock are not yet confirmed.
      </p>
      {error && <p role="alert">{error}</p>}
      {preview.isPending && <output>Checking packets…</output>}
      {preview.isError && (
        <div role="alert">
          <p>
            Labels are unavailable. Check your access or remove missing packets by clearing the
            queue.
          </p>
          <Button variant="outline" onClick={() => void preview.refetch()}>
            Retry preview
          </Button>
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {preview.isSuccess &&
          preview.data.map((label) => (
            <section key={label.packetId} className="space-y-3 rounded-lg border p-4">
              <PrintedSeedLabel label={label} />
              <Button
                variant="outline"
                onClick={() => remove(label.packetId)}
                aria-label={`Remove ${label.packetCode} from queue`}
              >
                Remove
              </Button>
            </section>
          ))}
      </div>
    </>
  );
}
