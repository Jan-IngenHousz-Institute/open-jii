import {
  importedLinks,
  splitSavedLinks,
  zOrcidImportField,
} from "@repo/api/domains/user/orcid-import.schema";
import type {
  OrcidImportField,
  OrcidImportNote,
  OrcidImportNoteReason,
  OrcidImportPreview,
} from "@repo/api/domains/user/orcid-import.schema";
import {
  PROFILE_AFFILIATION_MAX_LENGTH,
  PROFILE_POSITION_MAX_LENGTH,
  zProfileCountry,
} from "@repo/api/domains/user/user.schema";
import type { ProfileLink, UserProfileResponse } from "@repo/api/domains/user/user.schema";

const SAVED_PROFILE_KEYS = [
  "firstName",
  "lastName",
  "bio",
  "position",
  "affiliation",
  "affiliationRor",
  "country",
  "links",
  "researchInterests",
] as const satisfies readonly (keyof UserProfileResponse)[];

/** The saved profile as the dialog compares against it. */
export type SavedProfile = Pick<UserProfileResponse, (typeof SAVED_PROFILE_KEYS)[number]>;

/** Whether two saved profiles hold the same values the dialog compares. */
export function sameSavedProfile(a: SavedProfile, b: SavedProfile): boolean {
  return SAVED_PROFILE_KEYS.every((key) => JSON.stringify(a[key]) === JSON.stringify(b[key]));
}

export type RowValue =
  | { kind: "text"; text: string | null }
  | { kind: "nameParts"; firstName: string; lastName: string }
  | { kind: "affiliation"; text: string | null; rorId: string | null }
  | { kind: "country"; code: string | null }
  | { kind: "list"; items: string[] }
  | { kind: "links"; links: ProfileLink[] };

interface RecordNotePayloads {
  too_long: { max: number };
  unknown_country: { country: string };
  left_out: { count: number };
}

/** A note the record carries, under the schema's own reason; a new reason is a new kind. */
type RecordNote = {
  [R in OrcidImportNoteReason]: { kind: R } & (R extends keyof RecordNotePayloads
    ? RecordNotePayloads[R]
    : unknown);
}[OrcidImportNoteReason];

/** A note only the dialog adds. */
type DialogNote =
  | { kind: "positionHint" }
  | { kind: "identifiersAdded" }
  | { kind: "identifiersSomeFit"; labels: string[] }
  | { kind: "linksFull" }
  | { kind: "orcidLinksFull" };

export type RowNote = RecordNote | DialogNote;

/** importable: can be ticked; matches: nothing would change; blocked: nothing to import. */
export type RowState = "importable" | "matches" | "blocked";

export type OrcidImportRow = ReturnType<typeof orcidImportRows>[number];

const FIELDS = zOrcidImportField.options;

const isBlank = (text: string | null) => text === null || text.trim() === "";

function isEmptyValue(value: RowValue): boolean {
  switch (value.kind) {
    case "text":
    case "affiliation":
      return isBlank(value.text);
    case "nameParts":
      return false;
    case "country":
      return value.code === null;
    case "list":
      return value.items.length === 0;
    case "links":
      return value.links.length === 0;
  }
}

/** The links of `before` that `after` no longer holds, label and address alike. */
function droppedLinks(before: ProfileLink[], after: ProfileLink[]): ProfileLink[] {
  const left = after.map((link) => `${link.label}\n${link.url}`);
  return before.filter((link) => {
    const index = left.indexOf(`${link.label}\n${link.url}`);
    if (index === -1) return true;
    left.splice(index, 1);
    return false;
  });
}

const sameLinks = (a: ProfileLink[], b: ProfileLink[]) =>
  a.length === b.length && a.every((link, i) => link.label === b[i].label && link.url === b[i].url);

const sameList = (a: string[], b: string[]) =>
  a.length === b.length && a.every((item, i) => item === b[i]);

function noteFor(field: OrcidImportField, notes: OrcidImportNote[]): OrcidImportNote | undefined {
  return notes.find((note) => note.field === field);
}

/** What ORCID holds for a field it does not offer, as the note carries it. */
function heldValue(field: OrcidImportField, onOrcid: string): RowValue {
  if (field === "country") return { kind: "country", code: onOrcid };
  if (field === "affiliation") return { kind: "affiliation", text: onOrcid, rorId: null };
  return { kind: "text", text: onOrcid };
}

