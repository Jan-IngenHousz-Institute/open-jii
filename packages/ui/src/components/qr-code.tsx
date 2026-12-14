"use client";

import { QRCodeSVG } from "qrcode.react";

// A solid white field and four quiet modules keep labels scannable in either theme.
const FOREGROUND = "#18181b";
const BACKGROUND = "#ffffff";
const QUIET_ZONE_MODULES = 4;

interface QrCodeProps {
  /** Encoded verbatim. Callers pass the exact string a scanner should receive. */
  value: string;
  /** Rendered edge length in pixels, quiet zone included. */
  size?: number;
  className?: string;
  title?: string;
  level?: "L" | "M" | "Q" | "H";
  color?: string;
}

export function QrCode({
  value,
  size = 192,
  className,
  title,
  level = "M",
  color = FOREGROUND,
}: QrCodeProps) {
  return (
    <QRCodeSVG
      value={value}
      size={size}
      title={title}
      level={level}
      bgColor={BACKGROUND}
      fgColor={color}
      marginSize={QUIET_ZONE_MODULES}
      className={className}
    />
  );
}
