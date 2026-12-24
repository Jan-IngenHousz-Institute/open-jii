import { act, render, screen } from "@/test/test-utils";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PublicAuthMemory, PublicAuthPhoto, PublicAuthStep } from "./public-auth-steps";

const directions = vi.hoisted(() => [] as unknown[]);

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ViewTransition: ({ share, children }: { share?: unknown; children: ReactNode }) => {
    directions.push(share);
    return children;
  },
}));

const at = (path: string) => vi.mocked(usePathname).mockReturnValue(path);

function Page({ path }: { path: string }) {
  at(`/en-US/${path}`);
  return (
    <div key={path}>
      <PublicAuthPhoto photo={`/${path}.jpg`} />
      <PublicAuthStep>
        <p>{path}</p>
      </PublicAuthStep>
    </div>
  );
}

const inMemory = (path: string) => (
  <PublicAuthMemory>
    <Page path={path} />
  </PublicAuthMemory>
);

afterEach(() => vi.restoreAllMocks());

describe("the sign-in pages", () => {
  it("keep the first photo, and move left for the next step and right for the last", () => {
    const { container, rerender } = render(inMemory("login"));
    const photo = container.querySelector("img")?.getAttribute("src");
    expect(photo).toContain("login");
    expect(directions.at(-1)).toBe("public-still");

    rerender(inMemory("register"));
    expect(screen.getByText("register")).toBeInTheDocument();
    expect(container.querySelector("img")).toHaveAttribute("src", photo);
    expect(directions.at(-1)).toBe("public-step-forward");

    rerender(inMemory("login"));
    expect(directions.at(-1)).toBe("public-step-back");
  });

  it.each([
    [false, 1],
    [true, 0],
  ])("move to the emailed code; with reduced motion %s: %i times", async (isReduced, times) => {
    at("/en-US/login");
    vi.spyOn(window, "matchMedia").mockReturnValue({ matches: isReduced } as MediaQueryList);
    const animate = vi.fn();
    Element.prototype.animate = animate;
    const form = (content: ReactNode) => (
      <PublicAuthMemory>
        <PublicAuthStep>{content}</PublicAuthStep>
      </PublicAuthMemory>
    );
    const { rerender } = render(form(<input name="email" />));
    rerender(form(<input name="email" aria-invalid />));
    await act(async () => Promise.resolve());
    expect(animate).not.toHaveBeenCalled();
    rerender(form(<input key="code" data-input-otp />));
    await act(async () => Promise.resolve());
    expect(animate).toHaveBeenCalledTimes(times);
  });
});
