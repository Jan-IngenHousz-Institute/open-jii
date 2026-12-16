import { zRorId } from "@repo/api/domains/ror/ror-id.schema";
import { COUNTRY_CODES } from "@repo/api/domains/user/country-codes";
import type { CountryCode } from "@repo/api/domains/user/country-codes";
import type {
  OrcidImportField,
  OrcidImportNote,
  OrcidImportRecord,
} from "@repo/api/domains/user/orcid-import.schema";
import {
  PROFILE_AFFILIATION_MAX_LENGTH,
  PROFILE_INTERESTS_MAX,
  PROFILE_INTEREST_MAX_LENGTH,
  PROFILE_LINKS_MAX,
  PROFILE_LINK_LABEL_MAX_LENGTH,
  PROFILE_NAME_MAX_LENGTH,
  PROFILE_NAME_MIN_LENGTH,
  PROFILE_POSITION_MAX_LENGTH,
  zProfileLink,
} from "@repo/api/domains/user/user.schema";
import type { ProfileLink } from "@repo/api/domains/user/user.schema";

import type {
  OrcidEmploymentSummary,
  OrcidEmploymentsPayload,
  OrcidImportRead,
  OrcidPersonPayload,
} from "./records.types";

const COUNTRIES = new Set<string>(COUNTRY_CODES);
const ROR_ADDRESS_PREFIX = /^(?:https?:\/\/)?ror\.org\//i;

