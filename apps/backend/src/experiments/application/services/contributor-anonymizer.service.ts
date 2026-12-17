import { Injectable, Logger } from "@nestjs/common";
import { createHash } from "node:crypto";

import { WellKnownColumnTypes } from "@repo/api/domains/experiment/data/experiment-data.schema";

const NO_ANNOTATIONS = "[]";

/**
 * Per-experiment anonymization policy for contributors, annotation authors,
 * and device owners before results leave the API boundary.
 */
@Injectable()
export class ContributorAnonymizerService {
  private readonly logger = new Logger(ContributorAnonymizerService.name);

  /**
   * Stable pseudonym per (experimentId, userId). 6 hex chars across a typical
   * cohort gives a vanishingly small collision probability. The SQL filter
   * path recomputes this exact form (see `buildFilterCondition`), so the two
   * implementations must stay in lockstep.
   */
  pseudonymFor(experimentId: string, userId: string): string {
    const digest = createHash("sha256")
      .update(`${experimentId}:${userId}`)
      .digest("hex")
      .slice(0, 6)
      .toUpperCase();
    return `Contributor-${digest}`;
  }

  /**
   * Rewrite every CONTRIBUTOR cell when anonymization is enabled. Pseudonymises
   * `id` and `name` (so the FE can't recover the real id via name) and clears
   * `avatar`. The author of each annotation in an ANNOTATIONS cell gets the same
   * pseudonym.
   */
  anonymizeRows(
    rows: Record<string, string | null>[],
    columns: { name: string; type_text: string }[],
    experiment: { id: string; anonymizeContributors: boolean },
  ): Record<string, string | null>[] {
    if (!experiment.anonymizeContributors) {
      return rows;
    }
    const contributorColumns = columns.filter(
      (c) => c.type_text === WellKnownColumnTypes.CONTRIBUTOR,
    );
    const annotationColumns = columns.filter(
      (c) => c.type_text === WellKnownColumnTypes.ANNOTATIONS,
    );
    const deviceColumns = columns.filter((c) => c.type_text === WellKnownColumnTypes.DEVICE);
    if (
      contributorColumns.length === 0 &&
      annotationColumns.length === 0 &&
      deviceColumns.length === 0
    ) {
      return rows;
    }

    let unreadable = 0;
    const anonymized = rows.map((row) => {
      const next = { ...row };
      for (const col of contributorColumns) {
        const v = row[col.name];
        if (v == null) {
          continue;
        }
        const parsed = JSON.parse(v) as { id?: string };
        const pseudo = this.pseudonymFor(experiment.id, parsed.id ?? "");
        next[col.name] = JSON.stringify({ id: pseudo, name: pseudo, avatar: null });
      }
      for (const col of annotationColumns) {
        const v = row[col.name];
        if (v == null) {
          continue;
        }
        const authors = this.anonymizeAuthors(v, experiment.id);
        if (authors === undefined) {
          unreadable += 1;
        }
        next[col.name] = authors ?? NO_ANNOTATIONS;
      }
      for (const col of deviceColumns) {
        const v = row[col.name];
        if (v == null) continue;
        const device = this.anonymizeDevice(v, experiment.id);
        if (device === undefined) unreadable += 1;
        next[col.name] = device ?? null;
      }
      return next;
    });

    this.warnUnreadable(experiment.id, unreadable);
    return anonymized;
  }

  /**
   * Annotations added after the measurement name their author; the phone's name none and stay as
   * they are. A cell that holds no list could hide an author anywhere, so none of it is kept.
   */
  private anonymizeAuthors(cell: string, experimentId: string): string | undefined {
    let annotations: unknown;
    try {
      annotations = JSON.parse(cell);
    } catch {
      return undefined;
    }
    if (!Array.isArray(annotations)) {
      return undefined;
    }

    return JSON.stringify(
      annotations.map((annotation: unknown) => {
        if (!this.hasAuthor(annotation)) {
          return annotation;
        }
        const pseudo = this.pseudonymFor(experimentId, annotation.createdBy);
        return { ...annotation, createdBy: pseudo, createdByName: pseudo };
      }),
    );
  }

  private hasAuthor(annotation: unknown): annotation is { createdBy: string } {
    return (
      typeof annotation === "object" &&
      annotation !== null &&
      "createdBy" in annotation &&
      typeof annotation.createdBy === "string"
    );
  }

  private anonymizeDevice(cell: string, experimentId: string): string | undefined {
    let device: unknown;
    try {
      device = JSON.parse(cell);
    } catch {
      return undefined;
    }
    if (typeof device !== "object" || device === null || Array.isArray(device)) return undefined;
    if ("owner" in device && typeof device.owner === "string") {
      return JSON.stringify({ ...device, owner: this.pseudonymFor(experimentId, device.owner) });
    }
    if ("owner" in device && device.owner !== null) return undefined;
    return cell;
  }

  /**
   * Pseudonymise contributor structs surfaced by the distinct-values filter
   * picker, at full parity with `anonymizeRows` (id + name + avatar). The
   * picker sends the struct's `id` back as the filter match value; the data
   * read recomputes the same pseudonym in SQL (see `buildFilterCondition`'s
   * `contributorPseudonymSalt` path) to match raw rows, so the real id never
   * reaches the client.
   */
  anonymizeDistinctValues(
    values: (string | number)[],
    columnType: string | undefined,
    experiment: { id: string; anonymizeContributors: boolean },
  ): (string | number)[] {
    if (!experiment.anonymizeContributors) {
      return values;
    }
    if (columnType === WellKnownColumnTypes.DEVICE) {
      let unreadable = 0;
      const anonymized = values.flatMap<string | number>((value) => {
        if (typeof value !== "string") return [value];
        const device = this.anonymizeDevice(value, experiment.id);
        if (device !== undefined) return [device];
        if (!value.trimStart().startsWith("{")) return [value];
        unreadable += 1;
        return [];
      });
      this.warnUnreadable(experiment.id, unreadable);
      return anonymized;
    }
    // A distinct annotations cell names its platform authors as a row's cell does.
    if (columnType === WellKnownColumnTypes.ANNOTATIONS) {
      let unreadable = 0;
      const anonymized = values.map((v) => {
        if (typeof v !== "string") {
          return v;
        }
        const authors = this.anonymizeAuthors(v, experiment.id);
        if (authors === undefined) {
          unreadable += 1;
        }
        return authors ?? NO_ANNOTATIONS;
      });

      this.warnUnreadable(experiment.id, unreadable);
      return anonymized;
    }
    if (columnType !== WellKnownColumnTypes.CONTRIBUTOR) {
      return values;
    }

    return values.map((v) => {
      if (typeof v !== "string") {
        return v;
      }
      const realId = (JSON.parse(v) as { id?: string }).id ?? "";
      const pseudo = this.pseudonymFor(experiment.id, realId);
      return JSON.stringify({ id: pseudo, name: pseudo, avatar: null });
    });
  }

  private warnUnreadable(experimentId: string, cells: number): void {
    if (cells === 0) {
      return;
    }

    this.logger.warn({
      msg: "Could not read some annotation or device cells in an anonymised experiment; they show none",
      operation: "anonymizeContributors",
      experimentId,
      cells,
    });
  }
}
