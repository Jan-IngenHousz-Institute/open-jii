import { createMacro } from "@/test/factories";
import { server } from "@/test/msw/server";
import { render, screen, userEvent, waitFor } from "@/test/test-utils";
import { describe, it, expect, vi, beforeEach } from "vitest";

import { contract } from "@repo/api/contract";

import { ProtocolCompatibleMacrosCard } from "../protocol-compatible-macros-card";

const PROTO_ID = "00000000-0000-0000-0000-000000000001";
const MACRO_ID_1 = "00000000-0000-0000-0000-000000000010";
const MACRO_ID_2 = "00000000-0000-0000-0000-000000000020";
const MACRO_ID_3 = "00000000-0000-0000-0000-000000000030";
const CREATOR_ID = "00000000-0000-0000-0000-000000000099";

const defaultCompatibleMacros = [
  {
    protocolId: PROTO_ID,
    macro: {
      id: MACRO_ID_1,
      name: "Temperature Plot",
      filename: "temp.py",
      language: "python" as const,
      createdBy: CREATOR_ID,
    },
    addedAt: "2024-01-01T00:00:00.000Z",
  },
  {
    protocolId: PROTO_ID,
    macro: {
      id: MACRO_ID_2,
      name: "Humidity Analysis",
      filename: "humid.r",
      language: "r" as const,
      createdBy: CREATOR_ID,
    },
    addedAt: "2024-01-01T00:00:00.000Z",
  },
];