function text(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

function label(value: string): string {
  return value.trim().slice(0, PROFILE_LINK_LABEL_MAX_LENGTH).trim();
}

function isLinkAddress(url: string): boolean {
  return zProfileLink.shape.url.safeParse(url).success;
}

function leftOut(field: OrcidImportField, count: number): OrcidImportNote[] {
  return count > 0 ? [{ field, reason: "left_out", count }] : [];
}

/** A date part ORCID leaves out sorts earliest. */
function startKey(summary: OrcidEmploymentSummary): number[] {
  const date = summary["start-date"];
  return [date?.year, date?.month, date?.day].map((part) => {
    const n = Number.parseInt(part?.value ?? "", 10);
    return Number.isNaN(n) ? -1 : n;
  });
}

function isLater(a: number[], b: number[]): boolean {
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

/**
 * Whether an end date has passed by `today`, in UTC. A year alone runs to the end of that year,
 * and a year and month to the end of that month; an end date without a year counts as passed.
 */
function hasEnded(end: OrcidEmploymentSummary["end-date"], today: Date): boolean {
  if (!end) return false;
  const [year, month, day] = [end.year, end.month, end.day].map((part) =>
    Number.parseInt(part?.value ?? "", 10),
  );
  if (Number.isNaN(year)) return true;
  const lastDay = [
    year,
    Number.isNaN(month) ? 12 : month,
    Number.isNaN(month) || Number.isNaN(day) ? 31 : day,
  ];
  const now = [today.getUTCFullYear(), today.getUTCMonth() + 1, today.getUTCDate()];
  return isLater(now, lastDay);
}

/**
 * The entry with no end date or one that has not passed by `today`; among several the latest
 * start, then the first in ORCID's order.
 */
export function currentEmployment(
  employments: OrcidEmploymentsPayload,
  today: Date,
): OrcidEmploymentSummary | null {
  const current = (employments["affiliation-group"] ?? [])
    .flatMap((group) => group.summaries ?? [])
    .map((summary) => summary["employment-summary"])
    .filter(
      (summary): summary is OrcidEmploymentSummary =>
        !!summary && !hasEnded(summary["end-date"], today),
    );
  let chosen: OrcidEmploymentSummary | null = null;
  for (const summary of current) {
    if (!chosen || isLater(startKey(summary), startKey(chosen))) chosen = summary;
  }
  return chosen;
}

function toName(person: OrcidPersonPayload, notes: OrcidImportNote[]): OrcidImportRecord["name"] {
  const firstName = text(person.name?.["given-names"]?.value);
  const lastName = text(person.name?.["family-name"]?.value);
  if (firstName === null && lastName === null) return null;
  const fits = (part: string) =>
    part.length >= PROFILE_NAME_MIN_LENGTH && part.length <= PROFILE_NAME_MAX_LENGTH;
  if (firstName !== null && lastName !== null && fits(firstName) && fits(lastName)) {
    return { firstName, lastName };
  }
  notes.push({
    field: "name",
    reason: "incomplete_name",
    onOrcid: [firstName, lastName].filter((part) => part !== null).join(" "),
  });
  return null;
}

function bounded(
  field: OrcidImportField,
  value: string | null | undefined,
  maxLength: number,
  notes: OrcidImportNote[],
): string | null {
  const trimmed = text(value);
  if (trimmed !== null && trimmed.length > maxLength) {
    notes.push({ field, reason: "too_long", onOrcid: trimmed });
    return null;
  }
  return trimmed;
}

function toAffiliationRor(employment: OrcidEmploymentSummary): string | null {
  const organization = employment.organization?.["disambiguated-organization"];
  if (organization?.["disambiguation-source"]?.trim().toUpperCase() !== "ROR") return null;
  const id = (organization["disambiguated-organization-identifier"] ?? "")
    .trim()
    .replace(ROR_ADDRESS_PREFIX, "");
  return zRorId.safeParse(id).success ? id : null;
}

function toCountry(
  person: OrcidPersonPayload,
  employment: OrcidEmploymentSummary | null,
  notes: OrcidImportNote[],
): CountryCode | null {
  const fromAddresses = (person.addresses?.address ?? [])
    .map((address) => text(address.country?.value))
    .find((country) => country !== null);
  const code = (fromAddresses ?? text(employment?.organization?.address?.country))?.toUpperCase();
  if (code === undefined) return null;
  if (COUNTRIES.has(code)) return code as CountryCode;
  notes.push({ field: "country", reason: "unknown_country", onOrcid: code });
  return null;
}

function toLinks(person: OrcidPersonPayload, notes: OrcidImportNote[]): ProfileLink[] {
  const links: ProfileLink[] = [];
  let skipped = 0;
  for (const entry of person["researcher-urls"]?.["researcher-url"] ?? []) {
    const url = text(entry.url?.value);
    // ORCID can list one address twice, from different sources; the first label is kept.
    if (url !== null && links.some((link) => link.url === url)) continue;
    if (url === null || !isLinkAddress(url) || links.length >= PROFILE_LINKS_MAX) {
      skipped++;
      continue;
    }
    const name = label(entry["url-name"] ?? "");
    links.push({ label: name === "" ? label(new URL(url).host) : name, url });
  }
  notes.push(...leftOut("links", skipped));
  return links;
}

function toIdentifiers(person: OrcidPersonPayload, notes: OrcidImportNote[]): ProfileLink[] {
  const identifiers: ProfileLink[] = [];
  let skipped = 0;
  for (const entry of person["external-identifiers"]?.["external-identifier"] ?? []) {
    const url = text(entry["external-id-url"]?.value);
    if (url === null || !isLinkAddress(url)) {
      skipped++;
      continue;
    }
    const type = label(entry["external-id-type"] ?? "");
    identifiers.push({ label: type === "" ? label(new URL(url).host) : type, url });
  }
  notes.push(...leftOut("identifiers", skipped));
  return identifiers;
}

function toResearchInterests(person: OrcidPersonPayload, notes: OrcidImportNote[]): string[] {
  const interests: string[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const keyword of person.keywords?.keyword ?? []) {
    for (const part of (keyword.content ?? "").split(/[,;]/)) {
      const interest = part.trim();
      if (interest === "") continue;
      if (interest.length > PROFILE_INTEREST_MAX_LENGTH) {
        skipped++;
        continue;
      }
      const key = interest.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      if (interests.length >= PROFILE_INTERESTS_MAX) {
        skipped++;
        continue;
      }
      interests.push(interest);
    }
  }
  notes.push(...leftOut("researchInterests", skipped));
  return interests;
}

/**
 * Fits a public record's person and employment sections to openJII's profile rules. `today`
 * decides which employment is current.
 */
export function toOrcidImport(
  person: OrcidPersonPayload,
  employments: OrcidEmploymentsPayload,
  today: Date,
): OrcidImportRead {
  const notes: OrcidImportNote[] = [];
  const employment = currentEmployment(employments, today);

  const name = toName(person, notes);
  const position = bounded(
    "position",
    employment?.["role-title"],
    PROFILE_POSITION_MAX_LENGTH,
    notes,
  );
  const bio = text(person.biography?.content);
  const affiliation = bounded(
    "affiliation",
    employment?.organization?.name,
    PROFILE_AFFILIATION_MAX_LENGTH,
    notes,
  );
  const affiliationRor = affiliation !== null && employment ? toAffiliationRor(employment) : null;
  const country = toCountry(person, employment, notes);
  const links = toLinks(person, notes);
  const identifiers = toIdentifiers(person, notes);
  const researchInterests = toResearchInterests(person, notes);

  return {
    record: {
      name,
      position,
      bio,
      affiliation,
      affiliationRor,
      country,
      links,
      identifiers,
      researchInterests,
    },
    notes,
  };
}
