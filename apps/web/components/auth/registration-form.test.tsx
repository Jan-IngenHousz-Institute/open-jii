import { createSession } from "@/test/factories";
import { droughtPath } from "@/test/public-home-fixtures";
import { fireEvent, render, screen, userEvent, waitFor } from "@/test/test-utils";
import { ORPCError } from "@orpc/client";
import { useRouter } from "next/navigation";
import { describe, it, expect, vi, beforeEach } from "vitest";

import { authClient } from "@repo/auth/client";

import { RegistrationForm } from "../auth/registration-form";

// --- Mocks ---
const pushMock = vi.fn();
const { mockSubscribeNewsletter, toastMock } = vi.hoisted(() => ({
  mockSubscribeNewsletter: vi.fn(),
  toastMock: vi.fn(),
}));

vi.mock("~/lib/orpc", () => ({
  orpc: {
    newsletter: {
      subscribeDirect: {
        mutationOptions: () => ({ mutationFn: mockSubscribeNewsletter }),
      },
      getStatus: { key: () => ["newsletter", "getStatus"] },
    },
    notifications: { key: () => ["notifications"] },
  },
}));

vi.mock("@repo/ui/hooks/use-toast", () => ({ toast: toastMock }));

const createUserProfileMock = vi.fn();
vi.mock("~/hooks/profile/useCreateUserProfile/useCreateUserProfile", () => ({
  useCreateUserProfile: (opts: { onSuccess?: () => Promise<void> | void }) => ({
    mutateAsync: async (args: unknown) => {
      const result = createUserProfileMock(args) as unknown;
      if (result instanceof Promise) {
        await result;
      }
      // simulate success callback
      if (opts.onSuccess) await Promise.resolve(opts.onSuccess());
      return Promise.resolve();
    },
  }),
}));

const termsData = {
  version: "master:terms1:en-US:2026-03-01T09:00:00.000Z",
  title: "Terms and Conditions",
  content: "Mock terms content",
};

