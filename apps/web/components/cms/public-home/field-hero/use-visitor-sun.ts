import { useEffect, useRef, useState } from "react";

import { blendViews } from "@repo/sun";
import type { Place } from "@repo/sun";

import {
  END,
  MOVING_WIDTH,
  NOON_INDEX,
  PHONE,
  PHONE_SIZES,
  fallbackUrl,
  frameUrl,
  isLargeScreen,
  maskUrl,
  stillSources,
} from "./daylight-images";
import {
  allowedPlace,
  midday,
  posterScene,
  sceneAt,
  visitorDay,
  visitorTime,
  zonePlace,
} from "./visitor-sun";
import type { Scene, VisitorDay } from "./visitor-sun";

const WAIT = 350;
const MOVE = 1900;
const FADE = 180;
/** So that a held arrow key does not load a large picture at every step. */
const REST = 200;
const MINUTE = 60_000;

const smooth = (t: number) => t * t * (3 - 2 * t);

function blendScenes(from: Scene, to: Scene, today: VisitorDay, progress: number): Scene {
  if (progress >= 1) return to;
  const mix = (a: number, b: number) => a + (b - a) * smooth(progress);
  const view = blendViews(from.view, to.view, progress);
  return {
    view,
    hour: mix(from.hour, to.hour),
    frame: mix(from.frame, to.frame),
    time: today.from + view.at * (today.to - today.from),
    spread: mix(from.spread, to.spread),
  };
}

/** The visitor's sun, once the first picture is there. Until then, and if a picture fails, nothing. */
export interface LiveSun {
  scene: Scene;
  today: VisitorDay;
  mask: string;
  /** On its way to the visitor's sun, there, or moved by the visitor. */
  phase: "coming" | "now" | "moved";
}

