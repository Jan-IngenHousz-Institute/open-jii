"use client";

import { Cross2Icon } from "@radix-ui/react-icons";
import { Dialog as DialogPrimitive } from "radix-ui";
import * as React from "react";

import { cn } from "../lib/utils";

const PointerOpener = React.createContext<React.RefObject<HTMLElement | null> | null>(null);

function Dialog(props: React.ComponentProps<typeof DialogPrimitive.Root>) {
  const opener = React.useRef<HTMLElement | null>(null);
  return (
    <PointerOpener value={opener}>
      <DialogPrimitive.Root {...props} />
    </PointerOpener>
  );
}

function DialogTrigger({
  onClick,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  const opener = React.useContext(PointerOpener);
  return (
    <DialogPrimitive.Trigger
      {...props}
      onClick={(event) => {
        onClick?.(event);
        // A pointer click need not focus the button, even when it opens the dialog.
        if (opener && !event.defaultPrevented) {
          opener.current = event.detail > 0 ? event.currentTarget : null;
        }
      }}
    />
  );
}

const DialogPortal = DialogPrimitive.Portal;

const DialogClose = DialogPrimitive.Close;

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(
      // A scrim is theme-independent by design: it dims whatever sits behind it,
      // identically in light and dark, and the shadcn contract has no slot for one.
      // Upstream ships this fixed wash.
      // oxlint-disable-next-line theme/tokens -- fixed neutral scrim
      "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 fixed inset-0 z-50 bg-black/50",
      className,
    )}
    {...props}
  />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Content> & {
    overlayClassName?: string;
    showCloseButton?: boolean;
  }
>(
  (
    { className, children, onEscapeKeyDown, overlayClassName, showCloseButton = true, ...props },
    ref,
  ) => {
    const opener = React.useRef<HTMLElement | null>(null);
    const pointerOpener = React.useContext(PointerOpener);
    return (
      <DialogPortal>
        <DialogOverlay className={overlayClassName} />
        <DialogPrimitive.Content
          ref={ref}
          onEscapeKeyDown={onEscapeKeyDown}
          className={cn(
            "bg-background data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 fixed left-[50%] top-[50%] z-50 flex max-h-[calc(100dvh-2rem)] w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] flex-col gap-4 overflow-y-auto overscroll-contain rounded-lg border p-6 shadow-lg outline-none duration-200 sm:max-w-lg",
            className,
          )}
          {...props}
          onOpenAutoFocus={(event) => {
            opener.current =
              pointerOpener?.current ??
              (document.activeElement instanceof HTMLElement ? document.activeElement : null);
            if (pointerOpener) pointerOpener.current = null;
            props.onOpenAutoFocus?.(event);
          }}
          onCloseAutoFocus={(event) => {
            props.onCloseAutoFocus?.(event);
            if (event.defaultPrevented) return;
            const target =
              opener.current?.isConnected && opener.current !== document.body
                ? opener.current
                : document.querySelector<HTMLElement>("[data-dialog-fallback]");
            if (target) {
              event.preventDefault();
              target.focus();
            }
          }}
        >
          {children}
          {showCloseButton && (
            <DialogPrimitive.Close className="absolute top-4 right-4 rounded-xs opacity-70 ring-offset-background transition-opacity hover:opacity-100 focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none data-[state=open]:bg-accent data-[state=open]:text-muted-foreground [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4">
              <Cross2Icon />
              <span className="sr-only">Close</span>
            </DialogPrimitive.Close>
          )}
        </DialogPrimitive.Content>
      </DialogPortal>
    );
  },
);
DialogContent.displayName = DialogPrimitive.Content.displayName;

const DialogHeader = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn("flex shrink-0 flex-col gap-2 text-center sm:text-left", className)}
    {...props}
  />
);
DialogHeader.displayName = "DialogHeader";

// The negative inset keeps input focus rings from being clipped by the scroll edge.
const DialogBody = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn("-m-1 min-h-0 flex-1 overflow-y-auto overscroll-contain p-1", className)}
    {...props}
  />
);
DialogBody.displayName = "DialogBody";

const DialogFooter = ({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn("flex shrink-0 flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)}
    {...props}
  />
);
DialogFooter.displayName = "DialogFooter";

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn("text-lg font-semibold leading-none", className)}
    {...props}
  />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("text-muted-foreground text-sm", className)}
    {...props}
  />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogTrigger,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogBody,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