function recordNote(note: OrcidImportNote): RecordNote {
  switch (note.reason) {
    case "incomplete_name":
      return { kind: "incomplete_name" };
    case "too_long":
      return {
        kind: "too_long",
        max:
          note.field === "position" ? PROFILE_POSITION_MAX_LENGTH : PROFILE_AFFILIATION_MAX_LENGTH,
      };
    case "unknown_country":
      return { kind: "unknown_country", country: note.onOrcid ?? "" };
    case "left_out":
      return { kind: "left_out", count: note.count ?? 0 };
  }
}

/** A note that leaves nothing to import, so the row cannot be ticked. */
function isBlocking(note: RecordNote): boolean {
  return (
    note.kind === "incomplete_name" || note.kind === "too_long" || note.kind === "unknown_country"
  );
}

/** What one field compares: the two sides, and what ticking its row would do. */
interface FieldComparison {
  current: RowValue;
  fromOrcid: RowValue;
  matches: boolean;
  /** Whether a ticked row would write over nothing, so the row may start ticked. */
  replacesNothing: boolean;
  /** Entries of a saved list that a ticked row would drop. */
  removes?: string[];
  /** Notes only this field adds. */
  notes?: RowNote[];
  /** Entries ORCID offers that a ticked row would still not write, for lack of room. */
  notWritten?: number;
  /** Nothing ORCID offers fits, so the row cannot be ticked. */
  noRoom?: boolean;
}

interface FieldContext {
  saved: SavedProfile;
  record: OrcidImportPreview["record"];
  linksTicked: boolean;
}

function compareName({ saved, record }: FieldContext): FieldComparison {
  const savedName = `${saved.firstName} ${saved.lastName}`.trim();
  const orcidName = record.name ? `${record.name.firstName} ${record.name.lastName}` : null;
  const matches =
    record.name !== null &&
    record.name.firstName === saved.firstName &&
    record.name.lastName === saved.lastName;
  // The same full name split differently would look unchanged, so each side shows its parts.
  const splitDifferently = record.name !== null && !matches && orcidName === savedName;
  return {
    current: splitDifferently
      ? { kind: "nameParts", firstName: saved.firstName, lastName: saved.lastName }
      : { kind: "text", text: savedName },
    fromOrcid:
      splitDifferently && record.name
        ? { kind: "nameParts", ...record.name }
        : { kind: "text", text: orcidName },
    matches,
    replacesNothing: savedName === "",
  };
}

function compareText(field: "position" | "bio", { saved, record }: FieldContext): FieldComparison {
  return {
    current: { kind: "text", text: saved[field] },
    fromOrcid: { kind: "text", text: record[field] },
    matches: record[field] !== null && record[field] === saved[field],
    replacesNothing: isBlank(saved[field]),
    notes: field === "position" ? [{ kind: "positionHint" }] : [],
  };
}

function compareAffiliation({ saved, record }: FieldContext): FieldComparison {
  return {
    current: { kind: "affiliation", text: saved.affiliation, rorId: saved.affiliationRor },
    fromOrcid: { kind: "affiliation", text: record.affiliation, rorId: record.affiliationRor },
    matches:
      record.affiliation !== null &&
      record.affiliation === saved.affiliation &&
      record.affiliationRor === saved.affiliationRor,
    replacesNothing: isBlank(saved.affiliation),
  };
}

function compareCountry({ saved, record }: FieldContext): FieldComparison {
  // A stored code that is no longer on the list reads as no country, as on General.
  const savedCountry = zProfileCountry.safeParse(saved.country).data ?? null;
  return {
    current: { kind: "country", code: savedCountry },
    fromOrcid: { kind: "country", code: record.country },
    matches: record.country !== null && record.country === savedCountry,
    replacesNothing: savedCountry === null,
  };
}

function compareLinks({ saved, record }: FieldContext): FieldComparison {
  // Links governs only the saved links that are not one of the record's identifiers.
  const { own } = splitSavedLinks(saved.links, record.identifiers);
  const written = importedLinks(saved.links, record, { links: true, identifiers: false });
  const writtenUrls = new Set(written.map((link) => link.url));
  const removes = droppedLinks(saved.links, written).map((link) => link.label);
  return {
    current: { kind: "links", links: own },
    fromOrcid: { kind: "links", links: record.links },
    matches: sameLinks(written, saved.links),
    // Ticked on opening when what it writes keeps every saved link.
    replacesNothing: removes.length === 0,
    removes,
    notWritten: record.links.filter((link) => !writtenUrls.has(link.url)).length,
  };
}

