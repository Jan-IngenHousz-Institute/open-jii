import { createSession } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen } from "@/test/test-utils";
import { http, HttpResponse } from "msw";
import { ReadonlyURLSearchParams, usePathname, useSearchParams } from "next/navigation";
import { describe, expect, it, vi } from "vitest";
import { env } from "~/env";

vi.unmock("@repo/auth/client");

describe("SecurityPage", () => {
  it("renders the connect result above the sign-in methods overview, then the passkeys and connected apps cards", async () => {
    const auth = `${env.NEXT_PUBLIC_API_URL}/api/v1/auth`;
    server.use(
      http.get(`${auth}/get-session`, () => HttpResponse.json(createSession())),
      http.get(`${auth}/list-accounts`, () => HttpResponse.json([])),
      http.get(`${auth}/passkey/list-user-passkeys`, () => HttpResponse.json([])),
      http.get(`${auth}/oauth2/get-consents`, () => HttpResponse.json([])),
      http.get(`${env.NEXT_PUBLIC_API_URL}/api/v1/agent-changes/disconnected`, () =>
        HttpResponse.json([]),
      ),
    );
    vi.mocked(usePathname).mockReturnValue("/en-US/platform/account/security");
    vi.mocked(useSearchParams).mockReturnValue(new ReadonlyURLSearchParams("connected=orcid"));

    const { default: SecurityPage } = await import("./page");
    render(<SecurityPage />);

    const empty = await screen.findByText("connectedApps.empty");
    const apps = screen.getByRole("region", { name: "connectedApps.title" });
    expect(apps).toContainElement(empty);
    const banner = screen.getByRole("alert");
    expect(banner).toHaveTextContent("signInMethods.connectedOrcidTitle");
    const card = screen.getByText("signInMethods.title");
    expect(banner.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const passkeys = screen.getByText("passkeys.title");
    expect(card.compareDocumentPosition(passkeys) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(passkeys.compareDocumentPosition(apps) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
