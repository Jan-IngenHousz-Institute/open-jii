export function experimentPath(id: string, archived = false): string {
  return `/platform/${archived ? "experiments-archive" : "experiments"}/${id}`;
}