describe("RegistrationForm", () => {
  const defaultProps = {
    callbackUrl: "/dashboard",
    termsData,
    userEmail: "test@example.com",
  };

  beforeEach(() => {
    vi.mocked(useRouter).mockReturnValue({ push: pushMock } as unknown as ReturnType<
      typeof useRouter
    >);
    vi.mocked(authClient.getSession).mockResolvedValue({ data: createSession(), error: null });
    createUserProfileMock.mockResolvedValue(undefined);
    mockSubscribeNewsletter.mockResolvedValue({ status: "subscribed" });
  });

  it("renders the registration form with title and description", () => {
    render(<RegistrationForm {...defaultProps} />);

    expect(screen.getByText("registration.title")).toBeInTheDocument();
    expect(screen.getByText("registration.description")).toBeInTheDocument();
  });

  it("renders all input fields", () => {
    render(<RegistrationForm {...defaultProps} />);

    expect(screen.getByLabelText("registration.firstName")).toBeInTheDocument();
    expect(screen.getByLabelText("registration.lastName")).toBeInTheDocument();
  });

  it("renders the terms and conditions section", async () => {
    render(<RegistrationForm {...defaultProps} />);

    expect(screen.getByText("auth.termsPrefix")).toBeInTheDocument();
    const trigger = screen.getByText("auth.terms");
    expect(trigger).toBeInTheDocument();

    // open the dialog
    const user = userEvent.setup();
    await user.click(trigger);

    await waitFor(() => {
      expect(screen.getByText("Terms and Conditions")).toBeInTheDocument();
      expect(screen.getByText("Mock terms content")).toBeInTheDocument();
    });
  });

  it("renders a full-width submit button on the stock button shape", () => {
    render(<RegistrationForm {...defaultProps} />);

    const button = screen.getByRole("button", { name: "registration.register" });
    expect(button).toBeInTheDocument();
    // Width is the form's layout decision; height and radius are the button's
    // own and come from the primitive.
    expect(button).toHaveClass("w-full", "h-9", "rounded-md");
    expect(button).toHaveAttribute("type", "submit");
  });

  it("shows validation error if terms are not accepted", async () => {
    render(<RegistrationForm {...defaultProps} />);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("registration.firstName"), "Alice");
    await user.type(screen.getByLabelText("registration.lastName"), "Smith");

    await user.click(screen.getByRole("button", { name: "registration.register" }));

    await waitFor(() => {
      expect(screen.getByText("registration.acceptTermsError")).toBeInTheDocument();
    });
    expect(createUserProfileMock).not.toHaveBeenCalled();
  });

  it("submits form successfully when terms are accepted", async () => {
    render(<RegistrationForm {...defaultProps} />);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("registration.firstName"), "Jane");
    await user.type(screen.getByLabelText("registration.lastName"), "Doe");

    await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
    await user.click(screen.getByRole("button", { name: "registration.register" }));

    await waitFor(() => {
      expect(createUserProfileMock).toHaveBeenCalledWith({
        firstName: "Jane",
        lastName: "Doe",
        avatarUrl: null,
        acceptedTerms: true,
        termsVersion: termsData.version,
      });
    });
  });

  it("refreshes the session and pushes router after successful registration", async () => {
    render(<RegistrationForm {...defaultProps} />);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("registration.firstName"), "Bob");
    await user.type(screen.getByLabelText("registration.lastName"), "Builder");

    await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
    await user.click(screen.getByRole("button", { name: "registration.register" }));

    await waitFor(() => {
      expect(createUserProfileMock).toHaveBeenCalled();
      expect(authClient.getSession).toHaveBeenCalledWith({ query: { disableCookieCache: true } });
      expect(pushMock).toHaveBeenCalledWith("/dashboard");
    });
  });

  it("subscribes to the newsletter when the user opts in", async () => {
    render(<RegistrationForm {...defaultProps} />);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("registration.firstName"), "News");
    await user.type(screen.getByLabelText("registration.lastName"), "Reader");
    await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
    await user.click(screen.getByRole("checkbox", { name: "registration.newsletterOptIn" }));
    await user.click(screen.getByRole("button", { name: "registration.register" }));

    await waitFor(() => {
      expect(mockSubscribeNewsletter).toHaveBeenCalledTimes(1);
      expect(pushMock).toHaveBeenCalledWith("/dashboard");
    });
    expect(createUserProfileMock.mock.invocationCallOrder[0]).toBeLessThan(
      mockSubscribeNewsletter.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it("waits for the newsletter subscription before returning to Equipment", async () => {
    let completeSubscription: () => void = () => undefined;
    const subscription = new Promise<undefined>((resolve) => {
      completeSubscription = () => resolve(undefined);
    });
    mockSubscribeNewsletter.mockReturnValueOnce(subscription);
    const callbackUrl = "http://localhost:3100/login/openjii";
    render(<RegistrationForm {...defaultProps} callbackUrl={callbackUrl} />);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("registration.firstName"), "News");
    await user.type(screen.getByLabelText("registration.lastName"), "Reader");
    await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
    await user.click(screen.getByRole("checkbox", { name: "registration.newsletterOptIn" }));
    await user.click(screen.getByRole("button", { name: "registration.register" }));

    await waitFor(() => expect(mockSubscribeNewsletter).toHaveBeenCalledTimes(1));
    expect(pushMock).not.toHaveBeenCalled();
    completeSubscription();
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(callbackUrl));
  });

  it("stops waiting for a hung newsletter subscription after 5 s", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      mockSubscribeNewsletter.mockReturnValueOnce(new Promise(() => undefined));
      const callbackUrl = "http://localhost:3100/login/openjii";
      render(<RegistrationForm {...defaultProps} callbackUrl={callbackUrl} />);

      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.type(screen.getByLabelText("registration.firstName"), "News");
      await user.type(screen.getByLabelText("registration.lastName"), "Reader");
      await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
      await user.click(screen.getByRole("checkbox", { name: "registration.newsletterOptIn" }));
      await user.click(screen.getByRole("button", { name: "registration.register" }));

      await waitFor(() => expect(mockSubscribeNewsletter).toHaveBeenCalledTimes(1));
      await vi.advanceTimersByTimeAsync(4_000);
      expect(pushMock).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1_500);
      await waitFor(() => expect(pushMock).toHaveBeenCalledWith(callbackUrl));
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not hold a same-origin destination for the newsletter subscription", async () => {
    mockSubscribeNewsletter.mockReturnValueOnce(new Promise(() => undefined));
    render(<RegistrationForm {...defaultProps} />);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("registration.firstName"), "News");
    await user.type(screen.getByLabelText("registration.lastName"), "Reader");
    await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
    await user.click(screen.getByRole("checkbox", { name: "registration.newsletterOptIn" }));
    await user.click(screen.getByRole("button", { name: "registration.register" }));

    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/dashboard"));
    expect(mockSubscribeNewsletter).toHaveBeenCalledTimes(1);
  });

  it("does not call the newsletter endpoint when the user leaves the opt-in unchecked", async () => {
    render(<RegistrationForm {...defaultProps} />);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("registration.firstName"), "No");
    await user.type(screen.getByLabelText("registration.lastName"), "Newsletter");
    await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
    await user.click(screen.getByRole("button", { name: "registration.register" }));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/dashboard");
    });
    expect(mockSubscribeNewsletter).not.toHaveBeenCalled();
  });

  it("completes registration when the newsletter subscription fails", async () => {
    mockSubscribeNewsletter.mockRejectedValueOnce(new Error("Mailchimp unavailable"));
    render(
      <RegistrationForm {...defaultProps} callbackUrl="http://localhost:3100/login/openjii" />,
    );

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("registration.firstName"), "Still");
    await user.type(screen.getByLabelText("registration.lastName"), "Registered");
    await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
    await user.click(screen.getByRole("checkbox", { name: "registration.newsletterOptIn" }));
    await user.click(screen.getByRole("button", { name: "registration.register" }));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("http://localhost:3100/login/openjii");
      expect(toastMock).toHaveBeenCalledWith({
        description: "registration.newsletterOptInError",
      });
    });
  });

  it("shows forgotten-email guidance when the subscription is rejected as forgotten", async () => {
    mockSubscribeNewsletter.mockRejectedValueOnce(
      new ORPCError("BAD_REQUEST", {
        message: "forgotten",
        data: { code: "MAILCHIMP_FORGOTTEN_EMAIL" },
      }),
    );
    render(<RegistrationForm {...defaultProps} />);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("registration.firstName"), "Forgotten");
    await user.type(screen.getByLabelText("registration.lastName"), "Reader");
    await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
    await user.click(screen.getByRole("checkbox", { name: "registration.newsletterOptIn" }));
    await user.click(screen.getByRole("button", { name: "registration.register" }));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/dashboard");
      expect(toastMock).toHaveBeenCalledWith({
        description: "registration.newsletterForgottenEmail",
      });
    });
  });

  it.each([
    ["http://localhost:3100/login/openjii", "http://localhost:3100/login/openjii"],
    ["https://example.com", "/platform"],
    [`/en-US${droughtPath}`, `/en-US${droughtPath}`],
  ])("validates the registration return address %s", async (callbackUrl, expected) => {
    render(<RegistrationForm {...defaultProps} callbackUrl={callbackUrl} />);
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("registration.firstName"), "Test");
    await user.type(screen.getByLabelText("registration.lastName"), "Researcher");
    await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
    await user.click(screen.getByRole("button", { name: "registration.register" }));
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith(expected));
  });

  it("pushes to default '/' when callbackUrl is undefined", async () => {
    // With no callbackUrl the form falls back to `router.push(callbackUrl ?? "/platform")`.

    // Let's stick to what the code says.

    render(<RegistrationForm termsData={termsData} userEmail="test@example.com" />);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("registration.firstName"), "No");
    await user.type(screen.getByLabelText("registration.lastName"), "Callback");

    await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
    await user.click(screen.getByRole("button", { name: "registration.register" }));

    await waitFor(() => {
      expect(createUserProfileMock).toHaveBeenCalled();
      expect(pushMock).toHaveBeenCalledWith("/platform");
    });
  });

  it("renders with different locale", () => {
    const props = { ...defaultProps, locale: "de-DE" };
    render(<RegistrationForm {...props} />);

    expect(screen.getByText("registration.title")).toBeInTheDocument();
  });

  it("renders inputs empty and checkbox unchecked by default", () => {
    render(<RegistrationForm {...defaultProps} />);

    expect(screen.getByLabelText("registration.firstName")).toHaveValue("");
    expect(screen.getByLabelText("registration.lastName")).toHaveValue("");
    expect(screen.getByRole("checkbox", { name: "registration.acceptTerms" })).not.toBeChecked();
    expect(
      screen.getByRole("checkbox", { name: "registration.newsletterOptIn" }),
    ).not.toBeChecked();
  });

  it("renders the submit button enabled by default", () => {
    render(<RegistrationForm {...defaultProps} />);

    const submit = screen.getByRole("button", { name: "registration.register" });
    expect(submit).not.toBeDisabled();
  });

  it("renders terms link with correct structure", () => {
    render(<RegistrationForm {...defaultProps} />);

    const termsTrigger = screen.getByText("auth.terms");
    const closestAnchorOrButton = termsTrigger.closest("a,button");
    expect(closestAnchorOrButton).toBeTruthy();
    // The link treatment comes from the button primitive's `link` variant, so
    // assert that recipe rather than the classes the call site used to carry.
    expect(closestAnchorOrButton).toHaveClass("text-primary", "underline-offset-4");
  });

  it("renders custom terms data when provided", async () => {
    const user = userEvent.setup();
    const customTermsData = { ...termsData, title: "Custom Terms", content: "Custom content" };
    render(<RegistrationForm {...defaultProps} termsData={customTermsData} />);

    await user.click(screen.getByText("auth.terms")); // open dialog

    expect(await screen.findByText("Custom Terms")).toBeInTheDocument();
    expect(await screen.findByText("Custom content")).toBeInTheDocument();
  });

  it("does not register against unavailable terms", async () => {
    const user = userEvent.setup();
    render(<RegistrationForm {...defaultProps} termsData={{ ...termsData, version: null }} />);
    await user.type(screen.getByLabelText("registration.firstName"), "Jane");
    await user.type(screen.getByLabelText("registration.lastName"), "Doe");
    await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
    await user.click(screen.getByRole("button", { name: "registration.register" }));
    expect(await screen.findByText("errors.termsUnavailable")).toBeInTheDocument();
    expect(createUserProfileMock).not.toHaveBeenCalled();
  });

  it.each([
    [
      "cannot be read",
      {
        data: null,
        error: { message: "Server error", status: 500, statusText: "Internal Server Error" },
      },
    ],
    [
      "is still unregistered",
      { data: createSession({ user: { registered: false } }), error: null },
    ],
  ])("stays on the form when the refreshed session %s", async (_, session) => {
    vi.mocked(authClient.getSession).mockResolvedValueOnce(session);

    render(<RegistrationForm {...defaultProps} />);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("registration.firstName"), "Test");
    await user.type(screen.getByLabelText("registration.lastName"), "User");

    await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
    await user.click(screen.getByRole("button", { name: "registration.register" }));

    await waitFor(() => {
      expect(createUserProfileMock).toHaveBeenCalled();
      expect(toastMock).toHaveBeenCalledWith({ description: "registration.errorMessage" });
    });

    expect(pushMock).not.toHaveBeenCalled();
    const retry = screen.getByRole("button", { name: "registration.register" });
    await waitFor(() => expect(retry).toBeEnabled());
    await user.click(retry);
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/dashboard"));
  });

  it("handles form submission error and resets pending state", async () => {
    // Create a mock that throws an error
    createUserProfileMock.mockRejectedValue(new Error("Network error"));

    render(<RegistrationForm {...defaultProps} />);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("registration.firstName"), "Error");
    await user.type(screen.getByLabelText("registration.lastName"), "Test");

    await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
    const submitButton = screen.getByRole("button", { name: "registration.register" });

    expect(submitButton).not.toBeDisabled();

    await user.click(submitButton);

    // Button should be disabled during submission
    await waitFor(() => {
      expect(createUserProfileMock).toHaveBeenCalled();
    });

    // After error, button should be enabled again (finally block)
    await waitFor(() => {
      expect(submitButton).not.toBeDisabled();
    });
  });

  it("prevents multiple submissions when already pending", async () => {
    // A gate the test releases, not a fixed timer: a loaded runner can spend longer
    // between the two clicks than any wall-clock window, and once the mutation
    // settles the button re-enables and the second click is a real second submit.
    let releaseProfile: () => void = () => undefined;
    createUserProfileMock.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          releaseProfile = () => resolve();
        }),
    );

    render(<RegistrationForm {...defaultProps} />);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("registration.firstName"), "Multi");
    await user.type(screen.getByLabelText("registration.lastName"), "Submit");

    await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
    const submitButton = screen.getByRole("button", { name: "registration.register" });

    // First click
    await user.click(submitButton);

    await waitFor(() => {
      expect(submitButton).toBeDisabled();
    });

    // Second click while pending
    await user.click(submitButton);

    expect(createUserProfileMock).toHaveBeenCalledTimes(1);

    // Settle the submission so the form is not left mid-flight for the next test.
    releaseProfile();
    await waitFor(() => {
      expect(submitButton).not.toBeDisabled();
    });
  });

  it("shows validation error if firstName is too short", async () => {
    render(<RegistrationForm {...defaultProps} />);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("registration.firstName"), "A");
    await user.type(screen.getByLabelText("registration.lastName"), "Smith");
    await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
    await user.click(screen.getByRole("button", { name: "registration.register" }));

    await waitFor(() => {
      expect(screen.getByText("registration.firstNameError")).toBeInTheDocument();
    });
    expect(createUserProfileMock).not.toHaveBeenCalled();
  });

  it("shows validation error if lastName is too short", async () => {
    render(<RegistrationForm {...defaultProps} />);

    const user = userEvent.setup();
    await user.type(screen.getByLabelText("registration.firstName"), "Alice");
    await user.type(screen.getByLabelText("registration.lastName"), "S");
    await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
    await user.click(screen.getByRole("button", { name: "registration.register" }));

    await waitFor(() => {
      expect(screen.getByText("registration.lastNameError")).toBeInTheDocument();
    });
    expect(createUserProfileMock).not.toHaveBeenCalled();
  });

  it("shows email field when userEmail is not a valid email", () => {
    render(<RegistrationForm termsData={termsData} userEmail="not-an-email" />);

    expect(screen.getByLabelText("registration.email")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "registration.continueWithEmailVerification" }),
    ).toBeInTheDocument();
  });

  describe("emailOnly mode", () => {
    it("renders emailOnly title and description", () => {
      render(<RegistrationForm termsData={termsData} emailOnly />);

      expect(screen.getByText("registration.emailOnlyTitle")).toBeInTheDocument();
      expect(screen.getByText("registration.emailOnlyDescription")).toBeInTheDocument();
    });

    it("does not render name or terms fields", () => {
      render(<RegistrationForm termsData={termsData} emailOnly />);

      expect(screen.queryByLabelText("registration.firstName")).not.toBeInTheDocument();
      expect(screen.queryByLabelText("registration.lastName")).not.toBeInTheDocument();
      expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    });

    it("shows validation error for empty email", async () => {
      const user = userEvent.setup();
      render(<RegistrationForm termsData={termsData} emailOnly />);

      await user.click(
        screen.getByRole("button", { name: "registration.continueWithEmailVerification" }),
      );

      await waitFor(() => {
        expect(screen.getByText("auth.emailRequired")).toBeInTheDocument();
      });
    });

    it("shows validation error for invalid email format", async () => {
      const user = userEvent.setup();
      render(<RegistrationForm termsData={termsData} emailOnly />);

      await user.type(screen.getByLabelText("registration.email"), "notanemail");

      // fireEvent.submit bypasses HTML5 email validation in jsdom and is auto-wrapped in act.
      const form = screen
        .getByRole("button", { name: "registration.continueWithEmailVerification" })
        .closest("form");
      if (!form) throw new Error("form not found");
      fireEvent.submit(form);

      await waitFor(() => {
        expect(screen.getByText("registration.emailInvalid")).toBeInTheDocument();
      });
    });

    it("transitions to OTP step after submitting a valid email", async () => {
      const user = userEvent.setup();
      render(<RegistrationForm termsData={termsData} emailOnly />);

      await user.type(screen.getByLabelText("registration.email"), "user@example.com");
      await user.click(
        screen.getByRole("button", { name: "registration.continueWithEmailVerification" }),
      );

      await waitFor(() => {
        expect(screen.getByText("auth.checkEmail")).toBeInTheDocument();
      });
      expect(authClient.emailOtp.requestEmailChange).toHaveBeenCalledWith({
        newEmail: "user@example.com",
      });
    });

    it("sets email field error when sendOtp fails", async () => {
      vi.mocked(authClient.emailOtp.requestEmailChange).mockResolvedValue({
        data: null,
        error: { message: "Too many requests", status: 429, statusText: "Too Many Requests" },
      });

      const user = userEvent.setup();
      render(<RegistrationForm termsData={termsData} emailOnly />);

      await user.type(screen.getByLabelText("registration.email"), "user@example.com");
      await user.click(
        screen.getByRole("button", { name: "registration.continueWithEmailVerification" }),
      );

      await waitFor(() => {
        expect(screen.getByText("Too many requests")).toBeInTheDocument();
      });
      expect(screen.queryByText("auth.checkEmail")).not.toBeInTheDocument();
    });

    it("returns to email form when edit email button is clicked", async () => {
      render(<RegistrationForm termsData={termsData} emailOnly />);

      const user = userEvent.setup();
      await user.type(screen.getByLabelText("registration.email"), "user@example.com");
      await user.click(
        screen.getByRole("button", { name: "registration.continueWithEmailVerification" }),
      );

      await waitFor(() => {
        expect(screen.getByText("auth.checkEmail")).toBeInTheDocument();
      });

      await user.click(screen.getByRole("button", { name: "Edit email address" }));

      await waitFor(() => {
        expect(screen.queryByText("auth.checkEmail")).not.toBeInTheDocument();
        expect(screen.getByLabelText("registration.email")).toBeInTheDocument();
      });
    });

    async function reachCodeStep(user: ReturnType<typeof userEvent.setup>) {
      await user.type(screen.getByLabelText("registration.email"), "carol@uni.edu");
      await user.click(
        screen.getByRole("button", { name: "registration.continueWithEmailVerification" }),
      );
      await waitFor(() => expect(screen.getByText("auth.checkEmail")).toBeInTheDocument());
    }

    // The code field has no label; on the code step it is the only text field. Its value is set
    // rather than typed: focusing it starts input-otp's timer, which calls a layout API jsdom lacks.
    function enterCode(code: string) {
      fireEvent.change(screen.getByRole("textbox"), { target: { value: code } });
    }

    async function submitCode(user: ReturnType<typeof userEvent.setup>) {
      await user.click(
        await screen.findByRole("button", { name: "registration.verifyAndRegister" }),
      );
    }

    it("proves the address with its code, then completes registration", async () => {
      const user = userEvent.setup();
      render(<RegistrationForm termsData={termsData} emailOnly callbackUrl="/platform" />);
      await reachCodeStep(user);

      enterCode("123456");
      await submitCode(user);

      await waitFor(() =>
        expect(authClient.emailOtp.changeEmail).toHaveBeenCalledWith({
          newEmail: "carol@uni.edu",
          otp: "123456",
        }),
      );
      await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/platform"));
      expect(authClient.getSession).toHaveBeenCalledWith({ query: { disableCookieCache: true } });
      expect(createUserProfileMock).not.toHaveBeenCalled();
    });

    it("shows the server's answer to a wrong code and stays on the code step", async () => {
      vi.mocked(authClient.emailOtp.changeEmail).mockResolvedValue({
        data: null,
        error: {
          code: "INVALID_OTP",
          message: "Invalid OTP",
          status: 400,
          statusText: "Bad Request",
        },
      });
      const user = userEvent.setup();
      render(<RegistrationForm termsData={termsData} emailOnly />);
      await reachCodeStep(user);

      enterCode("000000");
      await submitCode(user);

      expect(await screen.findByText("Invalid OTP")).toBeInTheDocument();
      expect(authClient.getSession).not.toHaveBeenCalled();
    });

    it.each([false, true])(
      "retries the profile without confirming the address again (email refreshed: %s)",
      async (refreshed) => {
        createUserProfileMock.mockRejectedValueOnce(new Error("Network error"));
        const user = userEvent.setup();
        const { rerender } = render(
          <RegistrationForm termsData={termsData} callbackUrl="/platform" />,
        );
        await user.type(screen.getByLabelText("registration.firstName"), "Carol");
        await user.type(screen.getByLabelText("registration.lastName"), "Ndlovu");
        await user.click(screen.getByRole("checkbox", { name: "registration.acceptTerms" }));
        await reachCodeStep(user);
        expect(screen.getByRole("button", { name: /resend code/i })).toBeInTheDocument();

        // A complete code submits the form by itself.
        enterCode("123456");
        await waitFor(() => expect(createUserProfileMock).toHaveBeenCalledTimes(1));
        await waitFor(() =>
          expect(toastMock).toHaveBeenCalledWith({ description: "registration.errorMessage" }),
        );
        // The account has taken the address, so it can no longer be edited or sent a new code.
        expect(screen.getByText("carol@uni.edu")).toBeInTheDocument();
        expect(screen.queryByRole("button", { name: "Edit email address" })).toBeNull();
        expect(screen.queryByRole("button", { name: /resend code/i })).toBeNull();

        if (refreshed) {
          rerender(
            <RegistrationForm
              termsData={{ ...termsData, version: "master:terms1:en-US:2026-03-02T09:00:00.000Z" }}
              callbackUrl="/platform"
              userEmail="carol@uni.edu"
            />,
          );
          expect(screen.getByLabelText("registration.firstName")).toHaveValue("Carol");
          expect(screen.getByLabelText("registration.lastName")).toHaveValue("Ndlovu");
          expect(screen.getByRole("checkbox", { name: "registration.acceptTerms" })).toBeChecked();
          await user.click(screen.getByRole("button", { name: "registration.register" }));
        } else {
          await submitCode(user);
        }

        await waitFor(() => expect(createUserProfileMock).toHaveBeenCalledTimes(2));
        expect(createUserProfileMock).toHaveBeenLastCalledWith(
          expect.objectContaining({
            firstName: "Carol",
            lastName: "Ndlovu",
            acceptedTerms: true,
            termsVersion: termsData.version,
          }),
        );
        expect(authClient.emailOtp.changeEmail).toHaveBeenCalledTimes(1);
        expect(authClient.emailOtp.requestEmailChange).toHaveBeenCalledTimes(1);
        await waitFor(() => expect(pushMock).toHaveBeenCalledWith("/platform"));
      },
    );

    it("shows that the address belongs to another account and sends no code", async () => {
      vi.mocked(authClient.emailOtp.requestEmailChange).mockResolvedValue({
        data: null,
        error: {
          message: "This email is already associated with another account",
          status: 400,
          statusText: "Bad Request",
        },
      });
      const user = userEvent.setup();
      render(<RegistrationForm termsData={termsData} emailOnly />);

      await user.type(screen.getByLabelText("registration.email"), "taken@uni.edu");
      await user.click(
        screen.getByRole("button", { name: "registration.continueWithEmailVerification" }),
      );

      expect(
        await screen.findByText("This email is already associated with another account"),
      ).toBeInTheDocument();
      expect(screen.queryByText("auth.checkEmail")).not.toBeInTheDocument();
    });
  });
});
