import type { Mocked } from "vitest";
import { vi } from "vitest";

import type { BrowserSdk } from "./analytics-client.ts";
export function fakeSdk(): Mocked<BrowserSdk> {
  return {
    init: vi.fn<BrowserSdk["init"]>(),
    get_property: vi.fn(),
    identify: vi.fn(),
    capture: vi.fn(),
    captureException: vi.fn(),
    onFeatureFlags: vi.fn(() => vi.fn()),
    isFeatureEnabled: vi.fn(() => true),
    setPersonProperties: vi.fn(),
    setPersonPropertiesForFlags: vi.fn(),
    set_config: vi.fn(),
    shutdown: vi.fn(() => Promise.resolve()),
  } satisfies BrowserSdk;
}
