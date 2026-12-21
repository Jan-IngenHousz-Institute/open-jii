import { getOpenAPIMeta } from "@orpc/openapi";
import { expect, it } from "vitest";

import { contract } from "../contract.ts";
import { isPublished, isQuery } from "./publication.ts";

it("treats both measurement reads as queries and starting an export as a change", () => {
  const { getExperimentData, queryExperimentData, initiateExport } = contract.experiments;
  expect(isQuery(getExperimentData)).toBe(true);
  expect(getOpenAPIMeta(queryExperimentData)?.method).toBe("POST");
  expect(isQuery(queryExperimentData)).toBe(true);
  expect(getOpenAPIMeta(initiateExport)?.method).toBe("POST");
  expect(isQuery(initiateExport)).toBe(false);
});

it("distinguishes a published query outside basic reads from a browser-only query", () => {
  const { listExports } = contract.experiments;
  const { listAgentWrites } = contract.agentChanges;
  expect(isQuery(listExports)).toBe(true);
  expect(isPublished(listExports)).toBe(true);
  expect(isQuery(listAgentWrites)).toBe(true);
  expect(isPublished(listAgentWrites)).toBe(false);
});
