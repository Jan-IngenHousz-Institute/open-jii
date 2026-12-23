import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { revalidateAuth } from "~/app/actions/revalidate";
import { navigateFromAuth } from "~/lib/auth-callback";
import { QueryProvider } from "~/providers/QueryProvider";

import { authClient } from "@repo/auth/client";
import { toast } from "@repo/ui/hooks/use-toast";

import { PasskeyLoginButton } from "./passkey-login-button";

vi.mock("~/lib/auth-callback", async (importOriginal) => {
  const actual = await importOriginal<{ navigateFromAuth: () => void }>();
  return { ...actual, navigateFromAuth: vi.fn(actual.navigateFromAuth) };
});

describe("PasskeyLoginButton", () => {
  beforeEach(() => {
    vi.mocked(authClient.signIn.passkey).mockResolvedValue({ data: null, error: null } as never);
  });

  it("signs in with a passkey and redirects to the callback URL", async () => {
    const user = userEvent.setup();
    const { router } = render(<PasskeyLoginButton locale="en-US" callbackUrl="/cb" />);

    await user.click(screen.getByRole("button", { name: "auth.loginWith-passkey" }));

    await waitFor(() => expect(authClient.signIn.passkey).toHaveBeenCalled());
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/cb"));
  });

  it("falls back to /platform without a callback URL", async () => {
    const user = userEvent.setup();
    const { router } = render(<PasskeyLoginButton locale="en-US" callbackUrl={undefined} />);

    await user.click(screen.getByRole("button", { name: "auth.loginWith-passkey" }));

    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/platform"));
  });

  it.each([
    ["http://localhost:3100/login/openjii", "http://localhost:3100/login/openjii"],
    ["https://example.com", "/platform"],
  ])("validates the return address %s", async (callbackUrl, expected) => {
    const { router } = render(<PasskeyLoginButton locale="en-US" callbackUrl={callbackUrl} />);
    await userEvent.setup().click(screen.getByRole("button", { name: "auth.loginWith-passkey" }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(expected));
  });

  it("loads the destination in full when the sign-in worked and the refresh failed", async () => {
    vi.mocked(revalidateAuth).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.mocked(navigateFromAuth).mockImplementationOnce(() => undefined);
    render(<PasskeyLoginButton locale="en-US" callbackUrl="/cb" />);

    await userEvent.setup().click(screen.getByRole("button", { name: "auth.loginWith-passkey" }));

    await waitFor(() =>
      expect(navigateFromAuth).toHaveBeenLastCalledWith("/cb", expect.anything(), {
        isFullLoad: true,
      }),
    );
    expect(toast).not.toHaveBeenCalled();
  });

  it("shows a destructive toast and does not redirect on failure", async () => {
    vi.mocked(authClient.signIn.passkey).mockResolvedValue({
      data: null,
      error: { message: "Cancelled" },
    } as never);
    const user = userEvent.setup();
    const { router } = render(<PasskeyLoginButton locale="en-US" callbackUrl="/cb" />);

    await user.click(screen.getByRole("button", { name: "auth.loginWith-passkey" }));

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        description: "auth.passkeyError",
        variant: "destructive",
      }),
    );
    expect(router.push).not.toHaveBeenCalled();
  });

  it("still sends a dismissed passkey prompt to the app-wide error toast", async () => {
    vi.mocked(authClient.signIn.passkey).mockResolvedValue({
      data: null,
      error: {
        code: "ERROR_PASSTHROUGH_SEE_CAUSE_PROPERTY",
        message: "Auth cancelled",
        status: 400,
        statusText: "BAD_REQUEST",
      },
    });
    const user = userEvent.setup();
    render(
      <QueryProvider>
        <PasskeyLoginButton callbackUrl="/cb" locale="en-US" />
      </QueryProvider>,
    );

    await user.click(screen.getByRole("button", { name: "auth.loginWith-passkey" }));

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith({
        description: "auth.passkeyError",
        variant: "destructive",
      }),
    );
    expect(toast).toHaveBeenCalledWith({ title: "Error", variant: "destructive" });
  });

  it("shows the last used badge when isLastUsed is set", () => {
    render(<PasskeyLoginButton locale="en-US" callbackUrl="/cb" isLastUsed />);

    expect(screen.getByText("auth.lastUsed")).toBeInTheDocument();
  });

  it("hides the last used badge by default", () => {
    render(<PasskeyLoginButton locale="en-US" callbackUrl="/cb" />);

    expect(screen.queryByText("auth.lastUsed")).not.toBeInTheDocument();
  });
});
