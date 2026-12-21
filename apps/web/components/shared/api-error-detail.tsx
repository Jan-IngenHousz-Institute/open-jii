import type { ApiErrorText } from "@/util/apiError";

import { cva } from "@repo/ui/lib/utils";

const detailVariants = cva("mt-1 block", {
  variants: { kind: { reason: "", message: "font-mono text-xs" } },
});

/** A sentence written for a reason code reads as text; a raw server message keeps a log line's look. */
export function ApiErrorDetail({ error }: { error: ApiErrorText }) {
  return <span className={detailVariants({ kind: error.kind })}>{error.text}</span>;
}
