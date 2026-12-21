// The three most recently edited items across the whole list are necessarily
// among the three most recently edited on their respective pages. Keep ties in
// list order so the browser can pick the same highlights across page boundaries.
export function listPreviews<T extends { updatedAt: Date }>(rows: readonly T[]) {
  return new Set(
    rows.toSorted((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()).slice(0, 3),
  );
}
