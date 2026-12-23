import { useEffect, useRef } from "react";

import { CURVE_STEPS } from "@repo/sun";
import type { SunView } from "@repo/sun";

import styles from "./daylight.module.css";

// Drawn on a canvas because browsers count an image or background this large, which comes late, as
// the largest picture of the page.
function Clouds() {
  const surface = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const clouds = new Image();
    clouds.fetchPriority = "low";
    clouds.onload = () => {
      const canvas = surface.current;
      if (!canvas) return;
      canvas.width = clouds.naturalWidth;
      canvas.height = clouds.naturalHeight;
      canvas.getContext("2d")?.drawImage(clouds, 0, 0);
      canvas.dataset.drawn = "";
    };
    clouds.src = "/barley-day/clouds.webp";
  }, []);
  return <canvas ref={surface} className={styles.clouds} />;
}

/** The sky at the visitor's place, behind the crop. See `--at`, `--height` and the strengths. */
export function LiveSky({ curve }: { curve: SunView["curve"] }) {
  const points = curve.map((height, i) => `${(i / CURVE_STEPS) * 1000},${-height * 1000}`);
  return (
    <div aria-hidden className={styles.sky}>
      <div className={styles.air}>
        <div className={styles.low} />
        <div className={styles.day} />
        <div className={styles.glow} />
        <Clouds />
        <div className={styles.haze} />
      </div>
      <div className={styles.screen}>
        <div className={styles.track}>
          <svg
            viewBox="0 -1000 1000 1000"
            preserveAspectRatio="none"
            className={styles.curve}
            fill="none"
          >
            <polyline points={points.join(" ")} vectorEffect="non-scaling-stroke" />
          </svg>
        </div>
        <div className={styles.disc} />
      </div>
    </div>
  );
}
