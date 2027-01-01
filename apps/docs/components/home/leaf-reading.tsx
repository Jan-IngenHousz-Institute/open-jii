"use client";

import { goldButtonClass } from "@/components/gold-button";
import Link from "next/link";
import type { PointerEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

import styles from "./leaf-reading.module.css";
import { reading, trace } from "./reading";

/** How long the page takes to draw the recording, from the flash to its end. */
const PLAY_MS = 2300;

type State = "waiting" | "flashing" | "measured";

/**
 * The top of the docs: a leaf at dusk, with the pointer as the light of an instrument. A press on the
 * leaf, or on the button, plays one recorded flash.
 */
export function LeafReading({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State>("waiting");

  useEffect(() => {
    if (state !== "flashing") return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = setTimeout(() => setState("measured"), still ? 0 : PLAY_MS);
    return () => clearTimeout(timer);
  }, [state]);

  function moveLight(event: PointerEvent<HTMLDivElement>) {
    const box = root.current?.getBoundingClientRect();
    if (!box) return;
    root.current?.style.setProperty("--light-x", `${event.clientX - box.left}px`);
    root.current?.style.setProperty("--light-y", `${event.clientY - box.top}px`);
  }

  function flash() {
    if (state === "flashing") return;
    setState("flashing");
  }

  return (
    <div
      ref={root}
      data-public-opening
      className={styles.opening}
      data-state={state}
      onPointerMove={moveLight}
    >
      {/* The button below does the same for a keyboard and a screen reader. */}
      <div className={styles.leaf} aria-hidden="true" onPointerDown={moveLight} onClick={flash}>
        <Leaf name="leaf-dusk" className={styles.dusk} />
        <Leaf name="leaf-lit" className={styles.lit} />
        <div className={styles.glow}>
          <Leaf name="leaf-lit" />
        </div>
        <span className={styles.lens} />
      </div>
      <div className={styles.dissolve} />

      <div className={styles.content}>
        <div className={styles.intro}>{children}</div>

        <Panel id="leaf-reading" state={state} onFlash={flash} />
        <noscript className={styles.still}>
          <Panel id="leaf-reading-result" state="measured" />
        </noscript>
      </div>
    </div>
  );
}

interface PanelProps {
  id: string;
  state: State;
  /** Left out where no script can play the flash. The panel then only shows its result. */
  onFlash?: () => void;
}

function Panel({ id, state, onFlash }: PanelProps) {
  const measured = state === "measured";

  return (
    <section
      data-needs-scripts={onFlash && ""}
      data-state={state}
      className={styles.panel}
      aria-labelledby={`${id}-title`}
    >
      <div className={styles.result} aria-live="polite">
        {measured ? (
          <>
            <p className={styles.value}>{reading.psiiYield.toFixed(2)}</p>
            <h2 id={`${id}-title`} className={styles.title}>
              {onFlash ? "You measured a leaf" : "One flash on a leaf"}
            </h2>
          </>
        ) : (
          <h2 id={`${id}-title`} className={styles.title}>
            This leaf is glowing, too faintly to see
          </h2>
        )}
      </div>

      <svg
        className={styles.trace}
        viewBox={`0 -8 ${trace.width} ${trace.height + 8}`}
        role="img"
        aria-label={
          measured
            ? `The glow of the leaf over eight seconds. The flash makes it ${(reading.brightest / reading.steady).toFixed(1)} times as bright.`
            : "The steady glow of the leaf before the flash."
        }
      >
        <rect
          className={styles.flashBand}
          x={trace.flashX}
          width={trace.flashWidth}
          y={-8}
          height={trace.height + 8}
        />
        <line className={styles.base} x1={0} x2={trace.width} y1={trace.height} y2={trace.height} />
        <path className={styles.before} d={trace.before} />
        <path className={styles.after} d={trace.after} />
        <circle className={styles.dot} cx={trace.waitX} cy={trace.steadyY} r={7} />
      </svg>

      {measured ? (
        <p className={styles.text}>
          The flash made it glow {(reading.brightest / reading.steady).toFixed(1)} times as bright.
          Just before the flash, photosystem II used an estimated{" "}
          {Math.round(reading.psiiYield * 100)}% of the light it absorbed to drive photochemistry.
          This does not say how much carbon the leaf takes up.
        </p>
      ) : (
        <p className={styles.text}>
          Give it one short flash and the glow jumps. How far it jumps tells you how much light the
          leaf puts to work.
        </p>
      )}

      <div className={styles.actions}>
        {onFlash && (
          <button
            type="button"
            className={measured ? styles.again : goldButtonClass}
            onClick={onFlash}
          >
            {measured ? "Flash it again" : "Flash the leaf"}
          </button>
        )}
        {measured && (
          <Link href="/guide/get-started/quick-start" className={styles.link}>
            Measure a real one
          </Link>
        )}
      </div>
      <p className={styles.source}>
        A recorded reading of barley, 28 September 2026, from a public openJII experiment. The leaf
        is drawn.
      </p>
    </section>
  );
}

function Leaf({ name, className }: { name: string; className?: string }) {
  return (
    <picture className={className}>
      <source media="(max-width: 767px)" srcSet={`/img/home/${name}-m.webp`} />
      <img
        srcSet={`/img/home/${name}.webp 1600w, /img/home/${name}-3200.webp 3200w`}
        sizes="100vw"
        src={`/img/home/${name}.webp`}
        alt=""
        draggable={false}
      />
    </picture>
  );
}
