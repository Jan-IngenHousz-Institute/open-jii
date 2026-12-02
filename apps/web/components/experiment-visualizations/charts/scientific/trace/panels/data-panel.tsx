"use client";

import { Fragment } from "react";

import { Separator } from "@repo/ui/components/separator";

import type { ChartPanelProps } from "../../../types";
import { traceDataShelves } from "../shelves/data-shelves";

export function TraceDataPanel(props: ChartPanelProps) {
  return (
    <div className="space-y-6">
      {traceDataShelves.map(({ key, Component }, index) => (
        <Fragment key={key}>
          {index > 0 && <Separator />}
          <Component {...props} />
        </Fragment>
      ))}
    </div>
  );
}
