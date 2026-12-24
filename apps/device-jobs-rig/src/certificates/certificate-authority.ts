import {
  BasicConstraintsExtension,
  SubjectAlternativeNameExtension,
  X509CertificateGenerator,
} from "@peculiar/x509";
import { KeyObject } from "node:crypto";
import type { webcrypto } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

const KEY_ALGORITHM = { name: "ECDSA", namedCurve: "P-256" };
const SIGNING_ALGORITHM = { name: "ECDSA", hash: "SHA-256" };
/** X.509 allows no longer common name, while a thing name may have 128 characters. */
const MAX_COMMON_NAME = 64;

export interface KeyAndCertificate {
  readonly key: string;
  readonly certificate: string;
}

/** Signs the rig's own server certificate and one certificate per virtual Ambyte. */
export class CertificateAuthority {
  private constructor(
    private readonly directory: string,
    private readonly keys: webcrypto.CryptoKeyPair,
    readonly certificate: string,
    private readonly name: string,
  ) {}

  /** Empties the directory, so no certificate outlives the authority that signed it. */
  static async create(directory: string): Promise<CertificateAuthority> {
    await rm(directory, { recursive: true, force: true });
    await mkdir(directory, { recursive: true, mode: 0o700 });

    const name = "CN=openJII device jobs rig";
    const keys = await CertificateAuthority.generateKeys();
    const root = await X509CertificateGenerator.createSelfSigned({
      name,
      keys,
      signingAlgorithm: SIGNING_ALGORITHM,
      extensions: [new BasicConstraintsExtension(true, undefined, true)],
    });

    const certificate = root.toString("pem");
    await writeFile(join(directory, "authority.crt.pem"), certificate);

    return new CertificateAuthority(directory, keys, certificate, name);
  }

  async issueForServer(): Promise<KeyAndCertificate> {
    return this.issue("server", [
      new SubjectAlternativeNameExtension([
        { type: "dns", value: "localhost" },
        { type: "ip", value: "127.0.0.1" },
      ]),
    ]);
  }

  async issueForThing(thingName: string): Promise<KeyAndCertificate> {
    return this.issue(thingName, []);
  }

  private async issue(
    commonName: string,
    extensions: SubjectAlternativeNameExtension[],
  ): Promise<KeyAndCertificate> {
    const keys = await CertificateAuthority.generateKeys();
    const issued = await X509CertificateGenerator.create({
      subject: [{ CN: [commonName.slice(0, MAX_COMMON_NAME)] }],
      issuer: this.name,
      publicKey: keys.publicKey,
      signingKey: this.keys.privateKey,
      signingAlgorithm: SIGNING_ALGORITHM,
      extensions,
    });

    const key = KeyObject.from(keys.privateKey).export({ type: "pkcs8", format: "pem" }).toString();
    const certificate = issued.toString("pem");
    const file = join(this.directory, encodeURIComponent(commonName));

    await writeFile(`${file}.key.pem`, key, { mode: 0o600 });
    await writeFile(`${file}.crt.pem`, certificate);

    return { key, certificate };
  }

  private static generateKeys(): Promise<webcrypto.CryptoKeyPair> {
    return crypto.subtle.generateKey(KEY_ALGORITHM, true, ["sign", "verify"]);
  }
}
