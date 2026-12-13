import { createServerFn } from "@tanstack/react-start";
import { database } from "../../../db/client.server";
import { ensureAdmin } from "../../identity/presentation/auth.functions";
import {
	exportNonAccountPerson,
	personExportInput,
} from "../application/use-cases/export-non-account-person/export-non-account-person.server";
export const downloadReviewedPersonData = createServerFn({ method: "POST" })
	.validator(personExportInput)
	.handler(async ({ data }) => {
		const session = await ensureAdmin();
		return exportNonAccountPerson(
			database().db,
			session.user.id,
			data.personId,
		);
	});
