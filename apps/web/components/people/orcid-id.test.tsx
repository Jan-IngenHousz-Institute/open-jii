import { render, within } from "@/test/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { env as appEnv } from "~/env";

import { OrcidIdLink, orcidRecordUrl } from "./orcid-id";

const configured = vi.hoisted(() => ({ orcidUrl: undefined as string | undefined }));

vi.mock("~/env", async (importOriginal) => {
  const { env } = await importOriginal<{ env: typeof appEnv }>();
  return {
    env: {
      ...env,
      get NEXT_PUBLIC_ORCID_URL() {
        return configured.orcidUrl ?? env.NEXT_PUBLIC_ORCID_URL;
      },
    },
  };
});

const orcidId = "0000-0002-1825-0097";
const recordUrl = "https://orcid.org/0000-0002-1825-0097";

describe("orcidRecordUrl", () => {
  afterEach(() => {
    configured.orcidUrl = undefined;
  });

  it("builds the full record address on orcid.org by default", () => {
    expect(orcidRecordUrl("0000-0002-9079-593X")).toBe("https://orcid.org/0000-0002-9079-593X");
  });

  it.each(["https://sandbox.orcid.org", "https://sandbox.orcid.org/"])(
    "follows the configured ORCID site %s",
    (orcidUrl) => {
      configured.orcidUrl = orcidUrl;

      expect(orcidRecordUrl(orcidId)).toBe("https://sandbox.orcid.org/0000-0002-1825-0097");
    },
  );
});

describe("<OrcidIdLink />", () => {
  it("shows the full record URL as both the text and the address", () => {
    const { container } = render(<OrcidIdLink orcidId={orcidId} />);
    const link = within(container).getByRole("link");

    expect(link).toHaveAttribute("href", recordUrl);
    expect(link).toHaveTextContent(recordUrl);
  });

  it("opens the record in a new tab", () => {
    const { container } = render(<OrcidIdLink orcidId={orcidId} />);
    const link = within(container).getByRole("link");

    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("names the link by the icon and the visible URL, with no aria-label", () => {
    const { container } = render(<OrcidIdLink orcidId={orcidId} />);
    const link = within(container).getByRole("link");

    expect(link).not.toHaveAttribute("aria-label");
    expect(link).toHaveAccessibleName(`settings.OrcidIdCard.iconLabel ${recordUrl}`);
  });

  it("holds ORCID's icon: a green disc with white letters", () => {
    const { container } = render(<OrcidIdLink orcidId={orcidId} />);
    const link = within(container).getByRole("link");
    const icon = within(link).getByRole("img", { name: "settings.OrcidIdCard.iconLabel" });

    expect([icon.style.width, icon.style.height]).toEqual(["24px", "24px"]);
    expect(icon.querySelector('path[fill="#A6CE39"]')).toBeInTheDocument();
    expect(icon.querySelector('g[fill="#FFFFFF"]')).toBeInTheDocument();
  });

  it("has an inline form that sits on its sentence's line at the text's size", () => {
    const { container } = render(<OrcidIdLink orcidId={orcidId} inline />);
    const link = within(container).getByRole("link");
    const icon = within(link).getByRole("img", { name: "settings.OrcidIdCard.iconLabel" });

    expect(link).not.toHaveClass("inline-flex", "text-sm");
    expect([icon.style.width, icon.style.height]).toEqual(["1.15em", "1.15em"]);
    expect(icon).toHaveClass("inline-block");
    expect(link).toHaveAccessibleName(`settings.OrcidIdCard.iconLabel ${recordUrl}`);
  });

  it("keeps the card's form by default", () => {
    const { container } = render(<OrcidIdLink orcidId={orcidId} />);

    expect(within(container).getByRole("link")).toHaveClass("inline-flex", "text-sm");
  });
});
