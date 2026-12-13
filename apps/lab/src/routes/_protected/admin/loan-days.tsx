import { createFileRoute } from "@tanstack/react-router";

import { LoanDaysExport } from "../../../components/loan-days-export.tsx";
import { ensureAdmin } from "../../../modules/identity/presentation/auth.functions.ts";

export const Route = createFileRoute("/_protected/admin/loan-days")({
  beforeLoad: () => ensureAdmin(),
  component: LoanDaysExport,
});
