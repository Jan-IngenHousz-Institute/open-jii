import { useEffect } from "react";

import { listenForCreateRequest } from "./create-request";
import type { DialogCreateSection } from "./create-request";

export function useCreateRequest(section: DialogCreateSection, open: () => void): void {
  useEffect(() => listenForCreateRequest(section, open), [section, open]);
}
