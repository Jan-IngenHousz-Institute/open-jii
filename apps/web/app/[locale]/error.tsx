"use client";

import { useEffect } from "react";
import { MaintenancePage } from "~/components/maintenance-page";
import { useReportError } from "~/hooks/useReportError";

export default function LocaleError({ error }: { error: Error & { digest?: string } }) {
  useReportError(error, "locale");
  useEffect(() => {
    console.error("Public page failed to render:", error);
  }, [error]);

  return (
    <main id="main-content" tabIndex={-1}>
      <MaintenancePage />
    </main>
  );
}
