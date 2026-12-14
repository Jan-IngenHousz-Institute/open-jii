import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../dialog";

function renderDialog(body: React.ReactNode) {
  return render(
    <Dialog open>
      <DialogContent>
        <DialogHeader data-testid="header">
          <DialogTitle>Title</DialogTitle>
          <DialogDescription>Description</DialogDescription>
        </DialogHeader>
        {body}
        <DialogFooter data-testid="footer">Actions</DialogFooter>
      </DialogContent>
    </Dialog>,
  );
}

describe("Dialog", () => {
  it("returns to the clicked trigger when pointer activation leaves focus on main", async () => {
    render(
      <main tabIndex={-1}>
        <Dialog>
          <DialogTrigger asChild>
            <button type="button">
              <span>Open</span>
            </button>
          </DialogTrigger>
          <DialogContent>
            <DialogTitle>Settings</DialogTitle>
            <DialogDescription>Preferences</DialogDescription>
          </DialogContent>
        </Dialog>
      </main>,
    );
    const main = screen.getByRole("main");
    const trigger = screen.getByRole("button", { name: "Open" });
    const label = screen.getByText("Open");
    main.focus();
    fireEvent.pointerDown(label);
    fireEvent.pointerUp(label);
    expect(main).toHaveFocus();
    fireEvent.click(label, { detail: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("caps the content at the viewport and scrolls it as a last resort", () => {
    renderDialog(<p>Body</p>);

    expect(screen.getByRole("dialog")).toHaveClass(
      "max-h-[calc(100dvh-2rem)]",
      "flex",
      "flex-col",
      "overflow-y-auto",
    );
  });

  it("scrolls the body between a pinned header and footer", () => {
    renderDialog(<DialogBody data-testid="body">Long content</DialogBody>);

    expect(screen.getByTestId("body")).toHaveClass("min-h-0", "flex-1", "overflow-y-auto");
    expect(screen.getByTestId("body")).toHaveTextContent("Long content");
    expect(screen.getByTestId("header")).toHaveClass("shrink-0");
    expect(screen.getByTestId("footer")).toHaveClass("shrink-0");
  });

  it("lets a body with its own padding drop the focus-ring inset", () => {
    renderDialog(
      <DialogBody data-testid="body" className="m-0 px-6 py-5">
        Content
      </DialogBody>,
    );

    const body = screen.getByTestId("body");
    expect(body).toHaveClass("m-0", "px-6", "py-5");
    expect(body).not.toHaveClass("-m-1", "p-1");
  });
});

describe("focus after closing a triggerless dialog", () => {
  function open(onCloseAutoFocus?: (event: Event) => void) {
    const previous = render(<button>Previous</button>);
    const content = render(<main data-dialog-fallback tabIndex={-1} />);
    const opener = screen.getByRole("button");
    const fallback = screen.getByRole("main");
    opener.focus();
    const { unmount } = render(
      <Dialog open>
        <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>Preferences</DialogDescription>
        </DialogContent>
      </Dialog>,
    );
    expect(opener).not.toHaveFocus();
    return { opener, fallback, previous, content, close: unmount };
  }

  it("returns to the connected opener", async () => {
    const { opener, close } = open();
    close();
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it("returns to the page when the opener was removed", async () => {
    const { previous, fallback, close } = open();
    previous.unmount();
    close();
    await waitFor(() => expect(fallback).toHaveFocus());
  });

  it("leaves focus to Radix if both targets are gone", async () => {
    let closed: Event | undefined;
    const { previous, content, close } = open((event) => {
      closed = event;
    });
    previous.unmount();
    content.unmount();
    close();
    await waitFor(() => expect(closed).toBeDefined());
    expect(document.body).toHaveFocus();
  });

  it("respects a caller's explicit focus choice", async () => {
    const { fallback, close } = open((event) => {
      event.preventDefault();
      fallback.focus();
    });
    close();
    await waitFor(() => expect(fallback).toHaveFocus());
  });
});
