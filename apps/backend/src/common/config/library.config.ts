import { registerAs } from "@nestjs/config";

export default registerAs("library", () => ({
  docsUrl: process.env.DOCS_LIBRARY_URL ?? "https://docs.openjii.org/library.json",
}));
