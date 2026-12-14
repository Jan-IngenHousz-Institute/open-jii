import { Link, useMatch } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Button } from "@repo/ui/components/button";
import { EmptyState } from "@repo/ui/components/empty-state";

import { PublicLayout } from "./public-layout.tsx";

export function PageState({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-12">
      <EmptyState
        size="page"
        title={
          <span role="heading" aria-level={1}>
            {title}
          </span>
        }
        description={description}
        action={<div className="flex flex-wrap justify-center gap-3">{children}</div>}
      />
    </main>
  );
}

export function PageNotFound() {
  return (
    <PublicLayout>
      <PageState title="Page not found" description="Check the address or return to openJII Lab.">
        <Button asChild>
          <Link to="/">Return home</Link>
        </Button>
      </PageState>
    </PublicLayout>
  );
}

export function PageError() {
  const layout = useMatch({ from: "/_protected", shouldThrow: false });
  const page = (
    <PageState title="Unable to load this page" description="Try again or return to openJII Lab.">
      <Button onClick={() => window.location.reload()}>Retry</Button>
      <Button asChild variant="outline">
        <Link to="/">Return home</Link>
      </Button>
    </PageState>
  );
  return layout?.status === "success" ? page : <PublicLayout>{page}</PublicLayout>;
}
