import { Label } from "@repo/ui/components/label";

import { Choice } from "./ui/choice.tsx";

export type PanelChecks = Record<string, "correct" | "reversed" | "">;
export function PanelPolarityFields({
  panels,
  checks,
  change,
}: {
  panels: { id: string; assetTag: string }[];
  checks: PanelChecks;
  change: (tag: string, value: string) => void;
}) {
  if (!panels.length) return null;
  return (
    <fieldset className="space-y-3 rounded-md border p-3">
      <legend className="px-1 text-sm font-medium">Panel connector polarity</legend>
      <p className="text-sm text-muted-foreground">
        Measure each connector before handing out the kit. A recorded measurement names you as the
        measuring person and uses the checkout time. Check again for every loan.
      </p>
      {panels.map((panel) => (
        <div key={panel.id} className="space-y-1">
          <Label htmlFor={`polarity-${panel.id}`}>{panel.assetTag} connector</Label>
          <Choice
            id={`polarity-${panel.id}`}
            label={`${panel.assetTag} connector polarity`}
            value={checks[panel.assetTag] ?? ""}
            onChange={(value) => change(panel.assetTag, value)}
            options={[
              { value: "", label: "Not checked for this loan" },
              { value: "correct", label: "Measured: correct polarity" },
              { value: "reversed", label: "Measured: reversed polarity" },
            ]}
          />
          {checks[panel.assetTag] === "reversed" && (
            <p className="text-sm">
              This panel will go into maintenance and be left out of the checkout.
            </p>
          )}
        </div>
      ))}
      {panels.some((panel) => !checks[panel.assetTag]) && (
        <p aria-live="polite" className="text-sm text-destructive">
          Warning: an unchecked panel can have reversed polarity and damage the gateway. You can
          continue without a recorded check.
        </p>
      )}
    </fieldset>
  );
}
