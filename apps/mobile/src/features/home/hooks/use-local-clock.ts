import { useEffect, useState } from "react";
import { AppState } from "react-native";

/** The time to the minute while the screen is in view, read again when the app comes back. */
export function useLocalClock(focused: boolean): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    if (!focused) return;
    let timer: ReturnType<typeof setTimeout>;
    function refresh() {
      clearTimeout(timer);
      setNow(new Date());
      timer = setTimeout(refresh, 60000 - (Date.now() % 60000));
    }
    refresh();
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
      else clearTimeout(timer);
    });
    return () => {
      clearTimeout(timer);
      listener.remove();
    };
  }, [focused]);
  return now;
}
