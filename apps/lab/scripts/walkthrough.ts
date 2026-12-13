import { spawn, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { copyFile, mkdir, open, readdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { z } from "zod";

import { hostedFixture, hostedProcessArgs } from "./hosted-fixture.ts";
import { seedWalkthrough } from "./walkthrough/fixture.ts";
import { recordJourneys } from "./walkthrough/journeys.ts";
import {
  assertMediaBudget,
  assertRecordingWorkspace,
  chapterMarkdown,
  chapterVtt,
  publicMediaDirectory,
  viewport,
} from "./walkthrough/media.ts";

const work = resolve(".local/walkthrough");
const localEnv = Object.fromEntries(
  ["PATH", "HOME", "XDG_RUNTIME_DIR"].flatMap((key) =>
    process.env[key] ? [[key, process.env[key]]] : [],
  ),
);
function available(name: string) {
  return spawnSync(name, ["--version"], { env: localEnv, stdio: "ignore" }).error
    ? undefined
    : name;
}
const engine = available("podman") ?? available("docker");
const ffmpeg = available("ffmpeg");
const ffprobe = available("ffprobe");
async function command(args: string[], env: Record<string, string | undefined> = localEnv) {
  const result = spawn(args[0], args.slice(1), { env, stdio: ["ignore", "pipe", "pipe"] });
  const [out, err, code] = await Promise.all([
    text(result.stdout),
    text(result.stderr),
    once(result, "close").then(([status]: unknown[]) => status),
  ]);
  if (code !== 0) {
    await writeFile(join(work, "command-error.log"), err, { mode: 0o600 });
    throw new Error(`${args[0]} failed; inspect the ignored .local/walkthrough/command-error.log`);
  }
  return out.trim();
}
async function freePort() {
  const server = createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No local port");
  const port = address.port;
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return port;
}
async function stop(server: ChildProcess | undefined) {
  if (!server || server.exitCode !== null || server.signalCode !== null) return;
  const exited = once(server, "exit");
  const timer = setTimeout(() => server.kill("SIGKILL"), 5000);
  server.kill("SIGTERM");
  try {
    await exited;
  } finally {
    clearTimeout(timer);
  }
}
async function main() {
  if (process.env.NODE_ENV === "production")
    throw new Error("Run the recorder only from a local development worktree");
  assertRecordingWorkspace(await readdir("."));
  if (!engine || !ffmpeg || !ffprobe)
    throw new Error("Install a container engine, ffmpeg and ffprobe before recording");
  if (process.argv.slice(2).some((arg) => arg !== "--publish"))
    throw new Error(
      "Only --publish is supported; external origins, databases and credentials are never accepted",
    );
  await mkdir(work, { recursive: true, mode: 0o700 });
  const container = `equipment-walkthrough-${randomUUID()}`;
  const secret = randomBytes(32).toString("hex");
  const password = randomBytes(24).toString("hex");
  let created = false;
  let runtime: ChildProcess | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  const log = await open(join(work, "runtime.log"), "w", 0o600);
  const cancel = () => {
    void browser?.close();
    void stop(runtime);
  };
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  try {
    console.info("Building the local production artifact with isolated settings");
    await command(["pnpm", "run", "build"]);
    await command(
      [
        engine,
        "run",
        "-d",
        "--rm",
        "--tmpfs",
        "/var/lib/postgresql/data:rw",
        "--name",
        container,
        "-e",
        "POSTGRES_PASSWORD",
        "-e",
        "POSTGRES_USER=walkthrough",
        "-e",
        "POSTGRES_DB=walkthrough",
        "-p",
        "127.0.0.1::5432",
        "docker.io/library/postgres:16-alpine",
      ],
      { ...localEnv, POSTGRES_PASSWORD: password },
    );
    created = true;
    const mapping = await command([engine, "port", container, "5432/tcp"]);
    const dbPort = /^127\.0\.0\.1:(\d+)$/.exec(mapping)?.[1];
    if (!dbPort) throw new Error("Container did not bind exclusively to loopback");
    let ready = false;
    for (let i = 0; i < 60; i++) {
      try {
        await command([
          engine,
          "exec",
          container,
          "pg_isready",
          "-h",
          "127.0.0.1",
          "-U",
          "walkthrough",
        ]);
        ready = true;
        break;
      } catch {
        await sleep(500);
      }
    }
    if (!ready) throw new Error("Disposable Postgres was not ready");
    const databaseUrl = `postgres://walkthrough:${password}@127.0.0.1:${dbPort}/walkthrough`;
    const cookies = await seedWalkthrough(databaseUrl, secret);
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    runtime = spawn("node", hostedProcessArgs(), {
      env: {
        ...localEnv,
        NODE_ENV: "production",
        HOST: "127.0.0.1",
        PORT: String(port),
        DATABASE_URL: databaseUrl,
        ...hostedFixture,
        BETTER_AUTH_SECRET: secret,
        AUTH_PROVIDERS: "github",
        AUTH_GITHUB_CLIENT_ID: "offline-walkthrough",
        AUTH_GITHUB_CLIENT_SECRET: randomBytes(24).toString("hex"),
        TELEMETRY_SOURCE: "disabled",
        SYNC_INTERVAL_MINUTES: "0",
        NOTIFICATIONS_DELIVERY: "disabled",
        NOTIFICATIONS_EMAIL_ADAPTER: "disabled",
      },
      stdio: ["ignore", log.fd, log.fd],
    });
    let healthy = false;
    for (let i = 0; i < 120; i++) {
      if (runtime.exitCode !== null)
        throw new Error("Built server exited; inspect the ignored runtime.log");
      try {
        const response = await fetch(`${origin}/api/health`);
        if (response.ok) {
          healthy = true;
          break;
        }
      } catch {
        /* The isolated server is still starting. */
      }
      await sleep(250);
    }
    if (!healthy) throw new Error("Local production server failed health check");
    browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({
      viewport,
      recordVideo: { dir: join(work, "raw"), size: viewport },
      timezoneId: "UTC",
      locale: "en-GB",
      colorScheme: "light",
      serviceWorkers: "block",
    });
    await context.route("**/*", (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    );
    await context.addInitScript(() => {
      const label = () => {
        const box = document.createElement("div");
        box.id = "walkthrough-label";
        box.textContent = `${sessionStorage.getItem("walkthrough-chapter") ?? "Browse and find an asset"}\nLOCAL DEMONSTRATION · Synthetic records\nSIMULATED telemetry · Live sync disabled`;
        box.style.cssText =
          "position:fixed;bottom:12px;left:12px;width:208px;box-sizing:border-box;z-index:2147483647;background:#112c20;color:white;padding:10px;border-radius:6px;font:13px/1.4 system-ui;white-space:pre-line;pointer-events:none";
        document.body.append(box);
      };
      document.addEventListener("DOMContentLoaded", label, { once: true });
    });
    console.info("Recording seven synthetic journeys in the app viewport");
    const recording = await recordJourneys(context, origin, cookies);
    const stage = join(work, "published");
    await mkdir(stage, { recursive: true });
    const encoders = await command([ffmpeg, "-hide_banner", "-encoders"]);
    const encoder = /\blibx264\b/.test(encoders)
      ? "libx264"
      : /\blibopenh264\b/.test(encoders)
        ? "libopenh264"
        : undefined;
    if (!encoder) throw new Error("ffmpeg needs libx264 or libopenh264 for MP4");
    const stem = "equipment-local-walkthrough";
    console.info(`Encoding MP4 with ${encoder} and WebM with libvpx-vp9`);
    for (const ext of ["mp4", "webm"]) {
      await command([
        ffmpeg,
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        recording.raw,
        "-an",
        "-r",
        "15",
        "-c:v",
        ext === "mp4" ? encoder : "libvpx-vp9",
        ...(ext === "mp4"
          ? [
              "-b:v",
              "600k",
              "-maxrate",
              "600k",
              "-bufsize",
              "1200k",
              "-pix_fmt",
              "yuv420p",
              "-movflags",
              "+faststart",
            ]
          : ["-b:v", "0", "-crf", "35", "-deadline", "good", "-cpu-used", "4"]),
        join(stage, `${stem}.${ext}`),
      ]);
    }
    const probe: unknown = JSON.parse(
      await command([
        ffprobe,
        "-v",
        "error",
        "-show_entries",
        "format=duration:stream=width,height,codec_name",
        "-of",
        "json",
        join(stage, `${stem}.mp4`),
      ]),
    );
    const duration = z
      .object({ format: z.object({ duration: z.coerce.number().positive() }) })
      .parse(probe).format.duration;
    const files = await Promise.all(
      ["mp4", "webm"].map(async (ext) => {
        const name = `${stem}.${ext}`;
        const bytes = await readFile(join(stage, name));
        return {
          name,
          bytes: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex"),
        };
      }),
    );
    assertMediaBudget(
      files.map((file) => file.bytes),
      duration,
    );
    const chapters = recording.chapters;
    await writeFile(join(stage, "chapters.vtt"), chapterVtt(chapters, duration));
    const revision = await command(["git", "rev-parse", "HEAD"]);
    await writeFile(
      join(stage, "manifest.json"),
      `${JSON.stringify({ revision, synthetic: true, telemetry: "Simulated history; live sync disabled", viewport, duration, mp4Encoder: encoder, chapters, files }, null, "\t")}\n`,
    );
    // Probe both actual encodes through Chromium before copying anything into public/.
    const playback = await browser.newContext({ viewport });
    const player = await playback.newPage();
    for (const file of files) {
      await player.goto(pathToFileURL(join(stage, file.name)).href);
      await player.locator("video").waitFor();
      await player.locator("video").evaluate(async (video: HTMLVideoElement) => {
        if (video.readyState < 2)
          await new Promise<void>((resolve, reject) => {
            video.onloadeddata = () => resolve();
            video.onerror = () => reject(new Error("Encoded video failed to decode"));
            setTimeout(() => reject(new Error("Video decode timeout")), 15000);
          });
        if (video.videoWidth !== 1280 || video.videoHeight !== 800)
          throw new Error("Video viewport mismatch");
        video.muted = true;
        await video.play();
        await new Promise((resolve) => setTimeout(resolve, 250));
        video.pause();
      });
    }
    await playback.close();
    if (process.argv.includes("--publish")) {
      const guidePath = "content/guide/user-guide.md";
      const guide = await readFile(guidePath, "utf8");
      const marker = "<!-- walkthrough-chapters:start -->";
      const end = "<!-- walkthrough-chapters:end -->";
      if (!guide.includes(marker) || !guide.includes(end))
        throw new Error("User guide needs the walkthrough chapter markers");
      await mkdir(publicMediaDirectory, { recursive: true });
      for (const name of [...files.map((file) => file.name), "chapters.vtt", "manifest.json"])
        await copyFile(join(stage, name), join(publicMediaDirectory, name));
      await writeFile(
        guidePath,
        guide.split(marker)[0] +
          `${marker}\n${chapterMarkdown(chapters)}\n${end}` +
          guide.split(end)[1],
      );
    }
    console.info(
      `Verified MP4/WebM: ${duration.toFixed(1)} seconds; ${files.map((file) => `${file.name} ${file.bytes} bytes`).join("; ")}`,
    );
    console.info(
      process.argv.includes("--publish")
        ? "Published local synthetic media under public/media/walkthrough"
        : "Review .local/walkthrough/published, then rerun with --publish to update tracked media and chapters",
    );
  } finally {
    process.removeListener("SIGINT", cancel);
    process.removeListener("SIGTERM", cancel);
    const closed = await Promise.allSettled([browser?.close(), stop(runtime), log.close()]);
    const removed =
      !created ||
      (await command([engine, "rm", "-f", "-v", container]).then(
        () => true,
        () => false,
      ));
    if (!removed || closed.some((result) => result.status === "rejected")) {
      console.error("Walkthrough cleanup failed; inspect the ignored local logs");
      process.exitCode = 1;
    }
  }
}
if (import.meta.main)
  main().catch(async (error) => {
    await mkdir(work, { recursive: true, mode: 0o700 });
    await writeFile(
      join(work, "recording-error.log"),
      error instanceof Error ? (error.stack ?? error.message) : "Unknown recording error",
      { mode: 0o600 },
    );
    console.error(
      "Local walkthrough failed. Inspect ignored .local/walkthrough logs; no media was published unless all verification passed.",
    );
    process.exitCode = 1;
  });
