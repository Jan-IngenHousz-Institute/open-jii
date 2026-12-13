import { createFileRoute, ErrorComponent, Link } from "@tanstack/react-router";
import type { ErrorComponentProps } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { setResponseStatus } from "@tanstack/react-start/server";

import { isAdministrationRefusal } from "../../modules/identity/core/rules/administration-messages.ts";
import { requireRole } from "../../modules/identity/core/rules/auth-policy.ts";
import { getAdministration } from "../../modules/identity/presentation/auth.functions.ts";

const refuseAdminPage = createIsomorphicFn().server(() => {
  // Router renders errors with 500 by default; Start reconciles this explicit
  // request status onto the rendered response. Client navigation needs no HTTP status.
  setResponseStatus(403);
});
const refusal = "Administrators only";

export function requireAdministrator(role: string | null | undefined) {
  try {
    requireRole(role, "admin");
  } catch {
    refuseAdminPage();
    throw new Error(refusal);
  }
}

// The saved role also needs live JII membership; refuse before any admin loader.
export function requireProvedAdministration(result: {
  administration: boolean;
  message: string | null;
}) {
  if (result.administration) return;
  refuseAdminPage();
  throw new Error(result.message ?? refusal);
}

export const Route = createFileRoute("/_protected/admin")({
  beforeLoad: async ({ context }) => {
    requireAdministrator(context.session.user.role);
    requireProvedAdministration(await getAdministration());
  },
  errorComponent: AdminError,
});

function AdminError(props: ErrorComponentProps) {
  if (!(props.error instanceof Error)) return <ErrorComponent {...props} />;
  if (isAdministrationRefusal(props.error.message))
    return (
      <main className="space-y-4">
        <h1 className="text-2xl font-semibold">Administration unavailable</h1>
        <p>{props.error.message}</p>
        <Link to="/account" className="underline">
          Open your account
        </Link>
      </main>
    );
  if (props.error.message !== refusal) return <ErrorComponent {...props} />;
  return (
    <main className="space-y-4">
      <h1 className="text-2xl font-semibold">Administrators only</h1>
      <p>You do not have permission to access this page.</p>
      <Link to="/dashboard" className="underline">
        Return home
      </Link>
    </main>
  );
}
