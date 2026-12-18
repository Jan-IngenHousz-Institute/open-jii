import { Controller, Inject } from "@nestjs/common";
import { oc } from "@orpc/contract";
import { Implement } from "@orpc/nest";
import { openapi } from "@orpc/openapi";
import { implement } from "@orpc/server";
import { z } from "zod";

import { basicRead } from "@repo/api/shared/basic-read";
import type { DatabaseInstance } from "@repo/database";
import { eq, experiments } from "@repo/database";

import { CanAccess } from "../../authorization/can-access.decorator";

const summary = (path: `/${string}`, declared = true) =>
  (declared ? basicRead("Read a trial title.") : oc)
    .meta(
      openapi({
        method: "GET",
        path,
        description: "An ordinary API description.",
      }),
    )
    .input(
      z
        .object({ id: z.guid() })
        .and(z.object({ page: z.coerce.number().int().positive().optional() })),
    )
    .output(z.object({ title: z.string() }));

export const spectra = {
  previewSummary: summary("/api/v1/spectra/{id}/peaks"),
  dictionary: summary("/api/v1/spectra/{id}/data/dictionary"),
  runSummary: summary("/api/v1/spectra/{id}/run-summary"),
  ordinary: summary("/api/v1/spectra/{id}/ordinary", false),
  restricted: summary("/api/v1/spectra/{id}/restricted"),
  unguarded: summary("/api/v1/spectra/{id}/unguarded"),
};

@Controller()
export class ExperimentSummaryController {
  constructor(@Inject("DATABASE") private readonly database: DatabaseInstance) {}

  @CanAccess({ resource: "experiment", action: "read" })
  @Implement(spectra.previewSummary)
  summary() {
    return implement(spectra.previewSummary).handler(({ input }) => this.title(input.id));
  }
  @CanAccess({ resource: "experiment", action: "read" })
  @Implement(spectra.dictionary)
  dictionary() {
    return implement(spectra.dictionary).handler(({ input }) => this.title(input.id));
  }
  @CanAccess({ resource: "experiment", action: "read" })
  @Implement(spectra.runSummary)
  runSummary() {
    return implement(spectra.runSummary).handler(({ input }) => this.title(input.id));
  }
  @CanAccess({ resource: "experiment", action: "read" })
  @Implement(spectra.ordinary)
  ordinary() {
    return implement(spectra.ordinary).handler(({ input }) => this.title(input.id));
  }
  @CanAccess({ resource: "experiment", action: "manage" })
  @Implement(spectra.restricted)
  restricted(): never {
    throw new Error("Unexpected control dispatch");
  }

  @Implement(spectra.unguarded)
  unguarded(): never {
    throw new Error("Unexpected unauthorised dispatch");
  }

  private async title(id: string) {
    const [row] = await this.database
      .select({ title: experiments.name })
      .from(experiments)
      .where(eq(experiments.id, id));
    return row;
  }
}
