import type { LibraryDocument } from "../models/library.model";
import { versionOf } from "../passages";
import type { ApprovedPaper } from "./paper-list.schema";

/**
 * What the library stores for an approved paper. The digest covers the entry and the digest of the
 * approved text, so a stored copy with any other digest is not the paper JII approved.
 */
export function paperDocument(paper: ApprovedPaper): { document: LibraryDocument; digest: string } {
  const { pmcid, title, authors, year, doi, licence, licenceUrl } = paper;
  const document: LibraryDocument = {
    kind: "paper",
    key: pmcid,
    title,
    url: `https://doi.org/${doi}`,
    citation: { authors, year, doi, licence, licenceUrl },
  };
  return { document, digest: versionOf([document, paper.digest]) };
}
