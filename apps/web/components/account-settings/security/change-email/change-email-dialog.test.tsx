import { act, fireEvent, render, screen, userEvent, waitFor, within } from "@/test/test-utils";
import { I18nextProvider, useTranslation } from "react-i18next";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { revalidateAuth } from "~/app/actions/revalidate";

import { authClient } from "@repo/auth/client";
import * as translations from "@repo/i18n";
import { toast } from "@repo/ui/hooks/use-toast";

import english from "../../../../../../packages/i18n/locales/en-US/account.json";
import { ChangeEmailDialog } from "./change-email-dialog";

const CURRENT = "amara@knust.edu.gh";
const NEW = "amara@wur.nl";
const TAKEN = "lukas@wur.nl";
const NO_CODE_HINT =
  "No code after a minute? Check the address for typos. It may also not be available.";

function refusal(code: string | undefined, status = 400) {
  return { data: null, error: { code, message: "Refused", status, statusText: "Refused" } };
}

async function renderDialog() {
  const { createInstance } = await vi.importActual<typeof translations>("@repo/i18n");
  const i18n = createInstance();
  await i18n.init({
    lng: "en-US",
    defaultNS: "account",
    resources: { "en-US": { account: english } },
    interpolation: { escapeValue: false },
  });
  vi.spyOn(translations, "useTranslation").mockImplementation((ns = "account", options = {}) =>
    useTranslation(ns, options),
  );
  const result = render(
    <I18nextProvider i18n={i18n}>
      <ChangeEmailDialog currentEmail={CURRENT} />
    </I18nextProvider>,
  );
  return { ...result, trigger: within(result.container).getByRole("button") };
}

const dialog = () => within(screen.getByRole("dialog"));

async function openAndRequest(user: ReturnType<typeof userEvent.setup>, address: string) {
  const { trigger } = await renderDialog();
  await user.click(trigger);
  await user.type(dialog().getByLabelText("New email address"), address);
  await user.click(dialog().getByRole("button", { name: "Send code" }));
  return trigger;
}

const typeCode = (user: ReturnType<typeof userEvent.setup>, code: string) =>
  user.type(dialog().getByRole("textbox", { name: "Six-digit code" }), code);

