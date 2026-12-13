# Record the local walkthrough

The recorder builds the app, creates its own Postgres 16 container on a random
loopback port, migrates an empty database and inserts synthetic records. It
starts the built Node server in production mode on another random loopback port.
It never accepts a target origin, database URL, provider account or session file.

Prerequisites are Node 26, pnpm, Podman or Docker, ffmpeg with `libx264` or
`libopenh264` and `libvpx-vp9`, ffprobe, and Playwright Chromium. Install the
repository dependencies with `pnpm install --frozen-lockfile`, then the browser
with `pnpm --filter lab exec playwright install chromium` if it is not already present.
Use a clean worktree without `.env` files. The recorder refuses them without
reading their contents and gives subprocesses only its local settings.

```sh
pnpm --filter lab walkthrough:record
pnpm --filter lab walkthrough:record --publish
```

The first command writes review files under ignored `.local/walkthrough/published`.
The second records again, validates both encodes and publishes MP4, WebM, WebVTT
chapters and a SHA-256 manifest under `public/media/walkthrough`. It also updates
the marked chapter list in `content/guide/user-guide.md`. Review the final files
before committing. Raw capture, generated local credentials and runtime logs are
never published. The script closes the browser and server and removes only its
own randomly named container on completion or failure.

The recording is silent, 1280 × 800, and between 90 and 150 seconds. Each video
must be at most 4 MiB, so the pair is at most 8 MiB. The cap is enforced before
publication. These small files are committed to Git and served from the same
origin, with no third-party player, tracker or video cookies. The static media
URLs are public even though the guide requires sign-in, which is why only
synthetic data belongs in them. A larger future recording needs a separate media
hosting decision rather than increasing the cap silently.

The fixture creates an approved researcher and administrator, provider identity
rows and short-lived signed local sessions offline. It adds no sign-in endpoint,
authentication bypass or runtime flag to the application. The recording begins
with those local sessions; it does not demonstrate a real provider login or
terms acceptance. External browser requests are blocked.

A green label labels synthetic records and simulated telemetry on every app
screen. The offline fixture runs one simulated reconciliation to populate saved
history and discoveries. Production-mode runtime keeps telemetry and message
delivery disabled. The Sync now button therefore stays disabled and the page
shows retained history, rather than claiming a live warehouse sync.

The server advertises byte ranges for these media files. Single-range GETs return
206 with Content-Range; unsatisfiable ranges return 416. Unsupported or multiple
ranges return the complete file. This lets video players fetch and seek through
the recording without downloading it in full first.