export function useVisitorSun(plays: boolean) {
  const detail = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);
  const surface = useRef<HTMLCanvasElement>(null);
  const poster = useRef<HTMLImageElement>(null);
  const [live, setLive] = useState<LiveSun>();
  const moveTo = useRef<(time: number) => void>(() => undefined);
  const settle = useRef<() => void>(() => undefined);

  useEffect(() => {
    const section = root.current;
    const canvas = surface.current;
    const image = poster.current;
    const layer = detail.current;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } })
      .connection;
    if (
      !section ||
      !canvas ||
      !layer ||
      !image?.decode ||
      connection?.saveData ||
      window.matchMedia("(prefers-reduced-data: reduce)").matches
    )
      return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;
    const media = window.matchMedia(PHONE);
    const frames = new Map<number, HTMLImageElement>();
    const pending = new Map<number, Promise<void>>();
    let generation = 0;
    let scene: Scene | undefined;
    let today: VisitorDay | undefined;
    let exact: Place | undefined;
    let dayName = "";
    let moved = false;
    let played = false;
    let visible = false;
    let raf = 0;
    let animation: { draw: (progress: number) => void; duration: number; elapsed: number } | null =
      null;
    let last = 0;
    let sharp: HTMLImageElement | undefined;
    let resting: ReturnType<typeof setTimeout> | undefined;
    let mask = "";

    function show(next: Scene, phase: LiveSun["phase"]) {
      if (!today) return;
      if (Math.round(next.frame) !== Math.round(scene?.frame ?? -1)) dropDetail();
      scene = next;
      setLive({ scene, today, mask, phase });
      paint();
    }

    /** How many real pixels the picture is wide. */
    const pixels = () => Math.round((image?.clientWidth ?? 0) * window.devicePixelRatio);

    /** Not of the picture: a tall window shows a part of one that is wider than the screen. */
    const isLarge = () => isLargeScreen(window.innerWidth * window.devicePixelRatio);

    function dropDetail() {
      clearTimeout(resting);
      if (!sharp) return;
      sharp.removeAttribute("srcset");
      sharp.remove();
      sharp = undefined;
    }

    // Only a picture at rest loads its largest size. The canvas shows the small ones that move.
    function sharpen() {
      clearTimeout(resting);
      resting = setTimeout(loadDetail, REST);
    }

    function loadDetail() {
      const index = Math.round(scene?.frame ?? NOON_INDEX);
      if (sharp || (index === NOON_INDEX && !isLarge())) return;
      const img = new Image();
      sharp = img;
      img.alt = "";
      img.sizes = media.matches ? PHONE_SIZES : `${layer?.offsetWidth}px`;
      img.srcset = stillSources(index, media.matches, isLarge());
      void img
        .decode()
        .then(() => {
          if (sharp !== img) return;
          layer?.replaceChildren(img);
          if (plays) img.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE });
        })
        .catch(() => {
          // Keep the movement frame if the larger still is unavailable.
        });
    }

    function stop() {
      cancelAnimationFrame(raf);
      animation = null;
    }

    /** Back to the first picture, which makes no claim about the visitor's sun. */
    function still() {
      stop();
      dropDetail();
      generation++;
      frames.clear();
      pending.clear();
      scene = undefined;
      today = undefined;
      if (canvas) canvas.hidden = true;
      setLive(undefined);
    }

    function load(index: number): Promise<void> {
      if (frames.has(index)) return Promise.resolve();
      const started = pending.get(index);
      if (started) return started;
      const id = generation;
      const img = new Image();
      img.fetchPriority = "low";
      img.src = frameUrl(index, media.matches);
      const loading = img
        .decode()
        .then(() => {
          if (generation !== id) return;
          pending.delete(index);
          frames.set(index, img);
          if (frames.size > 14) forget(index);
          paint();
        })
        .catch(() => {
          if (generation === id) still();
        });
      pending.set(index, loading);
      return loading;
    }

    // Keep the noon poster and the frames nearest to the present one.
    function forget(fresh: number) {
      const present = scene?.frame ?? NOON_INDEX;
      let farthest = fresh;
      for (const key of frames.keys())
        if (key !== NOON_INDEX && Math.abs(present - key) > Math.abs(present - farthest))
          farthest = key;
      frames.delete(farthest);
    }

    // Between the two nearest frames that are here, so a slow one never leaves a gap.
    function paint() {
      if (!ctx || !canvas || !scene) return;
      const { frame } = scene;
      let before = -Infinity;
      let after = Infinity;
      for (const key of frames.keys()) {
        if (key <= frame) before = Math.max(before, key);
        if (key >= frame) after = Math.min(after, key);
      }
      const a = frames.get(before) ?? frames.get(after);
      const b = frames.get(after) ?? a;
      if (!a || !b) return;
      canvas.hidden = a === image && b === image;
      if (canvas.hidden) return;
      ctx.drawImage(a, 0, 0, canvas.width, canvas.height);
      if (a === b) return;
      ctx.globalAlpha = smooth((frame - before) / (after - before));
      ctx.drawImage(b, 0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = 1;
    }

    function play() {
      cancelAnimationFrame(raf);
      if (!visible || !animation) return;
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }

    function tick(now: number) {
      if (!animation) return;
      const { draw, duration } = animation;
      animation.elapsed += Math.max(0, now - last);
      last = now;
      const progress = Math.min(1, animation.elapsed / duration);
      if (progress === 1) animation = null;
      draw(progress);
      if (progress < 1) raf = requestAnimationFrame(tick);
      else sharpen();
    }

    function animate(duration: number, draw: (progress: number) => void) {
      stop();
      animation = { draw, duration, elapsed: 0 };
      play();
    }

    const atRest = (next: Scene): Scene => ({ ...next, frame: Math.round(next.frame) });

    function present() {
      return today && atRest(sceneAt(today, Date.now()));
    }

    function readDay() {
      const now = Date.now();
      const place = exact ?? zonePlace(now);
      const name = [midday(now), place.latitude, place.longitude].join(" ");
      if (name === dayName && today) return false;
      dayName = name;
      today = visitorDay(midday(now), place);
      return true;
    }

    async function moveToPresent() {
      stop();
      const id = generation;
      const goal = present();
      if (!goal) return;
      if (!plays || played) {
        await load(goal.frame);
        if (generation !== id || moved) return;
        played = true;
        show(present() ?? goal, "now");
        sharpen();
        return;
      }
      // One frame an hour is enough for a move this quick.
      const start = scene?.frame ?? NOON_INDEX;
      const step = goal.frame < start ? -2 : 2;
      const needed = [goal.frame];
      for (let i = start; (goal.frame - i) * step > 0; i += step) needed.push(Math.round(i));
      const wait = new Promise((resolve) => setTimeout(resolve, WAIT));
      await Promise.all([wait, ...needed.map(load)]);
      const from = scene;
      const day = today;
      const to = present();
      if (generation !== id || moved || !from || !day || !to) return;
      animate(MOVE, (progress) => {
        if (progress === 1) played = true;
        show(blendScenes(from, to, day, progress), progress === 1 ? "now" : "coming");
      });
    }

    // Rest on a real frame so the shadows never stay doubled. The sun stays where it is.
    settle.current = () => {
      const from = scene;
      if (!from || !moved) return;
      const to = Math.round(from.frame);
      if (!plays || from.frame === to) {
        show(atRest(from), "moved");
        sharpen();
        return;
      }
      animate(FADE, (progress) =>
        show({ ...from, frame: from.frame + (to - from.frame) * progress }, "moved"),
      );
    };

    moveTo.current = (time) => {
      if (!today) return;
      moved = true;
      played = true;
      stop();
      const next = sceneAt(today, Math.max(today.from, Math.min(today.to, time)));
      show(next, "moved");
      void load(Math.floor(next.frame));
      void load(Math.ceil(next.frame));
    };

    // The sun goes on with the clock. Only a new day or place makes it move visibly.
    function follow() {
      if (!today || moved || animation || document.hidden || !played) return;
      if (readDay()) {
        played = false;
        void moveToPresent();
        return;
      }
      const next = present();
      if (!next) return;
      if (next.frame === scene?.frame) show(next, "now");
      else void moveToPresent();
    }

    const size = () => {
      const width = Math.min(MOVING_WIDTH, pixels());
      const height = Math.round((width * image.clientHeight) / image.clientWidth);
      if (width && (canvas.width !== width || canvas.height !== height)) {
        canvas.width = width;
        canvas.height = height;
        paint();
      }
    };

    const open = async () => {
      still();
      const id = generation;
      try {
        await image.decode();
        if (generation !== id || image.currentSrc.endsWith(fallbackUrl(media.matches))) return;
        // Without its mask the sky would cover the crop.
        const outline = new Image();
        // As the style sheet asks for it, or some browsers load it twice.
        outline.crossOrigin = "anonymous";
        outline.src = maskUrl(media.matches, pixels(), isLarge());
        await outline.decode();
        if (generation !== id) return;
        mask = outline.src;
      } catch {
        return;
      }
      if (generation !== id) return;
      size();
      frames.set(NOON_INDEX, image);
      readDay();
      if (moved || played || !plays) {
        moved = false;
      } else {
        show(posterScene(media.matches, image.clientWidth / section.clientWidth || 1), "coming");
      }
      void moveToPresent();
    };

    const start = () => void open();

    let onScreen = false;
    const update = () => {
      visible = onScreen && !document.hidden;
      follow();
      play();
    };
    const observer = new IntersectionObserver(([entry]) => {
      onScreen = entry.isIntersecting;
      update();
    });
    observer.observe(section);
    const resize = new ResizeObserver(size);
    resize.observe(image);
    document.addEventListener("visibilitychange", update);
    media.addEventListener("change", start);
    const clock = setInterval(follow, MINUTE);
    void allowedPlace().then((place) => {
      if (!place || generation < 0) return;
      exact = place;
      if (!today || moved || !readDay()) return;
      played = false;
      void moveToPresent();
    });
    start();
    return () => {
      stop();
      dropDetail();
      generation = -1;
      today = undefined;
      clearInterval(clock);
      resize.disconnect();
      observer.disconnect();
      document.removeEventListener("visibilitychange", update);
      media.removeEventListener("change", start);
    };
  }, [plays]);

  /** Moves the sun to a time of the visitor's day. */
  const move = (time: number) => moveTo.current(time);
  /** Moves the sun to the visitor's time for a recorded hour. */
  const moveToHour = (hour: number) => {
    if (live) move(visitorTime(live.today, Math.max(0, Math.min(END, hour))));
  };
  return { detail, root, poster, surface, live, move, moveToHour, settle: () => settle.current() };
}