describe("<ProtocolCompatibleMacrosCard />", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    server.mount(contract.protocols.listCompatibleMacros, {
      body: defaultCompatibleMacros,
    });
    server.mount(contract.protocols.addCompatibleMacros, { body: [] });
    server.mount(contract.protocols.removeCompatibleMacro, {});
    server.mount(contract.macros.listMacros, {
      body: [
        createMacro({ id: MACRO_ID_1, name: "Temperature Plot", language: "python" }),
        createMacro({ id: MACRO_ID_2, name: "Humidity Analysis", language: "r" }),
        createMacro({ id: MACRO_ID_3, name: "Statistical Summary", language: "javascript" }),
      ],
    });
  });

  it("should show loading state", () => {
    server.mount(contract.protocols.listCompatibleMacros, { body: [], delay: 999_999 });

    render(<ProtocolCompatibleMacrosCard protocolId={PROTO_ID} />);

    expect(screen.getByText("common.loading")).toBeInTheDocument();
  });

  it("should show 'no compatible macros' when list is empty", async () => {
    server.mount(contract.protocols.listCompatibleMacros, { body: [] });

    render(<ProtocolCompatibleMacrosCard protocolId={PROTO_ID} />);

    await waitFor(() => {
      expect(screen.getByText("protocolSettings.noCompatibleMacros")).toBeInTheDocument();
    });
  });

  it("should render linked macros with names and language", async () => {
    render(<ProtocolCompatibleMacrosCard protocolId={PROTO_ID} />);

    await waitFor(() => {
      expect(screen.getByText("Temperature Plot")).toBeInTheDocument();
    });
    expect(screen.getByText("Python")).toBeInTheDocument();
    expect(screen.getByText("Humidity Analysis")).toBeInTheDocument();
    expect(screen.getByText("R")).toBeInTheDocument();
  });

  it("should render macro links with correct hrefs", async () => {
    render(<ProtocolCompatibleMacrosCard protocolId={PROTO_ID} />);

    await waitFor(() => {
      expect(screen.getByText("Temperature Plot")).toBeInTheDocument();
    });

    const links = screen.getAllByRole("link");
    const macro1Links = links.filter((l) => l.getAttribute("href")?.includes(MACRO_ID_1));
    expect(macro1Links.length).toBeGreaterThan(0);
    expect(macro1Links[0]).toHaveAttribute("href", `/en-US/platform/macros/${MACRO_ID_1}`);

    const externalLinks = screen.getAllByRole("link", {
      name: "protocolSettings.openCompatibleMacro",
    });
    expect(externalLinks[0]).toHaveAttribute("target", "_blank");
    expect(externalLinks[0]).not.toHaveClass("opacity-0");

    externalLinks[0]?.focus();
    expect(externalLinks[0]).toHaveFocus();
  });

  it("should expose removal on hover, keyboard focus, and coarse pointers", async () => {
    render(<ProtocolCompatibleMacrosCard protocolId={PROTO_ID} />);

    await screen.findByText("Temperature Plot");

    const removeButtons = screen.getAllByRole("button", {
      name: "protocolSettings.removeCompatibleMacro",
    });
    expect(removeButtons).toHaveLength(2);

    for (const button of removeButtons) {
      expect(button).toHaveClass(
        "opacity-0",
        "group-hover:opacity-100",
        "group-focus-within:opacity-100",
        "focus-visible:opacity-100",
        "[@media(pointer:coarse)]:opacity-100",
      );
    }

    removeButtons[0]?.focus();
    expect(removeButtons[0]).toHaveFocus();
  });

  it("should call remove mutation from the keyboard", async () => {
    const removeSpy = server.mount(contract.protocols.removeCompatibleMacro, {});
    const user = userEvent.setup();

    render(<ProtocolCompatibleMacrosCard protocolId={PROTO_ID} />);

    await waitFor(() => {
      expect(screen.getByText("Temperature Plot")).toBeInTheDocument();
    });

    const removeButtons = screen.getAllByRole("button", {
      name: "protocolSettings.removeCompatibleMacro",
    });
    removeButtons[0]?.focus();
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(removeSpy.callCount).toBe(1);
    });
    expect(removeSpy.params).toMatchObject({ id: PROTO_ID, macroId: MACRO_ID_1 });
  });

  it("should call remove mutation for specific macro when its X button is clicked", async () => {
    const removeSpy = server.mount(contract.protocols.removeCompatibleMacro, {});

    render(<ProtocolCompatibleMacrosCard protocolId={PROTO_ID} />);

    await waitFor(() => {
      expect(screen.getByText("Humidity Analysis")).toBeInTheDocument();
    });

    const removeButtons = screen.getAllByRole("button", {
      name: "protocolSettings.removeCompatibleMacro",
    });
    await userEvent.click(removeButtons[1]);

    await waitFor(() => {
      expect(removeSpy.callCount).toBe(1);
    });
    expect(removeSpy.params).toMatchObject({ id: PROTO_ID, macroId: MACRO_ID_2 });
  });

  it("offers only unlinked macros", async () => {
    render(<ProtocolCompatibleMacrosCard protocolId={PROTO_ID} />);
    await screen.findByText("Temperature Plot");
    await userEvent.click(screen.getByRole("combobox"));
    const options = await screen.findAllByRole("option");
    expect(options.map((item) => item.dataset.value)).toEqual([MACRO_ID_3]);
  });

  it("should render card title and description", async () => {
    render(<ProtocolCompatibleMacrosCard protocolId={PROTO_ID} />);

    await waitFor(() => {
      expect(screen.getByText("protocolSettings.compatibleMacros")).toBeInTheDocument();
    });
    expect(screen.getByText("protocolSettings.compatibleMacrosDescription")).toBeInTheDocument();
  });

  it("adds the chosen macro once and disables options until it finishes", async () => {
    let finish!: () => void;
    const unblock = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const spy = server.mount(contract.protocols.addCompatibleMacros, { body: [], unblock });

    render(<ProtocolCompatibleMacrosCard protocolId={PROTO_ID} />);
    await screen.findByText("Temperature Plot");
    await userEvent.click(screen.getByRole("combobox"));
    const option = await screen.findByRole("option", { name: /Statistical Summary/ });
    await userEvent.click(option);
    await waitFor(() => expect(option).toHaveAttribute("aria-disabled", "true"));
    await userEvent.click(option);
    expect(spy.callCount).toBe(1);
    expect(spy.params).toEqual({ id: PROTO_ID });
    expect(spy.body).toEqual({ macroIds: [MACRO_ID_3] });
    finish();
    await waitFor(() => expect(screen.queryByRole("option")).toBeNull());
  });

  it("should disable remove buttons while removal is pending", async () => {
    const removeSpy = server.mount(contract.protocols.removeCompatibleMacro, {
      delay: 999_999,
    });

    render(<ProtocolCompatibleMacrosCard protocolId={PROTO_ID} />);

    await waitFor(() => {
      expect(screen.getByText("Temperature Plot")).toBeInTheDocument();
    });

    const removeButtons = screen.getAllByRole("button", {
      name: "protocolSettings.removeCompatibleMacro",
    });
    // Click a remove button to trigger the pending state
    await userEvent.click(removeButtons[0]);

    await waitFor(() => {
      const buttons = screen.getAllByRole("button", {
        name: "protocolSettings.removeCompatibleMacro",
      });
      for (const btn of buttons) {
        expect(btn).toBeDisabled();
      }
    });

    await userEvent.click(removeButtons[0]);
    expect(removeSpy.callCount).toBe(1);
  });

  describe("embedded mode", () => {
    it("should render in embedded mode without Card wrapper", async () => {
      render(<ProtocolCompatibleMacrosCard protocolId={PROTO_ID} embedded />);

      await waitFor(() => {
        expect(screen.getByText("Temperature Plot")).toBeInTheDocument();
      });
      expect(screen.getByText("protocolSettings.compatibleMacros")).toBeInTheDocument();
    });

    it("should render title and description in embedded mode", async () => {
      render(<ProtocolCompatibleMacrosCard protocolId={PROTO_ID} embedded />);

      await waitFor(() => {
        expect(screen.getByText("protocolSettings.compatibleMacros")).toBeInTheDocument();
      });
      expect(screen.getByText("protocolSettings.compatibleMacrosDescription")).toBeInTheDocument();
    });

    it("should render compatible macros list in embedded mode", async () => {
      render(<ProtocolCompatibleMacrosCard protocolId={PROTO_ID} embedded />);

      await waitFor(() => {
        expect(screen.getByText("Temperature Plot")).toBeInTheDocument();
      });
      expect(screen.getByText("Humidity Analysis")).toBeInTheDocument();
    });

    it("should render the macro search dropdown in embedded mode", async () => {
      render(<ProtocolCompatibleMacrosCard protocolId={PROTO_ID} embedded />);

      await waitFor(() => {
        expect(
          screen.getByRole("combobox", { name: "protocolSettings.addCompatibleMacro" }),
        ).toBeInTheDocument();
      });
    });
  });
});
