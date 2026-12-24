import { createSession } from "@/test/factories";
import { barleyPath, droughtPath, polytunnelPath } from "@/test/public-home-fixtures";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { useQueryClient } from "@tanstack/react-query";
import type { QueryClient } from "@tanstack/react-query";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { revalidateAuth } from "~/app/actions/revalidate";
import { navigateFromAuth } from "~/lib/auth-callback";
import { QueryProvider } from "~/providers/QueryProvider";

import { authClient, cancelPasskeyCeremony } from "@repo/auth/client";
import { toast } from "@repo/ui/hooks/use-toast";

import { EmailLoginForm } from "./email-login-form";
import { PublicAuthPage } from "./public-auth-page";

vi.mock("~/lib/auth-callback", async (importOriginal) => {
  const actual = await importOriginal<{ navigateFromAuth: () => void }>();
  return { ...actual, navigateFromAuth: vi.fn(actual.navigateFromAuth) };
});
vi.mock("@/components/language-switcher", () => ({ LanguageSwitcher: () => null }));

// InputOTP doesn't work well in jsdom, provide a testable shim
vi.mock("@repo/ui/components/input-otp", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("@repo/ui/components/input-otp");
  return {
    ...actual,
    InputOTP: ({
      children,
      maxLength,
      onComplete,
      value,
      onChange,
    }: {
      children: React.ReactNode;
      maxLength: number;
      pattern?: string;
      containerClassName?: string;
      onComplete?: () => void;
      value?: string;
      onChange?: (v: string) => void;
    }) => (
      <div data-testid="input-otp" data-maxlength={maxLength}>
        <input
          type="text"
          value={value}
          onChange={(e) => {
            onChange?.(e.target.value);
            if (e.target.value.length === maxLength) onComplete?.();
          }}
          maxLength={maxLength}
          data-testid="otp-input"
        />
        {children}
      </div>
    ),
    InputOTPGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    InputOTPSlot: ({ index }: { index: number }) => <div data-testid={`otp-slot-${index}`} />,
  };
});

const defaultProps = {
  callbackUrl: "/platform",
  locale: "en-US",
  onShowOTPChange: vi.fn(),
};

async function submitEmail(email = "test@example.com") {
  const user = userEvent.setup();
  const emailInput = screen.getByPlaceholderText("auth.emailPlaceholder");
  await user.type(emailInput, email);
  await user.click(screen.getByText("auth.continueWithEmail"));
  await waitFor(() =>
    expect(authClient.emailOtp.sendVerificationOtp).toHaveBeenCalledWith({
      email,
      type: "sign-in",
    }),
  );
  await waitFor(() => expect(screen.getByText("auth.checkEmail")).toBeInTheDocument());
  return user;
}

async function submitOTP(value = "123456") {
  const user = userEvent.setup();
  const input = screen.getByTestId("otp-input");
  await user.clear(input);
  await user.type(input, value);
}

// What the passkey client resolves once WebAuthnAbortService cancels its pending ceremony.
const ceremonyAborted = {
  data: null,
  error: {
    code: "ERROR_CEREMONY_ABORTED",
    message: "Auth cancelled",
    status: 400,
    statusText: "BAD_REQUEST",
  },
};

function holdPasskeyUntilCancelled() {
  vi.mocked(authClient.signIn.passkey).mockImplementation(
    () =>
      new Promise((resolve) => {
        vi.mocked(cancelPasskeyCeremony).mockImplementation(() => resolve(ceremonyAborted));
      }),
  );
}

const autofillAttempt: unknown = expect.objectContaining({ autoFill: true });

type PasskeyResult = Awaited<ReturnType<typeof authClient.signIn.passkey>>;

// What the passkey client resolves when its options arrive after the webauthn input has gone.
const optionsAfterInputGone: PasskeyResult = {
  data: null,
  error: {
    code: "AUTH_CANCELLED",
    message: "Auth cancelled",
    status: 400,
    statusText: "BAD_REQUEST",
  },
};

