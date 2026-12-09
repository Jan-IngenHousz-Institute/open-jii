import { useEffect } from "react";

const PENDING_CREATE_KEY = "openjii:pending-create";
// A request is only for the navigation it started; one that never arrived must not
// open a dialog on some later visit.
const PENDING_CREATE_TTL_MS = 10_000;

interface FormSection {
  opensInPlace: false;
  byShortcut?: false;
}

interface DialogSection {
  opensInPlace: true;
  event: string;
  byShortcut?: false;
  opensOnArrival?: false;
}

const SECTIONS = {
  experiments: { opensInPlace: false },
  protocols: { opensInPlace: false },
  macros: { opensInPlace: false },
  organizations: { opensInPlace: false },
  workbooks: { opensInPlace: true, event: "openjii:create-workbook" },
  devices: { opensInPlace: true, event: "openjii:register-device" },
  calibrations: {
    opensInPlace: true,
    event: "openjii:create-calibration",
    byShortcut: false,
    opensOnArrival: false,
  },
} as const satisfies Record<string, FormSection | DialogSection>;

export type CreateSection = keyof typeof SECTIONS;

export type DialogCreateSection = {
  [Section in CreateSection]: (typeof SECTIONS)[Section] extends DialogSection ? Section : never;
}[CreateSection];

interface CreateContext {
  locale: string;
  pathname: string;
  /** `onLeave` must run only if the navigation actually goes ahead. */
  navigate: (path: string, onLeave?: () => void) => void;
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

export function shortcutCreateSection(pathname: string): CreateSection | undefined {
  const section = sectionFromPath(pathname);
  if (!section) return undefined;
  const row: FormSection | DialogSection = SECTIONS[section];
  return row.byShortcut === false ? undefined : section;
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

  if (sectionFromPath(pathname) !== section) {
    navigate(base, () => {
      if (row.opensOnArrival === false) return;
      const pending = JSON.stringify({ section, at: Date.now() });
      withSessionStorage((storage) => storage.setItem(PENDING_CREATE_KEY, pending), undefined);
    });
    return;
  }

  window.dispatchEvent(new Event(row.event));
}

// Storage can be blocked outright (a SecurityError) or full; the in-page event still works.
function withSessionStorage<T>(access: (storage: Storage) => T, fallback: T): T {
  try {
    return access(sessionStorage);
  } catch {
    return fallback;
  }
}

function clearPendingCreate(): void {
  withSessionStorage((storage) => storage.removeItem(PENDING_CREATE_KEY), undefined);
}

function parsePendingCreate(raw: string): { section?: unknown; at?: unknown } {
  try {
    return (JSON.parse(raw) as { section?: unknown; at?: unknown } | null) ?? {};
  } catch {
    return {};
  }
}

function readPendingCreate(): { section: string } | undefined {
  const raw = withSessionStorage((storage) => storage.getItem(PENDING_CREATE_KEY), null);
  if (raw === null) return undefined;
  const pending = parsePendingCreate(raw);
  if (
    typeof pending.section === "string" &&
    typeof pending.at === "number" &&
    Date.now() - pending.at <= PENDING_CREATE_TTL_MS
  ) {
    return { section: pending.section };
  }
  clearPendingCreate();
  return undefined;
}

function listenForCreateRequest(section: DialogCreateSection, open: () => void): () => void {
  const row: DialogSection = SECTIONS[section];
  const { event } = row;
  window.addEventListener(event, open);
  const stop = () => window.removeEventListener(event, open);
  if (row.opensOnArrival === false) return stop;
  const pending = readPendingCreate();
  if (pending?.section === section) {
    clearPendingCreate();
    open();
  }
  return stop;
}

/** Opens the dialog on every request for its section, and once on arrival from another page
 * unless the section's row opts out. */
export function useCreateRequest(section: DialogCreateSection, open: () => void): void {
  useEffect(() => listenForCreateRequest(section, open), [section, open]);
}
