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
  PROFILE_LINKS_MAX,
  PROFILE_POSITION_MAX_LENGTH,
  zProfileCountry,
} from "@repo/api/domains/user/user.schema";
import type { ProfileLink, UserProfileResponse } from "@repo/api/domains/user/user.schema";

/** The saved profile as the dialog compares against it. */
export type SavedProfile = Pick<
  UserProfileResponse,
  | "firstName"
  | "lastName"
  | "bio"
  | "position"
  | "affiliation"
  | "affiliationRor"
  | "country"
  | "links"
  | "researchInterests"
>;

export type RowValue =
  | { kind: "text"; text: string | null }
  | { kind: "affiliation"; text: string | null; rorId: string | null }
  | { kind: "country"; code: string | null }
  | { kind: "list"; items: string[] };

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
    case "country":
      return value.code === null;
    case "list":
      return value.items.length === 0;
  }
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
    const leftOut: RowNote[] = mapped?.kind === "left_out" && mapped.count > 0 ? [mapped] : [];
    let current: RowValue;
    let fromOrcid: RowValue;
    let matches = false;
    let removes: string[] = [];
    let extra: RowNote[] = [];
    let blockedByRoom = false;

    switch (field) {
      case "name":
        current = { kind: "text", text: `${saved.firstName} ${saved.lastName}`.trim() };
        fromOrcid = {
          kind: "text",
          text: record.name ? `${record.name.firstName} ${record.name.lastName}` : null,
        };
        matches =
          record.name !== null &&
          record.name.firstName === saved.firstName &&
          record.name.lastName === saved.lastName;
        break;
      case "position":
      case "bio":
        current = { kind: "text", text: saved[field] };
        fromOrcid = { kind: "text", text: record[field] };
        matches = record[field] !== null && record[field] === saved[field];
        if (field === "position") extra = [{ kind: "positionHint" }];
        break;
      case "affiliation":
        current = { kind: "affiliation", text: saved.affiliation, rorId: saved.affiliationRor };
        fromOrcid = { kind: "affiliation", text: record.affiliation, rorId: record.affiliationRor };
        matches =
          record.affiliation !== null &&
          record.affiliation === saved.affiliation &&
          record.affiliationRor === saved.affiliationRor;
        break;
      case "country": {
        // A stored code that is no longer on the list reads as no country, as on General.
        const savedCountry = zProfileCountry.safeParse(saved.country).data ?? null;
        current = { kind: "country", code: savedCountry };
        fromOrcid = { kind: "country", code: record.country };
        matches = record.country !== null && record.country === savedCountry;
        break;
      }
      case "links": {
        // Links governs only the saved links that are not one of the record's identifiers.
        const { own } = splitSavedLinks(saved.links, record.identifiers);
        current = { kind: "list", items: own.map((link) => link.label) };
        fromOrcid = { kind: "list", items: record.links.map((link) => link.label) };
        matches = sameLinks(record.links, own);
        const kept = new Set(record.links.map((link) => link.url));
        removes = own.filter((link) => !kept.has(link.url)).map((link) => link.label);
        break;
      }
      case "identifiers": {
        const { identifierLinks } = splitSavedLinks(saved.links, record.identifiers);
        current = { kind: "list", items: identifierLinks.map((link) => link.label) };
        fromOrcid = {
          kind: "list",
          items: record.identifiers.map((identifier) => identifier.label),
        };
        const without = importedLinks(saved.links, record, {
          links: linksTicked,
          identifiers: false,
        });
        const withIdentifiers = importedLinks(saved.links, record, {
          links: linksTicked,
          identifiers: true,
        });
        const present = new Set(without.map((link) => link.url));
        const missing = new Set(
          record.identifiers.map((identifier) => identifier.url).filter((url) => !present.has(url)),
        );
        const added = withIdentifiers.filter((link) => !present.has(link.url));
        matches = record.identifiers.length > 0 && missing.size === 0;
        if (!matches && record.identifiers.length > 0) {
          if (added.length === 0) {
            blockedByRoom = true;
            extra = [
              linksTicked && record.links.length >= PROFILE_LINKS_MAX
                ? { kind: "orcidLinksFull" }
                : { kind: "linksFull" },
            ];
          } else if (added.length < missing.size) {
            extra = [{ kind: "identifiersSomeFit", labels: added.map((link) => link.label) }];
          } else {
            extra = [{ kind: "identifiersAdded" }];
          }
        }
        break;
      }
      case "researchInterests": {
        current = { kind: "list", items: saved.researchInterests };
        fromOrcid = { kind: "list", items: record.researchInterests };
        matches = sameList(record.researchInterests, saved.researchInterests);
        const kept = new Set(record.researchInterests.map((interest) => interest.toLowerCase()));
        removes = saved.researchInterests.filter((interest) => !kept.has(interest.toLowerCase()));
        break;
      }
    }

    const offered = !isEmptyValue(fromOrcid);
    if (!offered && !note) return [];

    if (blocking && note?.onOrcid !== undefined) fromOrcid = heldValue(field, note.onOrcid);
    const state: RowState =
      blocking || !offered || blockedByRoom ? "blocked" : matches ? "matches" : "importable";
    const rowNotes: RowNote[] = blocking ? [blocking] : [...extra, ...leftOut];

    return [
      {
        field,
        current,
        fromOrcid,
        state,
        // Why the row cannot be ticked, or what ticking it does; shown beneath the ORCID value.
        notes: state === "matches" ? leftOut : rowNotes,
        // Entries of a saved list that a ticked row would drop.
        removes: state === "importable" ? removes : [],
        // Ticked on opening only where it replaces nothing; Other identifiers only adds.
        isTickedByDefault:
          state === "importable" && (field === "identifiers" || isEmptyValue(current)),
      },
    ];
  });
}

/**
 * The rows ticked on opening. Links decides the identifiers' base, so its own default is
 * settled first and the identifiers row is judged against it.
 */
export function defaultTicks(saved: SavedProfile, preview: OrcidImportPreview): OrcidImportField[] {
  const linksTicked = orcidImportRows(saved, preview, false).some(
    (row) => row.field === "links" && row.isTickedByDefault,
  );
  return orcidImportRows(saved, preview, linksTicked)
    .filter((row) => row.isTickedByDefault)
    .map((row) => row.field);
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
