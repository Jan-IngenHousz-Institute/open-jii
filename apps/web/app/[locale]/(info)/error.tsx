"use client";

import { useEffect } from "react";
import { MaintenancePage } from "~/components/maintenance-page";
import { useReportError } from "~/hooks/useReportError";

export default function InfoError({ error }: { error: Error & { digest?: string } }) {
  useReportError(error, "info");
  useEffect(() => {
    console.error("Info page failed to render:", error);
  }, [error]);

  return <MaintenancePage />;
}
