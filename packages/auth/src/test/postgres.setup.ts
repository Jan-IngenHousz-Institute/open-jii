import { execFile, execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

const run = promisify(execFile);

const databasePackage = fileURLToPath(new URL("../../../database", import.meta.url));

const databaseName = "openjii_auth_test";

async function docker(...args: string[]) {
  const { stdout } = await run("docker", args);
  return stdout.trim();
}

async function waitForPostgres(container: string) {
  const deadline = Date.now() + 60_000;
  for (;;) {
    try {
      // Over TCP: the image's first-boot server listens only on its socket.
      await docker("exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "postgres");
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
}

// A throwaway Postgres on a free loopback port, so it never meets another checkout's database.
export default async function setup(project: TestProject) {
  const container = `openjii-auth-test-${process.pid}-${randomBytes(4).toString("hex")}`;
  // Vitest exits on these without awaiting teardown, so removal there has to be synchronous.
  const removeNow = () => {
    try {
      execFileSync("docker", ["rm", "--force", "--volumes", container], { stdio: "ignore" });
    } catch {
      // Already gone.
    }
  };
  const listen = (on: boolean) => {
    for (const event of ["SIGINT", "SIGTERM", "exit"] as const) {
      process[on ? "on" : "off"](event, removeNow);
    }
  };
  const remove = async () => {
    listen(false);
    await docker("rm", "--force", "--volumes", container);
  };
  listen(true);
  try {
    await docker(
      "run",
      "--detach",
      "--rm",
      "--name",
      container,
      "--tmpfs",
      "/var/lib/postgresql/data",
      "--env",
      "POSTGRES_PASSWORD=postgres",
      "--env",
      `POSTGRES_DB=${databaseName}`,
      "--publish",
      "127.0.0.1::5432",
      "pgvector/pgvector:pg15",
    );
    const [address] = (await docker("port", container, "5432/tcp")).split("\n");
    const port = address.slice(address.lastIndexOf(":") + 1);
    const databaseUrl = `postgres://postgres:postgres@localhost:${port}/${databaseName}`;
    await waitForPostgres(container);
    await run("pnpm", ["exec", "drizzle-kit", "migrate"], {
      cwd: databasePackage,
      env: { ...process.env, DATABASE_URL: databaseUrl },
    });
    project.provide("databaseUrl", databaseUrl);
  } catch (error) {
    await remove();
    throw error;
  }
  return remove;
}
