import React, { useCallback, useState } from "react";
import { JoinCodeEntrySheet } from "~/features/experiments/components/join-code-entry-sheet";

/**
 * The sheet is private to this feature and the discover hub that fronts it is
 * not, so the presentable pair crosses the boundary instead of the component.
 */
export function useJoinCodeEntrySheet() {
  const [isOpen, setIsOpen] = useState(false);

  const open = useCallback(() => setIsOpen(true), []);
  const close = useCallback(() => setIsOpen(false), []);

  return { open, sheet: <JoinCodeEntrySheet visible={isOpen} onClose={close} /> };
}
