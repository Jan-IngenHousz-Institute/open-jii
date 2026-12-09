import { WorkbookCreateDialog } from "@/components/workbook-overview/workbook-create-dialog";
import type { ReactNode } from "react";

export default function WorkbooksLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <WorkbookCreateDialog />
    </>
  );
}
