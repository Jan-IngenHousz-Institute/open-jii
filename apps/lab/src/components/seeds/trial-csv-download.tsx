import { useServerFn } from "@tanstack/react-start";
import { useRef, useState } from "react";

import { Button } from "@repo/ui/components/button";

import { prepareSeedTrialCsv } from "../../modules/seeds/presentation/seeds-trial-export.functions.ts";
export function SeedTrialCsvDownload({ trialId }: { trialId: string }) {
  const prepare = useServerFn(prepareSeedTrialCsv);
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  async function download() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const result = await prepare({
        data: { requestId: crypto.randomUUID(), trialId },
      });
      const bytes = Uint8Array.from(atob(result.data), (character) => character.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: "text/csv;charset=utf-8" }));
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
      setNotice({
        text: "Trial CSV prepared. Browser delivery is not confirmed; check your downloads.",
        error: false,
      });
    } catch (error) {
      setNotice({
        text: error instanceof Error ? error.message : "The trial CSV could not be prepared.",
        error: true,
      });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="space-y-2" aria-busy={busy}>
      <Button variant="outline" disabled={busy} onClick={() => void download()}>
        {busy ? "Preparing CSV…" : "Download trial CSV"}
      </Button>
      <p className="max-w-prose text-sm text-muted-foreground">
        CSV includes every confirmed sowing and harvest, including reused plots and cancellations,
        plus original and corrected observations. Dates use UTC. Maximum 20,000 rows, 2 MB text and
        4 MB download. Workbook metadata keeps its separate plot-mapping rules.
      </p>
      {notice &&
        (notice.error ? (
          <p role="alert" className="text-destructive">
            {notice.text}
          </p>
        ) : (
          <output className="block text-sm">{notice.text}</output>
        ))}
    </div>
  );
}
