import { useEffect } from "react";

const PENDING_CREATE_KEY = "openjii:pending-create";

interface FormSection {
  opensInPlace: false;
}

interface DialogSection {
  opensInPlace: true;
  event: string;
  listPageOnly: boolean;
}

const SECTIONS = {
  experiments: { opensInPlace: false },
  protocols: { opensInPlace: false },
  macros: { opensInPlace: false },
  organizations: { opensInPlace: false },
  workbooks: { opensInPlace: true, event: "openjii:create-workbook", listPageOnly: false },
  devices: { opensInPlace: true, event: "openjii:register-device", listPageOnly: false },
  calibrations: { opensInPlace: true, event: "openjii:create-calibration", listPageOnly: true },
} as const satisfies Record<string, FormSection | DialogSection>;

export type CreateSection = keyof typeof SECTIONS;

export type DialogCreateSection = {
  [Section in CreateSection]: (typeof SECTIONS)[Section] extends DialogSection ? Section : never;
}[CreateSection];

interface CreateContext {
  locale: string;
  pathname: string;
  navigate: (path: string) => void;
}

function isCreateSection(segment: string | undefined): segment is CreateSection {
  return segment !== undefined && Object.hasOwn(SECTIONS, segment);
}

export function sectionFromPath(pathname: string): CreateSection | undefined {
  const segments = pathname.split("/").filter(Boolean);
  const platformIndex = segments.indexOf("platform");
  const segment = platformIndex < 0 ? undefined : segments[platformIndex + 1];
  return isCreateSection(segment) ? segment : undefined;
}

export function requestCreate(
  section: CreateSection,
  { locale, pathname, navigate }: CreateContext,
): void {
  const base = `/${locale}/platform/${section}`;
  const row: FormSection | DialogSection = SECTIONS[section];
  if (!row.opensInPlace) {
    if (pathname !== `${base}/new`) navigate(`${base}/new`);
    return;
  }

  if (sectionFromPath(pathname) !== section || (row.listPageOnly && pathname !== base)) {
    sessionStorage.setItem(PENDING_CREATE_KEY, section);
    navigate(base);
    return;
  }

  window.dispatchEvent(new Event(row.event));
}

function listenForCreateRequest(section: DialogCreateSection, open: () => void): () => void {
  const { event } = SECTIONS[section];
  window.addEventListener(event, open);
  if (sessionStorage.getItem(PENDING_CREATE_KEY) === section) {
    sessionStorage.removeItem(PENDING_CREATE_KEY);
    open();
  }
  return () => window.removeEventListener(event, open);
}

/** Opens the dialog on every request for its section, and once on arrival from another page. */
export function useCreateRequest(section: DialogCreateSection, open: () => void): void {
  useEffect(() => listenForCreateRequest(section, open), [section, open]);
}
