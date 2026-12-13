import { useRef } from "react";
import type { ComponentProps } from "react";

import { DialogContent } from "@repo/ui/components/dialog";

type ContentProps = ComponentProps<typeof DialogContent>;

// Workflows and keyboard shortcuts can open a dialog without a Radix trigger.
export function useDialogFocus({
  onOpenAutoFocus,
  onCloseAutoFocus,
}: Pick<ContentProps, "onOpenAutoFocus" | "onCloseAutoFocus"> = {}) {
  const opener = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus(event: Event) {
      opener.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      onOpenAutoFocus?.(event);
    },
    onCloseAutoFocus(event: Event) {
      onCloseAutoFocus?.(event);
      if (event.defaultPrevented) return;
      const target =
        opener.current?.isConnected && opener.current !== document.body
          ? opener.current
          : document.getElementById("equipment-content");
      if (target) {
        event.preventDefault();
        target.focus();
      }
    },
  };
}

export function LabDialogContent(props: ContentProps) {
  const focus = useDialogFocus(props);
  return <DialogContent {...props} {...focus} />;
}
