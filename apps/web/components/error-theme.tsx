"use client";

import { lazy, Suspense, useEffect, useState } from "react";
import type { ReactNode } from "react";

import { MaintenancePage } from "./maintenance-page";
import type { NotFoundProps } from "./public-not-found";
import { PublicSite } from "./public-site/public-site";

export function useErrorTheme() {
  const [launched, setLaunched] = useState(false);
  useEffect(() => {
    const [, locale = "", section] = window.location.pathname.split("/");
    if (locale === "platform" || section === "platform") return;
    const controller = new AbortController();
    void fetch(`/api/error-theme?locale=${encodeURIComponent(locale)}`, {
      signal: controller.signal,
      referrerPolicy: "no-referrer",
    })
      .then(async (response) => {
        if (response.ok && (await response.json()) === true) setLaunched(true);
      })
      .catch(() => {
        // Keep the existing fallback even if the server itself is unavailable.
      });
    return () => controller.abort();
  }, []);
  return launched;
}

// The root boundary is present on every route, even on the platform.
const PublicNotFound = lazy(() => import("./public-not-found"));
export function NotFoundTheme({ fallback, ...props }: NotFoundProps & { fallback: ReactNode }) {
  if (!useErrorTheme()) return fallback;
  return (
    <Suspense fallback={fallback}>
      <PublicNotFound {...props} />
    </Suspense>
  );
}

export function LocaleMaintenance() {
  const launched = useErrorTheme();
  return launched ? (
    <PublicSite>
      <main className="min-h-svh">
        <MaintenancePage launched />
      </main>
    </PublicSite>
  ) : (
    <MaintenancePage />
  );
}
