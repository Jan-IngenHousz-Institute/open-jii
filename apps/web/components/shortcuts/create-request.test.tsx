import {
  ListDepartureProvider,
  useDepartureRouter,
  useLeaveGuard,
} from "@/components/navigation/list-departure/list-departure";
import { act, renderHook } from "@/test/test-utils";
import { renderHook as renderBareHook } from "@testing-library/react";
import { useRouter } from "next/navigation";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  requestCreate,
  sectionFromPath,
  shortcutCreateSection,
  useCreateRequest,
} from "./create-request";
import type { CreateSection, DialogCreateSection } from "./create-request";

function request(section: CreateSection, pathname: string) {
  const navigate = vi.fn((_path: string, onLeave?: () => void) => onLeave?.());
  requestCreate(section, { locale: "en-US", pathname, navigate });
  return navigate;
}

function mountOwner(section: DialogCreateSection) {
  const open = vi.fn();
  const owner = renderHook(() => useCreateRequest(section, open));
  return { open, unmount: owner.unmount };
}

function requestHeldByLeaveGuard(section: CreateSection, pathname: string) {
  const held: { leave?: () => void } = {};
  const { result } = renderBareHook(
    () => {
      useLeaveGuard((leave) => {
        held.leave = leave;
      });
      return useDepartureRouter();
    },
    { wrapper: ListDepartureProvider },
  );
  requestCreate(section, {
    locale: "en-US",
    pathname,
    navigate: result.current.pushThen,
  });
  return held;
}

beforeEach(() => {
  sessionStorage.clear();
  vi.mocked(useRouter().push).mockClear();
});
afterEach(() => vi.useRealTimers());

describe("sectionFromPath", () => {
  it.each([
    ["/en-US/platform/experiments", "experiments"],
    ["/en-US/platform/workbooks/wb-1", "workbooks"],
    ["/en-US/platform/calibrations", "calibrations"],
  ])("finds the create section of %s", (pathname, section) => {
    expect(sectionFromPath(pathname)).toBe(section);
  });

  it.each(["/en-US/platform/experiments-archive", "/en-US/platform", "/en-US/login"])(
    "finds none on %s",
    (pathname) => {
      expect(sectionFromPath(pathname)).toBeUndefined();
    },
  );
});

describe("shortcutCreateSection", () => {
  it.each([
    ["/en-US/platform/experiments", "experiments"],
    ["/en-US/platform/devices/device-1", "devices"],
  ])("lets C create from %s", (pathname, section) => {
    expect(shortcutCreateSection(pathname)).toBe(section);
  });

  it.each(["/en-US/platform/calibrations", "/en-US/platform/calibrations/cal-1"])(
    "keeps C away from %s, where creating posts at once",
    (pathname) => {
      expect(shortcutCreateSection(pathname)).toBeUndefined();
    },
  );
});

