import {
  OPEN_CALIBRATION_CREATE_EVENT,
  OPEN_DEVICE_REGISTER_EVENT,
  OPEN_WORKBOOK_CREATE_EVENT,
} from "@/components/navigation/site-header/platform-header-events";

const PENDING_CREATE_KEY = "openjii:pending-create";

export type CreateSection =
  | "experiments"
  | "protocols"
  | "macros"
  | "organizations"
  | "workbooks"
  | "devices"
  | "calibrations";

type DialogSection = "workbooks" | "devices" | "calibrations";

export function sectionFromPath(pathname: string): string | undefined {
  const segments = pathname.split("/").filter(Boolean);
  const platformIndex = segments.indexOf("platform");
  return platformIndex < 0 ? undefined : segments[platformIndex + 1];
}

export function runCreateAction(
  section: CreateSection,
  locale: string,
  pathname: string,
  navigate: (path: string) => void,
): void {
  const base = `/${locale}/platform/${section}`;
  if (
    section === "experiments" ||
    section === "protocols" ||
    section === "macros" ||
    section === "organizations"
  ) {
    if (pathname !== `${base}/new`) navigate(`${base}/new`);
    return;
  }

  if (sectionFromPath(pathname) !== section || (section === "calibrations" && pathname !== base)) {
    sessionStorage.setItem(PENDING_CREATE_KEY, section);
    navigate(base);
    return;
  }

  const event = {
    workbooks: OPEN_WORKBOOK_CREATE_EVENT,
    devices: OPEN_DEVICE_REGISTER_EVENT,
    calibrations: OPEN_CALIBRATION_CREATE_EVENT,
  }[section];
  window.dispatchEvent(new Event(event));
}

export function consumeCreateOnArrival(section: DialogSection): void {
  if (sessionStorage.getItem(PENDING_CREATE_KEY) !== section) return;
  sessionStorage.removeItem(PENDING_CREATE_KEY);
  const event = {
    workbooks: OPEN_WORKBOOK_CREATE_EVENT,
    devices: OPEN_DEVICE_REGISTER_EVENT,
    calibrations: OPEN_CALIBRATION_CREATE_EVENT,
  }[section];
  window.dispatchEvent(new Event(event));
}
