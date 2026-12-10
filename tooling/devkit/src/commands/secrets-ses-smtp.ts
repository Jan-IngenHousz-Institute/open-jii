import { createHmac } from "node:crypto";
import { text } from "node:stream/consumers";

import { optionAfter } from "../lib/args.ts";
import { parseObject, secretsManager } from "./secrets-set.ts";
import type { SecretsSetDependencies } from "./secrets-set.ts";

type Primary = "dev" | "prod";
type Environment = Primary | "dr";

// SES's SMTP endpoint lives in the same region as the environment's secrets.
const REGION: Record<Environment, string> = {
  dev: "eu-central-1",
  prod: "eu-central-1",
  dr: "eu-west-1",
};

const USAGE =
  "Usage: aws iam create-access-key --user-name <env>-ses-smtp-user | " +
  "pnpm secrets:ses-smtp <dev|prod|dr> [--aws-profile <name>], or " +
  "pnpm secrets:ses-smtp dr --copy-from <dev|prod> [--aws-profile <name>]";

export interface SesSmtpArgs {
  environment: Environment;
  awsProfile: string;
  /** The environment whose SMTP address DR borrows, instead of a new access key. */
  copyFrom: Primary | null;
}

function isPrimary(value: string): value is Primary {
  return value === "dev" || value === "prod";
}

function copySourceOf(environment: Environment, value: string | null): Primary | null {
  if (value === null) return null;
  if (environment !== "dr" || !isPrimary(value)) {
    throw new Error(`--copy-from takes dev or prod, and only for dr. ${USAGE}`);
  }
  return value;
}

export function parseArgs(given: string[]): SesSmtpArgs {
  const args = given[0] === "--" ? given.slice(1) : given;
  const [environment] = args;
  if (environment !== "dev" && environment !== "prod" && environment !== "dr") {
    throw new Error(USAGE);
  }
  for (const arg of args.slice(1)) {
    if (arg.startsWith("--") && arg !== "--aws-profile" && arg !== "--copy-from") {
      throw new Error(`Unknown argument ${arg}. ${USAGE}`);
    }
  }

  const copyFrom = copySourceOf(environment, optionAfter(args, "--copy-from"));
  // DR runs in the account of the environment it stands in for: prod's for a failover or the game
  // day, dev's for a drill against dev.
  const account = environment === "dr" ? (copyFrom ?? "prod") : environment;

  return {
    environment,
    awsProfile: optionAfter(args, "--aws-profile") ?? `openjii-${account}`,
    copyFrom,
  };
}

/** SES's SMTP password for an IAM secret access key, by AWS's documented derivation. */
export function smtpPassword(secretAccessKey: string, region: string): string {
  let signature = createHmac("sha256", `AWS4${secretAccessKey}`).update("11111111").digest();
  for (const part of [region, "ses", "aws4_request", "SendRawEmail"]) {
    signature = createHmac("sha256", signature).update(part).digest();
  }
  return Buffer.concat([Buffer.from([0x04]), signature]).toString("base64");
}

function accessKeyOf(input: string): { id: string; secret: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input);
  } catch {
    throw new Error(`stdin is not the JSON that aws iam create-access-key prints. ${USAGE}`);
  }
  const key =
    typeof parsed === "object" && parsed !== null && "AccessKey" in parsed
      ? parsed.AccessKey
      : undefined;
  if (
    typeof key !== "object" ||
    key === null ||
    !("AccessKeyId" in key) ||
    !("SecretAccessKey" in key) ||
    typeof key.AccessKeyId !== "string" ||
    typeof key.SecretAccessKey !== "string"
  ) {
    throw new Error(`stdin has no AccessKey with an id and a secret. ${USAGE}`);
  }
  return { id: key.AccessKeyId, secret: key.SecretAccessKey };
}

async function storeServer(
  environment: Environment,
  server: string,
  deps: Pick<SecretsSetDependencies, "read" | "put">,
): Promise<string> {
  const name = `openjii-ses-secrets-${environment}`;
  const current = await deps.read(name);
  const object = current === null ? {} : parseObject(name, current);
  object.AUTH_EMAIL_SERVER = server;
  object.BACKEND_EMAIL_SERVER = server;
  await deps.put(name, JSON.stringify(object));
  return name;
}

/**
 * Stores the SMTP address built from a new access key as both of the backend's email servers. The
 * access key id is not secret, so it is printed for deleting the old key afterwards; the password
 * is never printed.
 */
export async function setSesSmtp(
  args: SesSmtpArgs,
  deps: Pick<SecretsSetDependencies, "readInput" | "read" | "put" | "write">,
): Promise<void> {
  const { id, secret } = accessKeyOf(await deps.readInput());
  const region = REGION[args.environment];
  const server =
    `smtp://${encodeURIComponent(id)}:${encodeURIComponent(smtpPassword(secret, region))}` +
    `@email-smtp.${region}.amazonaws.com:587`;

  const name = await storeServer(args.environment, server, deps);
  deps.write(
    `Set AUTH_EMAIL_SERVER and BACKEND_EMAIL_SERVER in ${name} with access key ${id}. ` +
      "Redeploy the backend, then delete the user's older key.\n",
  );
}

/**
 * Copies an environment's SMTP address into DR's secret, so DR's backend sends through that
 * environment's SES until DR has an SES identity of its own. Only the secrets' names are printed.
 */
export async function copySesSmtp(
  from: Primary,
  deps: Pick<SecretsSetDependencies, "read" | "put" | "write"> & {
    readSource: SecretsSetDependencies["read"];
  },
): Promise<void> {
  const source = `openjii-ses-secrets-${from}`;
  const stored = await deps.readSource(source);
  const server = stored === null ? undefined : parseObject(source, stored).AUTH_EMAIL_SERVER;
  if (typeof server !== "string" || server === "") {
    throw new Error(`${source} holds no AUTH_EMAIL_SERVER to copy`);
  }

  const name = await storeServer("dr", server, deps);
  deps.write(
    `Copied the SMTP address in ${source} to AUTH_EMAIL_SERVER and BACKEND_EMAIL_SERVER in ` +
      `${name}. Redeploy DR's backend.\n`,
  );
}

async function run(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const store = secretsManager(args.awsProfile, REGION[args.environment]);
  const write = (output: string) => {
    process.stdout.write(output);
  };

  if (args.copyFrom) {
    const source = secretsManager(args.awsProfile, REGION[args.copyFrom]);
    await copySesSmtp(args.copyFrom, {
      readSource: source.read,
      read: store.read,
      put: store.put,
      write,
    });
    return 0;
  }

  if (process.stdin.isTTY) {
    throw new Error(`Pipe the new access key in. ${USAGE}`);
  }
  await setSesSmtp(args, {
    readInput: () => text(process.stdin),
    read: store.read,
    put: store.put,
    write,
  });
  return 0;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  process.exitCode = await run();
}
