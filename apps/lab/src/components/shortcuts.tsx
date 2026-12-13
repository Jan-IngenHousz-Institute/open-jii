import {
  formatForDisplay,
  HotkeysProvider,
  useHotkey,
  useHotkeyRegistrations,
} from "@tanstack/react-hotkeys";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import type { ReactNode } from "react";

import { Button } from "@repo/ui/components/button";
import { Checkbox } from "@repo/ui/components/checkbox";
import { Dialog, DialogHeader, DialogTitle } from "@repo/ui/components/dialog";

import { assetFilters } from "../modules/equipment/core/models/workflow.ts";
import { LabDialogContent } from "./dialog-focus.tsx";

function Bindings({ show }: { show: () => void }) {
  const navigate = useNavigate();
  useHotkey(["G", "D"], () => void navigate({ to: "/dashboard" }), {
    meta: { name: "Dashboard" },
  });
  useHotkey(["G", "A"], () => void navigate({ to: "/assets", search: assetFilters.parse({}) }), {
    meta: { name: "Assets" },
  });
  useHotkey(
    ["G", "L"],
    () => void navigate({ to: "/allocations", search: { group: "holder", q: "" } }),
    { meta: { name: "Allocations" } },
  );
  useHotkey(
    ["G", "R"],
    () =>
      void navigate({
        to: "/requests",
        search: { tab: "all", view: "board", q: "" },
      }),
    { meta: { name: "Requests" } },
  );
  useHotkey("?", show, {
    meta: { name: "Keyboard shortcuts" },
    requireReset: true,
  });
  return null;
}
export function ShortcutShell({ children }: { children: ReactNode }) {
  const [enabled, setEnabled] = useState(true);
  const [open, setOpen] = useState(false);
  const scope = useId();
  // oxlint-disable-next-line react/set-state-in-effect -- Apply browser preferences after SSR. Test remounting with shortcuts disabled before changing the timing.
  useEffect(() => setEnabled(localStorage.getItem("instrument-shortcuts") !== "off"), []);
  const registrations = useHotkeyRegistrations();
  return (
    <HotkeysProvider enabled={enabled}>
      <Bindings show={() => setOpen(true)} />
      <div data-app-chrome className="flex justify-end px-4 pt-2 sm:px-6">
        <Button variant="ghost" size="xs" onClick={() => setOpen(true)}>
          Shortcuts ?
        </Button>
      </div>
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        <LabDialogContent>
          <HotkeysProvider scope={scope} exclusive>
            <DialogHeader>
              <DialogTitle>Keyboard shortcuts</DialogTitle>
            </DialogHeader>
            <div className="my-4 space-y-2">
              {registrations.map((registration) => (
                <div key={registration.id} className="flex justify-between gap-4 text-sm">
                  <span>{registration.options.meta?.name ?? "Page action"}</span>
                  <kbd className="rounded border bg-muted px-2 py-1 text-xs">
                    {formatForDisplay(registration.hotkey)}
                  </kbd>
                </div>
              ))}
            </div>
            <label htmlFor="shortcuts-enabled" className="flex items-center gap-2 text-sm">
              <Checkbox
                id="shortcuts-enabled"
                checked={enabled}
                onCheckedChange={(value) => {
                  setEnabled(!!value);
                  localStorage.setItem("instrument-shortcuts", value ? "on" : "off");
                }}
              />
              Enable keyboard shortcuts
            </label>
          </HotkeysProvider>
        </LabDialogContent>
      </Dialog>
    </HotkeysProvider>
  );
}
