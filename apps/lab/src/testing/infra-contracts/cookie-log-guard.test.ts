import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

function terraformFiles(path: string): string[] {
  return readdirSync(path, { withFileTypes: true }).flatMap((entry) => {
    const name = join(path, entry.name);
    if (entry.isDirectory()) return entry.name.startsWith(".") ? [] : terraformFiles(name);
    return entry.name.endsWith(".tf") ? [name] : [];
  });
}
it("permits only the reviewed redacted WAF sink and keeps CDN/ALB logs and request sampling off", () => {
  const wafSinks: string[] = [];
  // Fail closed on every other sink. The one WAF destination is protected by
  // the redaction/filter/retention assertions in the offline provider plan.
  for (const path of terraformFiles("../../infrastructure/modules/lab")) {
    const source = readFileSync(path, "utf8").replace(/#.*$/gm, "");
    expect(source, path).not.toMatch(/\b(logging_config|access_logs|connection_logs)\s*\{/);
    expect(source, path).not.toMatch(
      /resource\s+"aws_(cloudfront_realtime_log_config|cloudwatch_log_delivery_source)"/,
    );
    for (const match of source.matchAll(
      /resource\s+"aws_wafv2_web_acl_logging_configuration"\s+"([^"]+)"/g,
    )) {
      expect(match[1], path).toBe("app");
      wafSinks.push(path);
      const sink = source.slice(match.index);
      expect(sink).toContain("query_string {}");
      for (const header of ["cookie", "authorization", "referer"])
        expect(sink).toContain(`single_header { name = "${header}" }`);
      expect(sink).toMatch(/default_behavior\s*=\s*"DROP"/);
    }
    for (const sample of source.matchAll(/sampled_requests_enabled\s*=\s*([^\n]+)/g))
      expect(sample[1].trim(), path).toBe("false");
  }
  expect(wafSinks).toEqual(["../../infrastructure/modules/lab/waf.tf"]);
});
