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

/** After a short flight the last position can still be the old one. The clock is then more right. */
function fitsClock({ longitude }: Place) {
  const hours = Math.abs(longitude / 15 + new Date().getTimezoneOffset() / 60) % 24;
  return Math.min(hours, 24 - hours) < 3.5;
}

function readZone() {
  return {
    name: Intl.DateTimeFormat().resolvedOptions().timeZone,
    offset: -new Date().getTimezoneOffset(),
  };
}

/** The phone's last known position if it is recent and it may be read, otherwise the main city of its time zone. */
export function useSunPlace(focused: boolean): Place {
  const [zone, setZone] = useState(readZone);
  /** With the time zone it was read in. In another one the phone has travelled since. */
  const [known, setKnown] = useState<{ place: Place; zone: string } | null>(null);

  useEffect(() => {
    if (!focused) return;
    let active = true;
    const refresh = async () => {
      const here = readZone();
      setZone((old) => (old.name === here.name && old.offset === here.offset ? old : here));
      const next = await getLastKnownPlace();
      if (!active) return;
      setKnown((old) => {
        if (!next || !fitsClock(next)) return null;
        const place = old && isNear(old.place, next) ? old.place : next;
        return old?.place === place && old.zone === here.name ? old : { place, zone: here.name };
      });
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

  return useMemo(
    () =>
      known?.zone === zone.name && fitsClock(known.place)
        ? known.place
        : placeFromTimeZone(zone.name, zone.offset),
    [known, zone],
  );
}
