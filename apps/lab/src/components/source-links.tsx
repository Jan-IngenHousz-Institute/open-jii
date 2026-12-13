import { ExternalLink } from "lucide-react";

import { experimentSourceLink } from "../modules/equipment/core/rules/source-links.ts";
import type { DiscoveryExperimentProvenance } from "../modules/equipment/core/rules/source-links.ts";
import { Button } from "./ui/button.tsx";

export function DeviceSourceLink() {
  return (
    <p className="text-sm text-muted-foreground">
      Unavailable — no matched openJII registry identity.
    </p>
  );
}

export function DiscoveryExperimentLink({
  provenance,
}: {
  provenance: DiscoveryExperimentProvenance | null;
}) {
  const link = experimentSourceLink(provenance);
  if ("reason" in link)
    return (
      <p className="text-sm text-muted-foreground">
        {link.reason === "ambiguous"
          ? "Unavailable — ambiguous experiment provenance."
          : "Unavailable — no experiment provenance."}
      </p>
    );
  return (
    <Button variant="link" size="inline" asChild>
      <a href={link.href} target="_blank" rel="noreferrer noopener">
        Open experiment · {link.environment}
        <ExternalLink aria-label="opens in a new tab" />
      </a>
    </Button>
  );
}