/** Other identifiers only adds, judged against the links the current ticks write. */
function compareIdentifiers({ saved, record, linksTicked }: FieldContext): FieldComparison {
  const { identifierLinks } = splitSavedLinks(saved.links, record.identifiers);
  const without = importedLinks(saved.links, record, { links: linksTicked, identifiers: false });
  const withIdentifiers = importedLinks(saved.links, record, {
    links: linksTicked,
    identifiers: true,
  });
  const present = new Set(without.map((link) => link.url));
  const missing = new Set(
    record.identifiers.map((identifier) => identifier.url).filter((url) => !present.has(url)),
  );
  const added = withIdentifiers.filter((link) => !present.has(link.url));
  const matches = record.identifiers.length > 0 && missing.size === 0;
  const comparison: FieldComparison = {
    current: { kind: "links", links: identifierLinks },
    fromOrcid: { kind: "links", links: record.identifiers },
    matches,
    replacesNothing: true,
  };
  if (matches || record.identifiers.length === 0) return comparison;
  if (added.length === 0) {
    // ORCID's websites among the links the current ticks write fill the places.
    const websitesWritten = without.some((link) => record.links.includes(link));
    return {
      ...comparison,
      noRoom: true,
      notes: [websitesWritten ? { kind: "orcidLinksFull" } : { kind: "linksFull" }],
    };
  }
  return {
    ...comparison,
    notes: [
      added.length < missing.size
        ? { kind: "identifiersSomeFit", labels: added.map((link) => link.label) }
        : { kind: "identifiersAdded" },
    ],
  };
}

function compareResearchInterests({ saved, record }: FieldContext): FieldComparison {
  const kept = new Set(record.researchInterests.map((interest) => interest.toLowerCase()));
  return {
    current: { kind: "list", items: saved.researchInterests },
    fromOrcid: { kind: "list", items: record.researchInterests },
    matches: sameList(record.researchInterests, saved.researchInterests),
    replacesNothing: saved.researchInterests.length === 0,
    removes: saved.researchInterests.filter((interest) => !kept.has(interest.toLowerCase())),
  };
}

const COMPARE: Record<OrcidImportField, (context: FieldContext) => FieldComparison> = {
  name: compareName,
  position: (context) => compareText("position", context),
  bio: (context) => compareText("bio", context),
  affiliation: compareAffiliation,
  country: compareCountry,
  links: compareLinks,
  identifiers: compareIdentifiers,
  researchInterests: compareResearchInterests,
};

/**
 * The dialog's rows, in the profile's order, from the saved profile and what ORCID offers.
 * `linksTicked` decides the base the identifiers are added to: ORCID's links while the Links
 * row is ticked, the saved ones otherwise.
 */
export function orcidImportRows(
  saved: SavedProfile,
  preview: OrcidImportPreview,
  linksTicked: boolean,
) {
  const { record, notes } = preview;

  return FIELDS.flatMap((field) => {
    const note = noteFor(field, notes);
    const mapped = note ? recordNote(note) : null;
    const blocking = mapped && isBlocking(mapped) ? mapped : null;
    const comparison = COMPARE[field]({ saved, record, linksTicked });
    const offered = !isEmptyValue(comparison.fromOrcid);
    if (!offered && !note) return [];

    const notWritten =
      (mapped?.kind === "left_out" ? mapped.count : 0) + (comparison.notWritten ?? 0);
    const leftOut: RowNote[] = notWritten > 0 ? [{ kind: "left_out", count: notWritten }] : [];
    const state: RowState =
      blocking || !offered || comparison.noRoom
        ? "blocked"
        : comparison.matches
          ? "matches"
          : "importable";

    return [
      {
        field,
        current: comparison.current,
        fromOrcid:
          blocking && note?.onOrcid !== undefined
            ? heldValue(field, note.onOrcid)
            : comparison.fromOrcid,
        state,
        // Why the row cannot be ticked, or what ticking it does; shown beneath the ORCID value.
        notes:
          state === "matches"
            ? leftOut
            : blocking
              ? [blocking]
              : [...(comparison.notes ?? []), ...leftOut],
        // Entries of a saved list that a ticked row would drop.
        removes: state === "importable" ? (comparison.removes ?? []) : [],
        // Ticked on opening only where it writes over nothing.
        isTickedByDefault: state === "importable" && comparison.replacesNothing,
      },
    ];
  });
}

/** Whether the record offers nothing worth a table: only a name, or nothing at all. */
export function isNothingPublic(preview: OrcidImportPreview): boolean {
  const { record, notes } = preview;
  return (
    record.position === null &&
    record.bio === null &&
    record.affiliation === null &&
    record.country === null &&
    record.links.length === 0 &&
    record.identifiers.length === 0 &&
    record.researchInterests.length === 0 &&
    notes.every((note) => note.field === "name")
  );
}