describe("ChangeEmailDialog", () => {
  // The code field looks for password-manager badges by position, which jsdom cannot answer.
  const elementFromPoint = document.elementFromPoint;
  beforeAll(() => {
    document.elementFromPoint = () => null;
  });
  afterAll(() => {
    document.elementFromPoint = elementFromPoint;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("opens on the address step, naming the address that keeps working", async () => {
    const user = userEvent.setup();
    const { trigger } = await renderDialog();

    expect(trigger).toHaveTextContent("Change email");
    await user.click(trigger);

    expect(dialog().getByRole("heading", { name: "Change email address" })).toBeInTheDocument();
    expect(
      dialog().getByText(
        `Your current address, ${CURRENT}, keeps working until you enter the code.`,
      ),
    ).toBeInTheDocument();
    expect(dialog().queryByText(NO_CODE_HINT)).not.toBeInTheDocument();
  });

  it.each([
    ["not an address", "amara", "Enter a valid email address."],
    ["the current address", "  Amara@KNUST.edu.gh ", "That is already your email address."],
  ])("refuses %s without asking for a code", async (_case, typed, message) => {
    const user = userEvent.setup();
    await openAndRequest(user, typed);

    expect(await dialog().findByText(message)).toBeInTheDocument();
    expect(authClient.emailOtp.requestEmailChange).not.toHaveBeenCalled();
    expect(dialog().getByRole("heading", { name: "Change email address" })).toBeInTheDocument();
  });

  it("asks for a code for the lowercased address and shows the code step", async () => {
    const user = userEvent.setup();
    await openAndRequest(user, "  Amara@WUR.nl ");

    expect(await dialog().findByRole("heading", { name: "Enter the code" })).toBeInTheDocument();
    expect(authClient.emailOtp.requestEmailChange).toHaveBeenCalledExactlyOnceWith({
      newEmail: NEW,
    });
    expect(
      dialog().getByText(`We sent a code to ${NEW} if this address can be used.`),
    ).toBeInTheDocument();
  });

  // The server answers a taken address exactly as a free one; the dialog has no other path.
  it.each([NEW, TAKEN])(
    "shows the code step for every request answered with success: %s",
    async (address) => {
      const user = userEvent.setup();
      await openAndRequest(user, address);

      expect(await dialog().findByRole("heading", { name: "Enter the code" })).toBeInTheDocument();
      expect(
        dialog().getByText(`We sent a code to ${address} if this address can be used.`),
      ).toBeInTheDocument();
      expect(dialog().getByText(NO_CODE_HINT)).toBeInTheDocument();
      expect(dialog().queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it("stays on the code step with its message after a wrong code", async () => {
    vi.mocked(authClient.emailOtp.changeEmail).mockResolvedValueOnce(refusal("INVALID_OTP"));
    const user = userEvent.setup();
    await openAndRequest(user, NEW);
    await dialog().findByRole("heading", { name: "Enter the code" });

    await typeCode(user, "000000");

    expect(await dialog().findByRole("alert")).toHaveTextContent(
      "That code is not right. Check the latest email, or resend the code.",
    );
    expect(authClient.emailOtp.changeEmail).toHaveBeenCalledExactlyOnceWith({
      newEmail: NEW,
      otp: "000000",
    });
    expect(dialog().getByRole("heading", { name: "Enter the code" })).toBeInTheDocument();
    expect(dialog().getByText(NO_CODE_HINT)).toBeInTheDocument();
  });

  it("clears the message on the next attempt and finishes with both addresses", async () => {
    vi.mocked(authClient.emailOtp.changeEmail).mockResolvedValueOnce(refusal("INVALID_OTP"));
    const user = userEvent.setup();
    await openAndRequest(user, NEW);
    await dialog().findByRole("heading", { name: "Enter the code" });
    await typeCode(user, "000000");
    await dialog().findByRole("alert");

    const field = dialog().getByRole("textbox", { name: "Six-digit code" });
    await user.clear(field);
    await user.type(field, "482913");

    expect(
      await dialog().findByRole("heading", { name: "Email address changed" }),
    ).toBeInTheDocument();
    expect(
      dialog().getByText(
        `Sign-in codes and openJII emails now go to ${NEW}. Use it the next time you sign in. We told ${CURRENT} about the change.`,
      ),
    ).toBeInTheDocument();
    expect(dialog().queryByRole("alert")).not.toBeInTheDocument();
    expect(dialog().queryByText(NO_CODE_HINT)).not.toBeInTheDocument();
    expect(dialog().getByRole("button", { name: "Done" })).toHaveFocus();
  });

  /** A confirmation the test settles itself, to look at the dialog while it is in flight. */
  function heldConfirmation() {
    let settle: (answer: unknown) => void = () => undefined;
    vi.mocked(authClient.emailOtp.changeEmail).mockReturnValueOnce(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    return (answer: unknown) =>
      act(async () => {
        settle(answer);
        await Promise.resolve();
      });
  }

  it("holds Back, Resend and every way to close while the code is being confirmed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const settle = heldConfirmation();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await openAndRequest(user, NEW);
    await dialog().findByRole("heading", { name: "Enter the code" });
    for (let second = 0; second < 30; second++) {
      act(() => {
        vi.advanceTimersByTime(1000);
      });
    }

    await typeCode(user, "482913");

    expect(dialog().getByRole("button", { name: "Back" })).toBeDisabled();
    expect(dialog().getByRole("button", { name: /^Resend code/ })).toBeDisabled();
    await user.keyboard("{Escape}");
    await user.click(dialog().getByRole("button", { name: "Close" }));
    expect(dialog().getByRole("heading", { name: "Enter the code" })).toBeInTheDocument();

    await settle({ data: { status: true }, error: null });

    expect(
      await dialog().findByRole("heading", { name: "Email address changed" }),
    ).toBeInTheDocument();
  });

  it("lets Back and closing work again once a confirmation is refused", async () => {
    const settle = heldConfirmation();
    const user = userEvent.setup();
    const trigger = await openAndRequest(user, NEW);
    await dialog().findByRole("heading", { name: "Enter the code" });
    await typeCode(user, "000000");

    await settle(refusal("INVALID_OTP"));

    expect(await dialog().findByRole("alert")).toBeInTheDocument();
    expect(dialog().getByRole("button", { name: "Back" })).toBeEnabled();
    await user.click(dialog().getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();
  });

  /** On the code step with the resend wait over, and the next resend held until settled. */
  async function resendHeld(user: ReturnType<typeof userEvent.setup>) {
    let settle: (answer: unknown) => void = () => undefined;
    await openAndRequest(user, NEW);
    await dialog().findByRole("heading", { name: "Enter the code" });
    for (let second = 0; second < 30; second++) {
      act(() => {
        vi.advanceTimersByTime(1000);
      });
    }
    vi.mocked(authClient.emailOtp.requestEmailChange).mockReturnValueOnce(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    await user.click(dialog().getByRole("button", { name: /^Resend code/ }));
    return (answer: unknown) =>
      act(async () => {
        settle(answer);
        await Promise.resolve();
      });
  }

  // The page under an open dialog takes no pointer events, so the press is fired at it.
  const outsideClick = (_user: ReturnType<typeof userEvent.setup>) => {
    act(() => {
      fireEvent.pointerDown(document.body);
    });
    return Promise.resolve();
  };

  const waysOut = {
    Back: (user: ReturnType<typeof userEvent.setup>) =>
      user.click(dialog().getByRole("button", { name: "Back" })),
    Escape: (user: ReturnType<typeof userEvent.setup>) => user.keyboard("{Escape}"),
    "the close button": (user: ReturnType<typeof userEvent.setup>) =>
      user.click(dialog().getByRole("button", { name: "Close" })),
    "an outside click": outsideClick,
  };

  it.each(
    (Object.keys(waysOut) as (keyof typeof waysOut)[]).flatMap((way) =>
      (["succeeds", "is refused"] as const).map((outcome) => [way, outcome] as const),
    ),
  )(
    "holds every way out while a resend is pending, then gives way to %s once it %s",
    async (way, outcome) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      const settle = await resendHeld(user);

      expect(dialog().getByRole("button", { name: "Back" })).toBeDisabled();
      await user.keyboard("{Escape}");
      await user.click(dialog().getByRole("button", { name: "Close" }));
      await outsideClick(user);
      expect(dialog().getByRole("heading", { name: "Enter the code" })).toBeInTheDocument();

      await settle(
        outcome === "succeeds" ? { data: { success: true }, error: null } : refusal(undefined, 429),
      );
      await waitFor(() => expect(dialog().getByRole("button", { name: "Back" })).toBeEnabled());
      await waysOut[way](user);

      if (way === "Back") {
        expect(dialog().getByRole("heading", { name: "Change email address" })).toBeInTheDocument();
      } else {
        await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      }
    },
  );

  /** On the address step with the first send held until settled. */
  async function sendHeld(user: ReturnType<typeof userEvent.setup>) {
    let settle: (answer: unknown) => void = () => undefined;
    vi.mocked(authClient.emailOtp.requestEmailChange).mockReturnValueOnce(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    await openAndRequest(user, NEW);
    return (answer: unknown) =>
      act(async () => {
        settle(answer);
        await Promise.resolve();
      });
  }

  const firstSendWaysOut = {
    Cancel: async (user: ReturnType<typeof userEvent.setup>) => {
      // Once the code is sent the step is the code step, which goes back to the one with Cancel.
      const back = dialog().queryByRole("button", { name: "Back" });
      if (back) await user.click(back);
      await user.click(dialog().getByRole("button", { name: "Cancel" }));
    },
    Escape: (user: ReturnType<typeof userEvent.setup>) => user.keyboard("{Escape}"),
    "the close button": (user: ReturnType<typeof userEvent.setup>) =>
      user.click(dialog().getByRole("button", { name: "Close" })),
    "an outside click": outsideClick,
  };

  it.each(
    (Object.keys(firstSendWaysOut) as (keyof typeof firstSendWaysOut)[]).flatMap((way) =>
      (["succeeds", "is refused"] as const).map((outcome) => [way, outcome] as const),
    ),
  )(
    "holds every way out while the first code is being sent, then gives way to %s once it %s",
    async (way, outcome) => {
      const user = userEvent.setup();
      const settle = await sendHeld(user);

      expect(dialog().getByRole("button", { name: "Cancel" })).toBeDisabled();
      await user.keyboard("{Escape}");
      await user.click(dialog().getByRole("button", { name: "Close" }));
      await outsideClick(user);
      expect(dialog().getByRole("heading", { name: "Change email address" })).toBeInTheDocument();

      await settle(
        outcome === "succeeds" ? { data: { success: true }, error: null } : refusal(undefined, 429),
      );
      await dialog().findByRole("heading", {
        name: outcome === "succeeds" ? "Enter the code" : "Change email address",
      });
      await firstSendWaysOut[way](user);

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(authClient.emailOtp.requestEmailChange).toHaveBeenCalledTimes(1);
    },
  );

  it("hands on the address as submitted, though the field changed while the code was on its way", async () => {
    let settle: (answer: unknown) => void = () => undefined;
    vi.mocked(authClient.emailOtp.requestEmailChange).mockReturnValueOnce(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    const user = userEvent.setup();
    await openAndRequest(user, "Amara@WUR.nl");
    await user.type(dialog().getByLabelText("New email address"), "x");

    await act(async () => {
      settle({ data: { success: true }, error: null });
      await Promise.resolve();
    });
    await dialog().findByRole("heading", { name: "Enter the code" });
    await user.click(dialog().getByRole("button", { name: "Back" }));

    expect(dialog().getByLabelText("New email address")).toHaveValue("Amara@WUR.nl");
  });

  it("sends no code while a resend is pending, and takes the next one once it is in", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const settle = await resendHeld(user);

    await typeCode(user, "482913");

    expect(authClient.emailOtp.changeEmail).not.toHaveBeenCalled();
    expect(dialog().getByRole("button", { name: "Confirm" })).toBeDisabled();

    await settle({ data: { success: true }, error: null });
    await waitFor(() =>
      expect(dialog().getByRole("textbox", { name: "Six-digit code" })).toHaveValue(""),
    );
    await typeCode(user, "715204");

    expect(
      await dialog().findByRole("heading", { name: "Email address changed" }),
    ).toBeInTheDocument();
    expect(authClient.emailOtp.changeEmail).toHaveBeenCalledExactlyOnceWith({
      newEmail: NEW,
      otp: "715204",
    });
  });

  it("lets Confirm send the code typed meanwhile once a refused resend has settled", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const settle = await resendHeld(user);
    await typeCode(user, "482913");
    await user.click(dialog().getByRole("button", { name: "Confirm" }));
    expect(authClient.emailOtp.changeEmail).not.toHaveBeenCalled();

    await settle(refusal(undefined, 429));
    await waitFor(() => expect(dialog().getByRole("button", { name: "Confirm" })).toBeEnabled());
    await user.click(dialog().getByRole("button", { name: "Confirm" }));

    expect(
      await dialog().findByRole("heading", { name: "Email address changed" }),
    ).toBeInTheDocument();
    expect(authClient.emailOtp.changeEmail).toHaveBeenCalledExactlyOnceWith({
      newEmail: NEW,
      otp: "482913",
    });
  });

  it("resends the code, clears the field and waits thirty seconds again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    await openAndRequest(user, NEW);
    await dialog().findByRole("heading", { name: "Enter the code" });

    const resend = () => dialog().getByRole("button", { name: /^Resend code/ });
    expect(resend()).toBeDisabled();
    expect(resend()).toHaveTextContent("Resend code (30s)");

    for (let second = 0; second < 30; second++) {
      act(() => {
        vi.advanceTimersByTime(1000);
      });
    }
    expect(resend()).toBeEnabled();
    expect(resend()).toHaveTextContent(/^Resend code$/);

    await user.type(dialog().getByRole("textbox", { name: "Six-digit code" }), "12");
    await user.click(resend());

    await waitFor(() => expect(resend()).toBeDisabled());
    expect(authClient.emailOtp.requestEmailChange).toHaveBeenCalledTimes(2);
    expect(authClient.emailOtp.requestEmailChange).toHaveBeenLastCalledWith({ newEmail: NEW });
    expect(resend()).toHaveTextContent("Resend code (30s)");
    expect(dialog().getByRole("textbox", { name: "Six-digit code" })).toHaveValue("");
  });

  it("goes back to the address step keeping the address", async () => {
    const user = userEvent.setup();
    await openAndRequest(user, NEW);
    await dialog().findByRole("heading", { name: "Enter the code" });

    await user.click(dialog().getByRole("button", { name: "Back" }));

    expect(dialog().getByLabelText("New email address")).toHaveValue(NEW);
  });

  it("goes back to the address as it was typed, though the code went to it lowercased", async () => {
    const user = userEvent.setup();
    await openAndRequest(user, "Amara@WUR.nl");
    await dialog().findByRole("heading", { name: "Enter the code" });

    await user.click(dialog().getByRole("button", { name: "Back" }));

    expect(authClient.emailOtp.requestEmailChange).toHaveBeenCalledWith({ newEmail: NEW });
    expect(dialog().getByLabelText("New email address")).toHaveValue("Amara@WUR.nl");
  });

  it("starts again at an empty address step after being closed mid-way", async () => {
    const user = userEvent.setup();
    const trigger = await openAndRequest(user, NEW);
    await dialog().findByRole("heading", { name: "Enter the code" });

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(trigger).toHaveFocus();

    await user.click(trigger);
    expect(dialog().getByRole("heading", { name: "Change email address" })).toBeInTheDocument();
    expect(dialog().getByLabelText("New email address")).toHaveValue("");
  });

  it.each([
    ["asking for a code", "requestEmailChange"],
    ["confirming the code", "changeEmail"],
  ] as const)(
    "closes and offers a fresh sign-in when the session is too old for %s",
    async (_case, route) => {
      vi.mocked(authClient.emailOtp[route]).mockResolvedValueOnce(
        refusal("SESSION_NOT_FRESH", 403),
      );
      const user = userEvent.setup();
      const trigger = await openAndRequest(user, NEW);
      if (route === "changeEmail") {
        await dialog().findByRole("heading", { name: "Enter the code" });
        await typeCode(user, "482913");
      }

      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          description: "For your security, sign in again before changing how you sign in.",
          variant: "destructive",
        }),
      );
      expect(trigger).toBeInTheDocument();
    },
  );

  it("shows a request refused for any other reason under the address", async () => {
    vi.mocked(authClient.emailOtp.requestEmailChange).mockResolvedValueOnce(
      refusal(undefined, 429),
    );
    const user = userEvent.setup();
    await openAndRequest(user, NEW);

    expect(await dialog().findByRole("alert")).toHaveTextContent(
      "Too many attempts. Wait a minute and try again.",
    );
    expect(dialog().getByRole("heading", { name: "Change email address" })).toBeInTheDocument();
  });

  const GENERIC = "The address could not be changed. Try again, or use another address.";

  it("shows the generic message under the address when the request never reaches the server", async () => {
    vi.mocked(authClient.emailOtp.requestEmailChange).mockRejectedValueOnce(
      new TypeError("Failed to fetch"),
    );
    const user = userEvent.setup();
    await openAndRequest(user, NEW);

    expect(await dialog().findByRole("alert")).toHaveTextContent(GENERIC);
    expect(dialog().getByRole("heading", { name: "Change email address" })).toBeInTheDocument();
  });

  it.each([
    [
      "is refused",
      () => refusal(undefined, 429),
      "Too many attempts. Wait a minute and try again.",
    ],
    ["never reaches the server", () => Promise.reject(new TypeError("Failed to fetch")), GENERIC],
  ] as const)(
    "stays on the code step with its message when a resend %s",
    async (_case, answer, message) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await openAndRequest(user, NEW);
      await dialog().findByRole("heading", { name: "Enter the code" });
      for (let second = 0; second < 30; second++) {
        act(() => {
          vi.advanceTimersByTime(1000);
        });
      }
      vi.mocked(authClient.emailOtp.requestEmailChange).mockImplementationOnce(() =>
        Promise.resolve(answer()),
      );

      await user.click(dialog().getByRole("button", { name: /^Resend code/ }));

      expect(await dialog().findByRole("alert")).toHaveTextContent(message);
      expect(dialog().getByRole("heading", { name: "Enter the code" })).toBeInTheDocument();
    },
  );

  it("finishes on the done step without waiting on a refresh that never settles", async () => {
    vi.mocked(revalidateAuth).mockReturnValueOnce(new Promise<void>(() => undefined));
    const user = userEvent.setup();
    await openAndRequest(user, NEW);
    await dialog().findByRole("heading", { name: "Enter the code" });

    await typeCode(user, "482913");

    expect(
      await dialog().findByRole("heading", { name: "Email address changed" }),
    ).toBeInTheDocument();
  });

  it("finishes on the done step though the refresh after a confirmed change fails", async () => {
    vi.mocked(revalidateAuth).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const user = userEvent.setup();
    await openAndRequest(user, NEW);
    await dialog().findByRole("heading", { name: "Enter the code" });

    await typeCode(user, "482913");

    expect(
      await dialog().findByRole("heading", { name: "Email address changed" }),
    ).toBeInTheDocument();
    expect(dialog().queryByRole("alert")).not.toBeInTheDocument();
  });

  it("lets a confirmation that never reached the server be sent again with Confirm", async () => {
    vi.mocked(authClient.emailOtp.changeEmail).mockRejectedValueOnce(
      new TypeError("Failed to fetch"),
    );
    const user = userEvent.setup();
    await openAndRequest(user, NEW);
    await dialog().findByRole("heading", { name: "Enter the code" });
    await typeCode(user, "482913");

    expect(await dialog().findByRole("alert")).toHaveTextContent(GENERIC);
    await user.click(dialog().getByRole("button", { name: "Confirm" }));

    expect(
      await dialog().findByRole("heading", { name: "Email address changed" }),
    ).toBeInTheDocument();
    expect(authClient.emailOtp.changeEmail).toHaveBeenCalledTimes(2);
    expect(authClient.emailOtp.changeEmail).toHaveBeenLastCalledWith({
      newEmail: NEW,
      otp: "482913",
    });
  });
});