describe("requestCreate and useCreateRequest", () => {
  it.each(["experiments", "protocols", "macros", "organizations"] as const)(
    "sends %s to its create form, unless already there",
    (section) => {
      expect(request(section, "/en-US/platform/workbooks")).toHaveBeenCalledWith(
        `/en-US/platform/${section}/new`,
      );
      expect(request(section, `/en-US/platform/${section}/new`)).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["workbooks", "/en-US/platform/workbooks/wb-1"],
    ["devices", "/en-US/platform/devices/device-1"],
    ["calibrations", "/en-US/platform/calibrations"],
  ] as const)("opens the %s dialog in place on %s", (section, pathname) => {
    const { open } = mountOwner(section);

    const navigate = request(section, pathname);

    expect(navigate).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["workbooks", "/en-US/platform/experiments"],
    ["devices", "/en-US/platform/protocols"],
  ] as const)("opens the %s dialog once on arrival from %s", (section, pathname) => {
    const navigate = request(section, pathname);
    expect(navigate).toHaveBeenCalledWith(`/en-US/platform/${section}`, expect.any(Function));

    const arrival = mountOwner(section);
    expect(arrival.open).toHaveBeenCalledTimes(1);
    arrival.unmount();

    const revisit = mountOwner(section);
    expect(revisit.open).not.toHaveBeenCalled();
  });

  // Creating a calibration posts at once, so only a click on the list may start one.
  it("never stores a calibration create for arrival", () => {
    const navigate = request("calibrations", "/en-US/platform/macros");

    expect(navigate).toHaveBeenCalledWith("/en-US/platform/calibrations", expect.any(Function));
    expect(sessionStorage.length).toBe(0);
    expect(mountOwner("calibrations").open).not.toHaveBeenCalled();
  });

  it("ignores a stored calibration create but still creates on the header's request", () => {
    const stored = JSON.stringify({ section: "calibrations", at: Date.now() });
    sessionStorage.setItem("openjii:pending-create", stored);

    const { open } = mountOwner("calibrations");

    expect(open).not.toHaveBeenCalled();
    expect(sessionStorage.getItem("openjii:pending-create")).toBe(stored);

    request("calibrations", "/en-US/platform/calibrations");
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("leaves a dialog closed when the request was for another section", () => {
    request("devices", "/en-US/platform/experiments");

    const { open } = mountOwner("workbooks");

    expect(open).not.toHaveBeenCalled();
    expect(mountOwner("devices").open).toHaveBeenCalledTimes(1);
  });

  it("drops a request whose navigation never arrived", () => {
    vi.useFakeTimers();
    request("workbooks", "/en-US/platform/experiments");

    vi.advanceTimersByTime(10_001);

    expect(mountOwner("workbooks").open).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  });

  it("still opens the dialog when arrival takes a few seconds", () => {
    vi.useFakeTimers();
    request("workbooks", "/en-US/platform/experiments");

    vi.advanceTimersByTime(9_000);

    expect(mountOwner("workbooks").open).toHaveBeenCalledTimes(1);
  });

  it.each(["not json", "null", "{}"])("drops an unreadable pending request (%s)", (raw) => {
    sessionStorage.setItem("openjii:pending-create", raw);

    expect(mountOwner("workbooks").open).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  });

  it.each([
    [
      "the storage getter",
      () =>
        vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
          throw new DOMException("blocked", "SecurityError");
        }),
    ],
    [
      "getItem",
      () =>
        vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
          throw new DOMException("blocked", "SecurityError");
        }),
    ],
  ])("still opens in place when %s throws", (_label, blockStorage) => {
    const spy = blockStorage();
    try {
      const { open } = mountOwner("workbooks");
      expect(open).not.toHaveBeenCalled();

      request("workbooks", "/en-US/platform/workbooks");
      expect(open).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("stops opening the dialog once its owner unmounts", () => {
    const { open, unmount } = mountOwner("workbooks");
    unmount();

    request("workbooks", "/en-US/platform/workbooks");

    expect(open).not.toHaveBeenCalled();
  });
});

describe("requestCreate behind a leave guard", () => {
  it("drops the request when the user stays", () => {
    requestHeldByLeaveGuard("workbooks", "/en-US/platform/experiments");

    expect(useRouter().push).not.toHaveBeenCalled();
    expect(mountOwner("workbooks").open).not.toHaveBeenCalled();
  });

  it("opens the dialog when the user leaves after a long pause", () => {
    vi.useFakeTimers();
    const held = requestHeldByLeaveGuard("workbooks", "/en-US/platform/experiments");

    vi.advanceTimersByTime(30_000);
    act(() => held.leave?.());

    expect(useRouter().push).toHaveBeenCalledWith("/en-US/platform/workbooks");
    expect(mountOwner("workbooks").open).toHaveBeenCalledTimes(1);
  });

  it("opens the dialog on arrival when nothing guards the page", () => {
    const { result } = renderBareHook(() => useDepartureRouter(), {
      wrapper: ListDepartureProvider,
    });
    requestCreate("workbooks", {
      locale: "en-US",
      pathname: "/en-US/platform/experiments",
      navigate: result.current.pushThen,
    });

    expect(useRouter().push).toHaveBeenCalledWith("/en-US/platform/workbooks");
    expect(mountOwner("workbooks").open).toHaveBeenCalledTimes(1);
  });

  it("still leaves when the pending create cannot be stored", () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    try {
      const { result } = renderBareHook(() => useDepartureRouter(), {
        wrapper: ListDepartureProvider,
      });

      expect(() =>
        requestCreate("workbooks", {
          locale: "en-US",
          pathname: "/en-US/platform/experiments",
          navigate: result.current.pushThen,
        }),
      ).not.toThrow();

      expect(useRouter().push).toHaveBeenCalledExactlyOnceWith("/en-US/platform/workbooks");
    } finally {
      setItem.mockRestore();
    }
  });
});
