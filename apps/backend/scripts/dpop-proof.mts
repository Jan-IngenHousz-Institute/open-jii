import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";

export function createDpopProofSigner() {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({
    typ: "dpop+jwt",
    alg: "ES256",
    jwk: publicKey.export({ format: "jwk" }),
  });

  return (url: string | URL, accessToken?: string) => {
    const target = new URL(url);
    const claims = encode({
      jti: randomUUID(),
      htm: "POST",
      htu: `${target.origin}${target.pathname}`,
      iat: Math.floor(Date.now() / 1000),
      ...(accessToken && { ath: createHash("sha256").update(accessToken).digest("base64url") }),
    });
    const signature = sign("sha256", Buffer.from(`${header}.${claims}`), {
      key: privateKey,
      dsaEncoding: "ieee-p1363",
    });
    return `${header}.${claims}.${signature.toString("base64url")}`;
  };
}
