import { useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";
import { getLastKnownPlace } from "~/shared/location/last-known-place";

import { placeFromTimeZone } from "@repo/sun";
import type { Place } from "@repo/sun";

/** About 10 km: a shorter move does not change the picture. */
const NEAR = 0.1;

function isNear(a: Place, b: Place) {
  return Math.max(Math.abs(a.latitude - b.latitude), Math.abs(a.longitude - b.longitude)) < NEAR;
}

/** After a long journey the last position can still be the old one. The clock is then more right. */
function fitsClock({ longitude }: Place) {
  const hours = Math.abs(longitude / 15 + new Date().getTimezoneOffset() / 60) % 24;
  return Math.min(hours, 24 - hours) < 3.5;
}

/** The phone's last known position if it may be read, otherwise the main city of its time zone. */
export function useSunPlace(focused: boolean): Place {
  const [known, setKnown] = useState<Place | null>(null);

  useEffect(() => {
    if (!focused) return;
    let active = true;
    const refresh = async () => {
      const next = await getLastKnownPlace();
      if (active && next && fitsClock(next))
        setKnown((old) => (old && isNear(old, next) ? old : next));
    };
    void refresh();
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => {
      active = false;
      listener.remove();
    };
  }, [focused]);

  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return useMemo(
    () => known ?? placeFromTimeZone(zone, -new Date().getTimezoneOffset()),
    [known, zone],
  );
}
