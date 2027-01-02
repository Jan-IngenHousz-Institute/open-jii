"use client";

import Image from "next/image";
import { usePathname } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, ViewTransition } from "react";
import type { ReactNode } from "react";

import "../public-site/page-transition.css";
import { usePressEndsTransition } from "../public-site/use-press-ends-transition";
import type { AuthPhoto } from "./auth-photo";

interface Kept {
  photo?: AuthPhoto;
  hasStep?: boolean;
}

const KeptContext = createContext<Kept>({});

/** Remembers the sign-in page a visitor came from. Its layout stays while the pages in it change. */
export function PublicAuthMemory({ children }: { children: ReactNode }) {
  const [kept] = useState<Kept>(() => ({}));
  return <KeptContext.Provider value={kept}>{children}</KeptContext.Provider>;
}

/** Each sign-in page picks a photo of its own. The visitor keeps the first one. */
export function PublicAuthPhoto({ photo }: { photo: AuthPhoto }) {
  const kept = useContext(KeptContext);
  const [shown] = useState(() => kept.photo ?? photo);
  useEffect(() => {
    kept.photo = shown;
  }, [kept, shown]);

  return (
    <Image
      src={shown}
      alt=""
      fill
      preload
      // A landscape photo in a tall frame is wider than its frame.
      sizes="(min-width: 900px) max(58vw, 150svh), 100vw"
      quality={90}
      className="object-cover"
    />
  );
}

/** A whole sign-in page. It fades from and to other pages, and stands still between two of its kind. */
export function PublicAuthScreen({ children }: { children: ReactNode }) {
  usePressEndsTransition();
  return (
    <ViewTransition
      name="public-auth"
      share="public-still"
      enter="public-body"
      exit="public-body"
      default="none"
    >
      {children}
    </ViewTransition>
  );
}

const asksForCode = (step: Element) => step.querySelector("[data-input-otp]") !== null;

/** The form of a sign-in page, which moves to the left for the next step and to the right for the last. */
export function PublicAuthStep({ children }: { children: ReactNode }) {
  const kept = useContext(KeptContext);
  const isFirstStep = usePathname().endsWith("/login");
  const [direction] = useState(() => {
    // From outside, or in another language.
    if (!kept.hasStep) return "public-still";
    return isFirstStep ? "public-step-back" : "public-step-forward";
  });
  const step = useRef<HTMLDivElement>(null);

  useEffect(() => {
    kept.hasStep = true;
  }, [kept]);

  // The forms turn to the emailed code by themselves, without a page change. They are the same forms
  // as before the launch, so this watches for the code's field instead of asking them.
  useEffect(() => {
    const element = step.current;
    if (!element) return;
    let hadCode = asksForCode(element);
    const observer = new MutationObserver(() => {
      const hasCode = asksForCode(element);
      if (hasCode === hadCode) return;
      hadCode = hasCode;
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      element.animate(
        { opacity: [0, 1], translate: [hasCode ? "40px" : "-40px", "0px"] },
        { duration: 220, easing: "ease-out" },
      );
    });
    observer.observe(element, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  return (
    <ViewTransition name="public-auth-step" share={direction} default="none">
      <div ref={step} className="public-auth-form">
        {children}
      </div>
    </ViewTransition>
  );
}
