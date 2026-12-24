export const IOT_DEVICE_TABLE_COLUMN_CLASS = {
  name: "w-auto",
  status: "hidden w-48 sm:table-cell",
  type: "hidden w-28 md:table-cell",
  serial: "hidden w-36 xl:table-cell",
  lastSeen: "hidden w-32 lg:table-cell",
  organization: "hidden w-36 xl:table-cell",
  actions: "w-12",
} as const;

/** Beside an organization column at xl, the name would have no room left. */
export function createdColumnClass(showOrganization: boolean): string {
  return showOrganization ? "hidden w-32 2xl:table-cell" : "hidden w-32 xl:table-cell";
}
