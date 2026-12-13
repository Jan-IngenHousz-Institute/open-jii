import { GetSecretValueCommand, SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { z } from "zod";

export function secretPassword(
  arn: string,
  username: string,
  read: (arn: string) => Promise<string>,
) {
  let pending: Promise<string> | undefined;
  return () => {
    // Coalesce simultaneous opens, but never retain credentials for the next connection.
    pending ??= read(arn)
      .then((text) => {
        const credentials = z
          .object({ username: z.string(), password: z.string().min(1) })
          .parse(JSON.parse(text));
        if (credentials.username !== username)
          throw new Error("Database secret username does not match DB_USER");
        return credentials.password;
      })
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };
}
export function rdsPassword(arn: string, username: string, region = "eu-central-1") {
  const client = new SecretsManagerClient({ region });
  return secretPassword(arn, username, async (SecretId) => {
    const secret = await client.send(new GetSecretValueCommand({ SecretId }));
    if (!secret.SecretString) throw new Error("Database secret must contain JSON credentials");
    return secret.SecretString;
  });
}
