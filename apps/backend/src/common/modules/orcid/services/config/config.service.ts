import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import { orcidConfigSchema } from "./config.types";
import type { OrcidClient, OrcidConfig } from "./config.types";

@Injectable()
export class OrcidConfigService {
  private readonly logger = new Logger(OrcidConfigService.name);
  private readonly config: OrcidConfig;

  constructor(private readonly configService: ConfigService) {
    this.config = {
      clientId: this.read("orcid.clientId"),
      clientSecret: this.read("orcid.clientSecret"),
      environment:
        this.configService.get<string>("orcid.environment") === "sandbox"
          ? "sandbox"
          : "production",
    };

    try {
      orcidConfigSchema.parse(this.config);
    } catch (error) {
      this.logger.error({
        msg: "Invalid ORCID configuration",
        operation: "validateConfig",
        error,
      });
      throw new Error(
        `ORCID configuration validation failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /** A blank value counts as unset. */
  private read(key: string): string | undefined {
    const value = this.configService.get<string>(key)?.trim();
    return value === "" ? undefined : value;
  }

  /** The client a read-public token is asked for with; null reads anonymously. */
  get client(): OrcidClient | null {
    const { clientId, clientSecret } = this.config;
    return clientId !== undefined && clientSecret !== undefined ? { clientId, clientSecret } : null;
  }

  get environment(): OrcidConfig["environment"] {
    return this.config.environment;
  }
}