const failedWith = (status: number, statusText: string, code?: string): PasskeyResult => ({
  data: null,
  error: { code, message: statusText, status, statusText } as NonNullable<PasskeyResult["error"]>,
});

function holdPasskeyResult() {
  let release: (result: PasskeyResult) => void = () => undefined;
  vi.mocked(authClient.signIn.passkey).mockImplementation(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  // Cancelling does nothing until the ceremony has its options and has started.
  vi.mocked(cancelPasskeyCeremony).mockImplementation(() => undefined);
  return (result: PasskeyResult) => release(result);
}

function renderInAppQueryClient(ui: React.ReactElement) {
  let client: QueryClient | undefined;

  function CaptureClient() {
    client = useQueryClient();
    return null;
  }

  const { router, unmount } = render(
    <QueryProvider>
      {ui}
      <CaptureClient />
    </QueryProvider>,
  );
  if (!client) {
    throw new Error("no query client was provided");
  }
  return { client, router, unmount };
}

describe("EmailLoginForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(authClient.emailOtp.sendVerificationOtp).mockResolvedValue({
      error: null,
      data: null,
    });
    vi.mocked(authClient.signIn.emailOtp).mockResolvedValue({
      error: null,
      data: { user: { registered: true } },
    });
  });

  it.each([
    ["http://localhost:3100/login/openjii", "http://localhost:3100/login/openjii"],
    ["https://example.com", "/platform"],
  ])("validates the email code return address %s", async (callbackUrl, expected) => {
    const { router } = render(<EmailLoginForm {...defaultProps} callbackUrl={callbackUrl} />);
    await submitEmail();
    await submitOTP();
    await waitFor(() => expect(router.push).toHaveBeenCalledWith(expected));
  });

  it.each([
    [`/en-US${barleyPath}`, "signIn.experiment"],
    [`/en-US${droughtPath}`, "signIn.dashboard"],
    [`/en-US${polytunnelPath}`, "signIn.dashboard"],
    [undefined, null],
  ] as const)(
    "keeps the sign-in context for %s through the email code",
    async (callbackUrl, reason) => {
      const { router } = render(
        await PublicAuthPage({
          photo: "/login.jpg",
          locale: "en-US",
          callback: callbackUrl,
          children: <EmailLoginForm {...defaultProps} callbackUrl={callbackUrl} />,
        }),
      );
      const checkMessage = () => {
        if (reason) expect(screen.getByText(reason)).toBeVisible();
        else expect(screen.queryByText(/^signIn\./)).not.toBeInTheDocument();
        expect(screen.getByRole("main")).not.toHaveTextContent(/Barley|Tomato|KEA3|experiments\//i);
      };
      checkMessage();
      await submitEmail();
      checkMessage();
      await submitOTP();
      await waitFor(() => expect(router.push).toHaveBeenCalledWith(callbackUrl ?? "/platform"));
    },
  );

  it.each(["http://localhost:3100/login/openjii", `/en-US${droughtPath}`])(
    "keeps %s as the destination when email sign-in needs registration",
    async (callbackUrl) => {
      vi.mocked(authClient.signIn.emailOtp).mockResolvedValue({
        error: null,
        data: { user: { registered: false } },
      });
      const { router } = render(<EmailLoginForm {...defaultProps} callbackUrl={callbackUrl} />);
      await submitEmail();
      await submitOTP();
      await waitFor(() =>
        expect(router.push).toHaveBeenCalledWith(
          `/en-US/register?callbackUrl=${encodeURIComponent(callbackUrl)}`,
        ),
      );
    },
  );

  it("renders email input form initially", () => {
    render(<EmailLoginForm {...defaultProps} />);
    expect(screen.getByPlaceholderText("auth.emailPlaceholder")).toBeInTheDocument();
    expect(screen.getByText("auth.continueWithEmail")).toBeInTheDocument();
  });

  it("skips conditional passkey sign-in when WebAuthn is unavailable", async () => {
    expect(window.PublicKeyCredential).toBeUndefined();
    render(<EmailLoginForm {...defaultProps} />);
    await waitFor(() =>
      expect(screen.getByPlaceholderText("auth.emailPlaceholder")).toBeInTheDocument(),
    );
    expect(authClient.signIn.passkey).not.toHaveBeenCalled();
  });

  // The hostile row catches a revert to `router.push(callbackUrl ?? "/platform")`.
  it.each([
    ["http://localhost:3100/login/openjii", "http://localhost:3100/login/openjii"],
    ["https://example.com", "/platform"],
  ])(
    "signs in and validates the return address %s when conditional passkey autofill is picked",
    async (callbackUrl, expected) => {
      vi.mocked(authClient.signIn.passkey).mockResolvedValue({ data: null, error: null } as never);
      Object.defineProperty(window, "PublicKeyCredential", {
        value: { isConditionalMediationAvailable: () => Promise.resolve(true) },
        configurable: true,
      });
      try {
        const { router } = render(<EmailLoginForm {...defaultProps} callbackUrl={callbackUrl} />);
        await waitFor(() =>
          expect(authClient.signIn.passkey).toHaveBeenCalledWith(autofillAttempt),
        );
        await waitFor(() => expect(router.push).toHaveBeenCalledWith(expected));
      } finally {
        Reflect.deleteProperty(window, "PublicKeyCredential");
      }
    },
  );

  it("lets the server decide when a picked passkey signed in and the refresh failed", async () => {
    vi.mocked(authClient.signIn.passkey).mockResolvedValue({ data: null, error: null } as never);
    vi.mocked(revalidateAuth).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.mocked(navigateFromAuth).mockImplementationOnce(() => undefined);
    Object.defineProperty(window, "PublicKeyCredential", {
      value: { isConditionalMediationAvailable: () => Promise.resolve(true) },
      configurable: true,
    });
    try {
      render(<EmailLoginForm {...defaultProps} callbackUrl="https://example.com" />);
      await waitFor(() =>
        expect(navigateFromAuth).toHaveBeenCalledExactlyOnceWith("/platform", expect.anything(), {
          isFullLoad: true,
        }),
      );
      expect(toast).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(window, "PublicKeyCredential");
    }
  });

  it("cancels conditional passkey sign-in when the user continues with email OTP", async () => {
    vi.mocked(authClient.signIn.passkey).mockImplementation(() => new Promise(() => undefined));
    Object.defineProperty(window, "PublicKeyCredential", {
      value: { isConditionalMediationAvailable: () => Promise.resolve(true) },
      configurable: true,
    });
    try {
      render(<EmailLoginForm {...defaultProps} />);
      await waitFor(() => expect(authClient.signIn.passkey).toHaveBeenCalledWith(autofillAttempt));

      await submitEmail();

      expect(cancelPasskeyCeremony).toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(window, "PublicKeyCredential");
    }
  });

  it("shows no error toast when continuing with email cancels the passkey autofill attempt", async () => {
    holdPasskeyUntilCancelled();
    Object.defineProperty(window, "PublicKeyCredential", {
      value: { isConditionalMediationAvailable: () => Promise.resolve(true) },
      configurable: true,
    });
    try {
      const { client } = renderInAppQueryClient(<EmailLoginForm {...defaultProps} />);
      await waitFor(() => expect(authClient.signIn.passkey).toHaveBeenCalledWith(autofillAttempt));

      await submitEmail();

      await waitFor(() => expect(client.isMutating()).toBe(0));
      expect(toast).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(window, "PublicKeyCredential");
    }
  });

  it.each<[string, PasskeyResult]>([
    ["passkey options that arrive", optionsAfterInputGone],
    ["a passkey sign-in that completes", { data: createSession(), error: null }],
  ])("ignores %s after the code step is shown", async (_, lateResult) => {
    const release = holdPasskeyResult();
    Object.defineProperty(window, "PublicKeyCredential", {
      value: { isConditionalMediationAvailable: () => Promise.resolve(true) },
      configurable: true,
    });
    try {
      const { client, router } = renderInAppQueryClient(<EmailLoginForm {...defaultProps} />);
      await waitFor(() => expect(authClient.signIn.passkey).toHaveBeenCalledWith(autofillAttempt));
      await submitEmail();

      release(lateResult);

      await waitFor(() => expect(client.isMutating()).toBe(0));
      expect(toast).not.toHaveBeenCalled();
      expect(router.push).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(window, "PublicKeyCredential");
    }
  });

  it("does not start the passkey autofill attempt once the code step is shown", async () => {
    let reportAvailability: (supported: boolean) => void = () => undefined;
    const availability = new Promise<boolean>((resolve) => {
      reportAvailability = resolve;
    });
    vi.mocked(authClient.signIn.passkey).mockResolvedValue(optionsAfterInputGone);
    Object.defineProperty(window, "PublicKeyCredential", {
      value: { isConditionalMediationAvailable: () => availability },
      configurable: true,
    });
    try {
      const { client } = renderInAppQueryClient(<EmailLoginForm {...defaultProps} />);
      await submitEmail();

      reportAvailability(true);
      // The form's handler was registered on this promise first, so it has run by now.
      await availability;

      expect(client.isMutating()).toBe(0);
      expect(authClient.signIn.passkey).not.toHaveBeenCalled();
      expect(toast).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(window, "PublicKeyCredential");
    }
  });

  it("ignores passkey options that arrive after the form unmounts", async () => {
    const release = holdPasskeyResult();
    Object.defineProperty(window, "PublicKeyCredential", {
      value: { isConditionalMediationAvailable: () => Promise.resolve(true) },
      configurable: true,
    });
    try {
      const { client, unmount } = renderInAppQueryClient(<EmailLoginForm {...defaultProps} />);
      await waitFor(() => expect(authClient.signIn.passkey).toHaveBeenCalledWith(autofillAttempt));
      unmount();

      release(optionsAfterInputGone);

      await waitFor(() => expect(client.isMutating()).toBe(0));
      expect(toast).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(window, "PublicKeyCredential");
    }
  });

  it.each<[string, () => Promise<PasskeyResult>]>([
    ["429", () => Promise.resolve(failedWith(429, "Too Many Requests"))],
    ["500", () => Promise.resolve(failedWith(500, "Internal Server Error"))],
    ["no connection", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a browser that refuses", () => Promise.resolve(optionsAfterInputGone)],
  ])("stays silent when the autofill attempt fails before a pick: %s", async (_, attempt) => {
    vi.mocked(authClient.signIn.passkey).mockImplementation(attempt);
    Object.defineProperty(window, "PublicKeyCredential", {
      value: { isConditionalMediationAvailable: () => Promise.resolve(true) },
      configurable: true,
    });
    try {
      const { client, router } = renderInAppQueryClient(<EmailLoginForm {...defaultProps} />);
      await waitFor(() => expect(authClient.signIn.passkey).toHaveBeenCalledWith(autofillAttempt));

      await waitFor(() => expect(client.isMutating()).toBe(0));
      expect(toast).not.toHaveBeenCalled();
      expect(router.push).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(window, "PublicKeyCredential");
    }
  });

  it.each([
    ["an unknown passkey", failedWith(401, "Unauthorized", "PASSKEY_NOT_FOUND")],
    ["429", failedWith(429, "Too Many Requests")],
    ["500", failedWith(500, "Internal Server Error")],
  ])("shows the passkey error toast once when a picked passkey fails: %s", async (_, result) => {
    vi.mocked(authClient.signIn.passkey).mockImplementation(async (options) => {
      // The client's own order: a pick, then the request that verifies it.
      await options?.fetchOptions?.onRequest?.({} as never);
      return result;
    });
    Object.defineProperty(window, "PublicKeyCredential", {
      value: { isConditionalMediationAvailable: () => Promise.resolve(true) },
      configurable: true,
    });
    try {
      const { router } = render(
        <QueryProvider>
          <EmailLoginForm {...defaultProps} />
        </QueryProvider>,
      );

      await waitFor(() =>
        expect(toast).toHaveBeenCalledWith({
          description: "auth.passkeyError",
          variant: "destructive",
        }),
      );
      expect(toast).toHaveBeenCalledTimes(1);
      expect(router.push).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(window, "PublicKeyCredential");
    }
  });

  it("cancels conditional passkey sign-in when the login form unmounts", async () => {
    vi.mocked(authClient.signIn.passkey).mockImplementation(() => new Promise(() => undefined));
    Object.defineProperty(window, "PublicKeyCredential", {
      value: { isConditionalMediationAvailable: () => Promise.resolve(true) },
      configurable: true,
    });
    try {
      const { unmount } = render(<EmailLoginForm {...defaultProps} />);
      await waitFor(() => expect(authClient.signIn.passkey).toHaveBeenCalledWith(autofillAttempt));

      unmount();

      expect(cancelPasskeyCeremony).toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(window, "PublicKeyCredential");
    }
  });

  it("does not redirect when conditional mediation is unsupported", async () => {
    Object.defineProperty(window, "PublicKeyCredential", {
      value: { isConditionalMediationAvailable: () => Promise.resolve(false) },
      configurable: true,
    });
    try {
      render(<EmailLoginForm {...defaultProps} />);
      await waitFor(() =>
        expect(screen.getByPlaceholderText("auth.emailPlaceholder")).toBeInTheDocument(),
      );
      expect(authClient.signIn.passkey).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(window, "PublicKeyCredential");
    }
  });

  it("ignores rejected conditional mediation availability checks", async () => {
    Object.defineProperty(window, "PublicKeyCredential", {
      value: { isConditionalMediationAvailable: () => Promise.reject(new Error("unavailable")) },
      configurable: true,
    });
    try {
      render(<EmailLoginForm {...defaultProps} />);
      await waitFor(() =>
        expect(screen.getByPlaceholderText("auth.emailPlaceholder")).toBeInTheDocument(),
      );
      expect(authClient.signIn.passkey).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(window, "PublicKeyCredential");
    }
  });

  it("shows the last used badge when email was the last method", () => {
    render(<EmailLoginForm {...defaultProps} isLastUsed />);
    expect(screen.getByText("auth.lastUsed")).toHaveClass("pointer-events-none");
  });

  it("hides the last used badge by default", () => {
    render(<EmailLoginForm {...defaultProps} />);
    expect(screen.queryByText("auth.lastUsed")).not.toBeInTheDocument();
  });

  it("shows OTP form after successful email submission", async () => {
    render(<EmailLoginForm {...defaultProps} />);
    await submitEmail();
    expect(defaultProps.onShowOTPChange).toHaveBeenCalledWith(true);
  });

  it("allows editing email from OTP screen", async () => {
    render(<EmailLoginForm {...defaultProps} />);
    const user = await submitEmail();
    await user.click(screen.getByRole("button", { name: /edit email/i }));
    expect(defaultProps.onShowOTPChange).toHaveBeenCalledWith(false);
    expect(screen.getByText("auth.continueWithEmail")).toBeInTheDocument();
  });

  it("redirects to registration when user is not registered", async () => {
    vi.mocked(authClient.signIn.emailOtp).mockResolvedValue({
      error: null,
      data: { user: { registered: false } },
    });
    const { router } = render(<EmailLoginForm {...defaultProps} />);
    await submitEmail();
    await submitOTP();
    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith("/en-US/register?callbackUrl=%2Fplatform"),
    );
  });

  it("redirects to callback URL when user is registered", async () => {
    const { router } = render(<EmailLoginForm {...defaultProps} />);
    await submitEmail();
    await submitOTP();
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/platform"));
  });

  it("handles OTP verification error", async () => {
    vi.mocked(authClient.signIn.emailOtp).mockRejectedValue(new Error("Invalid code"));
    render(<EmailLoginForm {...defaultProps} />);
    await submitEmail();
    await submitOTP();
    await waitFor(() => expect(authClient.signIn.emailOtp).toHaveBeenCalled());
  });

  it("handles OTP verification error from response", async () => {
    vi.mocked(authClient.signIn.emailOtp).mockResolvedValue({
      error: { message: "Invalid OTP" },
      data: null,
    });
    const { router } = render(<EmailLoginForm {...defaultProps} />);
    await submitEmail();
    await submitOTP();
    await waitFor(() => expect(authClient.signIn.emailOtp).toHaveBeenCalled());
    expect(router.push).not.toHaveBeenCalled();
  });

  it("works without onShowOTPChange callback", async () => {
    render(<EmailLoginForm callbackUrl="/platform" locale="en-US" onShowOTPChange={undefined} />);
    await submitEmail();
    // No crash
  });

  it("does not show OTP form on email send error", async () => {
    vi.mocked(authClient.emailOtp.sendVerificationOtp).mockResolvedValue({
      error: { message: "Email failed" },
      data: null,
    });
    const user = userEvent.setup();
    render(<EmailLoginForm {...defaultProps} />);
    await user.type(screen.getByPlaceholderText("auth.emailPlaceholder"), "test@example.com");
    await user.click(screen.getByText("auth.continueWithEmail"));
    await waitFor(() => expect(authClient.emailOtp.sendVerificationOtp).toHaveBeenCalled());
    expect(screen.queryByText("auth.checkEmail")).not.toBeInTheDocument();
  });

  it("surfaces a field error when the email request throws", async () => {
    vi.mocked(authClient.emailOtp.sendVerificationOtp).mockRejectedValue(new Error("network"));
    const user = userEvent.setup();
    render(<EmailLoginForm {...defaultProps} />);
    await user.type(screen.getByPlaceholderText("auth.emailPlaceholder"), "test@example.com");
    await user.click(screen.getByText("auth.continueWithEmail"));
    await waitFor(() => expect(screen.getByText("auth.emailSendError")).toBeInTheDocument());
    expect(screen.queryByText("auth.checkEmail")).not.toBeInTheDocument();
  });

  it("disables submit button when email is invalid", async () => {
    const user = userEvent.setup();
    render(<EmailLoginForm {...defaultProps} />);
    await user.type(screen.getByPlaceholderText("auth.emailPlaceholder"), "invalid");
    await waitFor(() => expect(screen.getByText("auth.continueWithEmail")).toBeDisabled());
  });

  it("enables submit button when email is valid", async () => {
    const user = userEvent.setup();
    render(<EmailLoginForm {...defaultProps} />);
    await user.type(screen.getByPlaceholderText("auth.emailPlaceholder"), "test@example.com");
    await waitFor(() => expect(screen.getByText("auth.continueWithEmail")).not.toBeDisabled());
  });

  it("disables resend button during countdown", async () => {
    render(<EmailLoginForm {...defaultProps} />);
    await submitEmail();
    const resendButton = screen.getByRole("button", { name: /resend code/i });
    expect(resendButton).toBeDisabled();
    expect(resendButton.textContent).toContain("(30s)");
  });

  it("prevents double submission when already pending", async () => {
    vi.mocked(authClient.emailOtp.sendVerificationOtp).mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ data: null, error: null }), 100)),
    );
    const user = userEvent.setup();
    render(<EmailLoginForm {...defaultProps} />);
    await user.type(screen.getByPlaceholderText("auth.emailPlaceholder"), "test@example.com");
    const btn = screen.getByText("auth.continueWithEmail");
    await user.click(btn);
    await user.click(btn);
    await waitFor(() => expect(authClient.emailOtp.sendVerificationOtp).toHaveBeenCalledTimes(1));
  });

  it("handles resend code after countdown with error", async () => {
    render(<EmailLoginForm {...defaultProps} />);
    await submitEmail();

    vi.mocked(authClient.emailOtp.sendVerificationOtp).mockRejectedValue(
      new Error("Resend failed"),
    );
    vi.useFakeTimers();
    vi.advanceTimersByTime(30000);
    vi.useRealTimers();

    const user = userEvent.setup();
    const resendButton = screen.getByRole("button", { name: /resend code/i });
    await user.click(resendButton);
    await waitFor(() =>
      expect(authClient.emailOtp.sendVerificationOtp).toHaveBeenCalledWith({
        email: "test@example.com",
        type: "sign-in",
      }),
    );
  });
});
