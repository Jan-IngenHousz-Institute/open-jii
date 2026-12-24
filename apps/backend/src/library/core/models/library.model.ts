import type { LibraryCitation, libraryDocuments } from "@repo/database";

export type LibraryKind = (typeof libraryDocuments.$inferSelect)["kind"];

export interface LibrarySection {
  heading: string | null;
  anchor: string | null;
  text: string;
}

export interface LibraryDocument {
  kind: LibraryKind;
  key: string;
  title: string;
  url: string;
  citation: LibraryCitation | null;
}

export interface Passage {
  heading: string | null;
  link: string;
  text: string;
}

export interface EmbeddedPassage extends Passage {
  embedding: number[];
}

export interface StoredDocument {
  id: string;
  kind: LibraryKind;
  key: string;
  digest: string;
  embeddingModel: string;
}

/** A passage as search returns it, with what an answer needs to cite it. */
export interface FoundPassage extends Passage {
  documentId: string;
  position: number;
  kind: LibraryKind;
  title: string;
  url: string;
  citation: LibraryCitation | null;
}
