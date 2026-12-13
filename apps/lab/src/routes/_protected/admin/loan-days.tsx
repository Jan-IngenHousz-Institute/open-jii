import { createFileRoute } from "@tanstack/react-router";
import { LoanDaysExport } from "../../../components/loan-days-export";
import { ensureAdmin } from "../../../modules/identity/presentation/auth.functions";

export const Route = createFileRoute("/_protected/admin/loan-days")({
	beforeLoad: () => ensureAdmin(),
	component: LoanDaysExport,
});
