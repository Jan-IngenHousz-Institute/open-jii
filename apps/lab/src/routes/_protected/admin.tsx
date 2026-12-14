import { createFileRoute, Link, Outlet } from "@tanstack/react-router";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { setResponseStatus } from "@tanstack/react-start/server";

import { PageError, PageState } from "../../components/page-state.tsx";
import { adminRefusal } from "../../lib/page-errors.ts";
import { isAdministrationRefusal } from "../../modules/identity/core/rules/administration-messages.ts";
import { requireRole } from "../../modules/identity/core/rules/auth-policy.ts";
import { getAdministration } from "../../modules/identity/presentation/auth.functions.ts";

const refuseAdminPage = createIsomorphicFn().server(() => {
  // Router renders errors with 500 by default; Start reconciles this explicit
  // request status onto the rendered response. Client navigation needs no HTTP status.
  setResponseStatus(403);
});

export function requireAdministrator(role: string | null | undefined) {
  try {
    requireRole(role, "admin");
  } catch {
    refuseAdminPage();
    throw new Error(adminRefusal);
  }
}

// The saved role also needs live JII membership; refuse before any admin loader.
export function requireProvedAdministration(result: {
  administration: boolean;
  message: string | null;
}) {
  if (result.administration) return;
  refuseAdminPage();
  throw new Error(result.message ?? adminRefusal);
}

export const Route = createFileRoute("/_protected/admin")({
  beforeLoad: async ({ context }) => {
    requireAdministrator(context.session.user.role);
    requireProvedAdministration(await getAdministration());
  },
  component: () => (
    <div className="ph-no-capture contents">
      <Outlet />
    </div>
  ),
  errorComponent: (props) => (
    <div className="ph-no-capture contents">
      <AdminError {...props} />
    </div>
  ),
});

function AdminError({ error }: ErrorComponentProps) {
  if (!(error instanceof Error)) return <PageError />;
  if (isAdministrationRefusal(error.message))
    return (
      <PageState title="Administration unavailable" description={error.message}>
        <Link to="/account" className="underline">
          Open your account
        </Link>
      </PageState>
    );
  if (error.message !== adminRefusal) return <PageError />;
  return (
    <PageState title={adminRefusal} description="You do not have permission to access this page.">
      <Link to="/dashboard" className="underline">
        Return home
      </Link>
    </PageState>
  );
}
