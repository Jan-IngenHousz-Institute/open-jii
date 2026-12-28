import { z } from "zod";

const zPaper = z
  .object({
    pmcid: z
      .string()
      .regex(/^PMC\d+$/)
      .nullable(),
    doi: z.string().regex(/^10\.\d{4,}\/\S+$/),
    title: z.string().min(1),
    authors: z.array(z.string().min(1)).min(1),
    year: z.number().int().min(1900),
    licence: z.string().min(1),
    licenceUrl: z.url(),
    licenceStatedAt: z.url(),
    /** Why the library cannot read this work yet. */
    unavailable: z.string().min(1).optional(),
    /** SHA-256 of the text JII approved, as `pnpm --filter backend library:digest` prints it. */
    digest: z
      .string()
      .regex(/^[0-9a-f]{64}$/)
      .nullable(),
    decision: z.object({
      status: z.enum(["proposed", "approved", "removed"]),
      date: z.iso.date(),
      role: z.string().min(1),
    }),
  })
  .refine((paper) => (paper.pmcid === null) === (paper.unavailable !== undefined), {
    message: "A paper without a PMC id says why it is unavailable, and only such a paper does",
  })
  .refine(
    (paper) =>
      paper.decision.status !== "approved" || (paper.pmcid !== null && paper.digest !== null),
    { message: "An approved paper needs a PMC id and the digest of the approved text" },
  );

export type Paper = z.infer<typeof zPaper>;
export type ApprovedPaper = Paper & { pmcid: string; digest: string };

export function isApproved(paper: Paper): paper is ApprovedPaper {
  return paper.decision.status === "approved" && paper.pmcid !== null && paper.digest !== null;
}

/**
 * Refuses a list that is malformed, names a work twice, or lets a removed work return or vanish.
 * `removed` repeats the removed DOIs, so undoing a removal takes two edits a reviewer can see.
 */
export function checkPaperList(papers: z.input<typeof zPaper>[], removed: string[]): Paper[] {
  const parsed = z.array(zPaper).parse(papers);
  const dois = parsed.map((paper) => paper.doi.toLowerCase());
  const pmcids = parsed.flatMap((paper) => paper.pmcid ?? []);
  if (new Set(dois).size !== dois.length || new Set(pmcids).size !== pmcids.length) {
    throw new Error("The paper list names a work twice");
  }

  const final = new Set(removed.map((doi) => doi.toLowerCase()));
  for (const doi of final) {
    if (!dois.includes(doi)) throw new Error(`${doi} was removed and must stay in the list`);
  }
  for (const { doi, decision } of parsed) {
    if ((decision.status === "removed") !== final.has(doi.toLowerCase())) {
      throw new Error(`${doi} must be marked removed in the list and in the removed DOIs`);
    }
  }
  return parsed;
}
