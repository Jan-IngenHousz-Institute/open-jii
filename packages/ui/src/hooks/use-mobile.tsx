import * as React from "react";

const MOBILE_BREAKPOINT = 768;
const TABLET_BREAKPOINT = 1024;
const LG_TABLET_BREAKPOINT = 1280;

function useMediaQuery(query: string) {
  const media = React.useMemo(
    () => (typeof window === "undefined" ? null : window.matchMedia(query)),
    [query],
  );
  const subscribe = React.useCallback(
    (onChange: () => void) => {
      media?.addEventListener("change", onChange);
      return () => media?.removeEventListener("change", onChange);
    },
    [media],
  );

  return React.useSyncExternalStore(
    subscribe,
    () => media?.matches ?? false,
    () => false,
  );
}

export function useIsMobile() {
  return useMediaQuery(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
}

export function useIsTablet() {
  return useMediaQuery(
    `(min-width: ${MOBILE_BREAKPOINT}px) and (max-width: ${TABLET_BREAKPOINT - 1}px)`,
  );
}

export function useIsLgTablet() {
  return useMediaQuery(
    `(min-width: ${TABLET_BREAKPOINT}px) and (max-width: ${LG_TABLET_BREAKPOINT - 1}px)`,
  );
}

export function useBreakpoint() {
  const isMobile = useIsMobile();
  const isTablet = useIsTablet();
  const isLgTablet = useIsLgTablet();
  return { isMobile, isTablet, isLgTablet };
}
