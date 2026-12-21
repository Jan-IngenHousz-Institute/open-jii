"use client";

import type { PortReturn } from "@/hooks/iot/useBenchFlash/port-return-check";

import type { FlashOutcome as Outcome, RegionCheck } from "@repo/iot/flash/web";
import { Card, CardContent, CardHeader, CardTitle } from "@repo/ui/components/card";

interface FlashOutcomeProps {
  outcome: Outcome;
  portReturn?: PortReturn;
}

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

const PORT_ROUTE_TEXT: Record<PortReturn["route"], string> = {
  "same-port": "The same port opened again without a chooser.",
  "granted-port":
    "The old port was gone; the browser's granted list held one port for the same device, which opened without a chooser.",
  "choose-again": "No port opened. The unit has to be chosen again.",
};

function RegionRow({ region }: { region: RegionCheck }) {
  return (
    <li className="font-mono text-xs">
      0x{region.offset.toString(16)} {region.name}: {region.matches ? "verified" : "MISMATCH"} (
      {region.reported})
    </li>
  );
}

/** What the bench writes down after one flash. */
export function FlashOutcome({ outcome, portReturn }: FlashOutcomeProps) {
  const isMacCompared = portReturn?.identityMac !== undefined;
  const macsMatch = portReturn?.identityMac?.toUpperCase() === outcome.mac;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Result</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p>
          {outcome.chip}, MAC <span className="font-mono">{outcome.mac}</span>,{" "}
          {outcome.usedStub ? "stub" : "ROM loader"} at {outcome.baudRate} baud, left by{" "}
          {outcome.exit}.
        </p>
        <p>
          {outcome.bytes} bytes. Connect {seconds(outcome.connectMs)}, write{" "}
          {seconds(outcome.writeMs)}, verify {seconds(outcome.verifyMs)}.
        </p>
        <ul>
          {outcome.regions.map((region) => (
            <RegionRow key={region.offset} region={region} />
          ))}
        </ul>
        {portReturn && (
          <div className="space-y-2">
            <p>{PORT_ROUTE_TEXT[portReturn.route]}</p>
            <p>Printed when the port opened, before anything was sent:</p>
            <pre className="bg-muted max-h-40 overflow-auto rounded p-2 text-xs">
              {portReturn.outputOnOpen || "(nothing)"}
            </pre>
            <p>Identification: {portReturn.identity ?? portReturn.error ?? "(none)"}</p>
            {isMacCompared && (
              <p>
                identity MAC {portReturn.identityMac} {macsMatch ? "equals" : "DIFFERS FROM"} the
                esptool MAC {outcome.mac}.
              </p>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
