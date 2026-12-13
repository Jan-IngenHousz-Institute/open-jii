const { spawn } = require("node:child_process");
const { setTimeout: sleep } = require("node:timers/promises");

const [, version, revision] = process.argv;
const server = spawn("node", [".output/server/index.mjs"], { stdio: "ignore" });
async function probe() {
  const root = "http://127.0.0.1:3000";
  for (let attempt = 0; attempt < 60; attempt++) {
    if (server.exitCode !== null) throw new Error("Server exited");
    const live = await fetch(root + "/api/live").catch(() => null);
    if (live?.ok) {
      const response = await fetch(root + "/api/health", { redirect: "error" });
      const data = await response.json();
      const login = await fetch(root + "/login", { redirect: "error" });
      if (
        response.ok &&
        data.ok === true &&
        data.db === true &&
        data.version === version &&
        data.revision === revision &&
        login.status === 200
      )
        return;
      throw new Error("Unhealthy candidate");
    }
    await sleep(1000);
  }
  throw new Error("Startup timeout");
}
probe()
  .catch(() => {
    process.exitCode = 1;
  })
  .finally(() => {
    if (server.exitCode !== null || server.signalCode !== null) return;
    // The local health request leaves a database pool open after Nitro stops.
    const timer = setTimeout(() => server.kill("SIGKILL"), 10000);
    timer.unref();
    server.once("exit", () => clearTimeout(timer));
    server.kill("SIGTERM");
  });
