import type { OrganizationType } from "@repo/api/domains/organization/organization.schema";
import type { RorOrganization } from "@repo/api/domains/ror/ror.schema";

import type { RorRecordPayload } from "./organizations.types";

/** In order of preference: a record with several of these takes the first. */
const ROR_TYPE_TO_ORGANIZATION_TYPE: [string, OrganizationType][] = [
  ["education", "university"],
  ["facility", "research_institute"],
  ["government", "government_agency"],
  ["company", "private_company"],
  ["nonprofit", "non_profit"],
];

// The organizations.website column is varchar(255).
const MAX_WEBSITE_LENGTH = 255;

export function toRorOrganization(record: RorRecordPayload): RorOrganization {
  const rorId = record.id.split("/").filter(Boolean).pop() ?? record.id;
  const location = toLocation(record);

  return {
    rorId,
    name: toName(record) ?? rorId,
    location,
    fill: {
      type: toOrganizationType(record.types ?? []),
      location,
      website: toWebsite(record),
    },
  };
}

function toName(record: RorRecordPayload): string | undefined {
  const names = (record.names ?? []).filter((name) => name.value);
  const name =
    names.find((entry) => entry.types?.includes("ror_display")) ??
    names.find((entry) => entry.types?.includes("label")) ??
    names.at(0);
  return name?.value;
}

function toLocation(record: RorRecordPayload): string | null {
  const details = record.locations?.[0]?.geonames_details;
  const parts = [details?.name, details?.country_name].filter((part): part is string =>
    Boolean(part),
  );
  return parts.length > 0 ? parts.join(", ") : null;
}

function toOrganizationType(types: string[]): OrganizationType | null {
  return ROR_TYPE_TO_ORGANIZATION_TYPE.find(([rorType]) => types.includes(rorType))?.[1] ?? null;
}

function toWebsite(record: RorRecordPayload): string | null {
  const value = record.links?.find((link) => link.type === "website")?.value;
  if (!value || value.length > MAX_WEBSITE_LENGTH) {
    return null;
  }

  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}
