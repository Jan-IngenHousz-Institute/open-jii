"use client";

import type { KeyboardEvent, ReactNode } from "react";
import { useState } from "react";

import styles from "./follow-reading.module.css";
import { pythonRound } from "./python-round";
import { reading } from "./reading";

/** The calculation behind the number, with the two readings open to change. */
export function Calculation() {
  const [glow, setGlow] = useState(reading.steady.toFixed(4));
  const [flash, setFlash] = useState(reading.brightest.toFixed(4));
  const isComplete = /\d/.test(glow) && /\d/.test(flash);
  const result = (Number(flash) - Number(glow)) / Number(flash);

  return (
    <div className={styles.editor}>
      <code>
        <Line>
          <Name>glow</Name> ={" "}
          <Reading label="Glow before the flash" value={glow} onChange={setGlow} />
          <Note># before the flash</Note>
        </Line>
        <Line>
          <Name>flash</Name> ={" "}
          <Reading label="Glow at its brightest" value={flash} onChange={setFlash} />
          <Note># at its brightest</Note>
        </Line>
        <Line> </Line>
        <Line>
          psii_yield = (<Name>flash</Name> - <Name>glow</Name>) / <Name>flash</Name>
        </Line>
        <Line>
          <Word>return</Word> {"{"}
        </Line>
        <Line>
          {"    "}
          <Word>&quot;psii_yield&quot;</Word>: round(psii_yield, <Word>2</Word>)
        </Line>
        <Line>{"}"}</Line>
        <output className={styles.output}>
          {!isComplete ? (
            "Type both readings to see the result."
          ) : Number(flash) === 0 ? (
            "ZeroDivisionError: division by zero"
          ) : (
            <>
              {"{"}&quot;psii_yield&quot;: <strong>{pythonRound(result)}</strong>
              {"}"}
            </>
          )}
        </output>
      </code>
    </div>
  );
}

interface ReadingProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
}

function Reading({ label, value, onChange }: ReadingProps) {
  // A number field would show a comma in some languages, and this is Python.
  function step(event: KeyboardEvent) {
    const by = { ArrowUp: 0.01, ArrowDown: -0.01 }[event.key];
    if (!by) return;
    event.preventDefault();
    onChange(Math.max(0, (Number(value) || 0) + by).toFixed(4));
  }

  return (
    <>
      <input
        data-needs-scripts
        className={styles.reading}
        type="text"
        inputMode="decimal"
        maxLength={6}
        aria-label={label}
        value={value}
        onKeyDown={step}
        onChange={(event) =>
          onChange(event.target.value.replace(",", ".").replace(/[^\d.]|(?<=\..*)\./g, ""))
        }
      />
      <noscript>
        <Word>{value}</Word>
      </noscript>
    </>
  );
}

const Line = ({ children }: { children: ReactNode }) => (
  <span className={styles.codeLine}>{children}</span>
);
const Name = ({ children }: { children: ReactNode }) => (
  <span className={styles.name}>{children}</span>
);
const Word = ({ children }: { children: ReactNode }) => (
  <span className={styles.word}>{children}</span>
);
const Note = ({ children }: { children: ReactNode }) => (
  <span className={styles.note}> {children}</span>
);
