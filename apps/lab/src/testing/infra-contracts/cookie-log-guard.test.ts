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
  const modules = "../../infrastructure/modules";
  const edge = readFileSync(join(modules, "lab/edge.tf"), "utf8").replace(/#.*$/gm, "");
  const alb = edge.match(/^module "alb" \{([\s\S]*?)^\}/m)?.[1];
  expect(alb).toMatch(/^\s*source\s*=\s*"\.\.\/alb"\s*$/m);
  expect(alb).toMatch(/^\s*enable_access_logs\s*=\s*false\s*$/m);

  const files = ["lab", "alb"].flatMap((name) => terraformFiles(join(modules, name)));
  const accessBlocks: string[] = [];
  for (const path of files) {
    const source = readFileSync(path, "utf8").replace(/#.*$/gm, "");
    for (const block of source.matchAll(/dynamic\s+"access_logs"\s*\{([^{}]*)/g)) {
      accessBlocks.push(path);
      expect(block[1].trim()).toMatch(
        /^for_each\s*=\s*var\.enable_access_logs && var\.access_logs_bucket != "" \? \[1\] : \[\]\s+content$/,
      );
    }
    expect(source, path).not.toMatch(
      /\b(logging_config|access_logs|connection_logs)\s*\{|dynamic\s+"(logging_config|connection_logs)"/,
    );
    expect(source, path).not.toMatch(
      /resource\s+"aws_(cloudfront_realtime_log_config|cloudwatch_log_delivery_source)"/,
    );
    for (const match of source.matchAll(
      /resource\s+"aws_wafv2_web_acl_logging_configuration"\s+"([^"]+)"/g,
    )) {
      expect(match[1], path).toBe("app");
      wafSinks.push(path);
    }
    for (const sample of source.matchAll(/sampled_requests_enabled\s*=\s*([^\n]+)/g))
      expect(sample[1].trim(), path).toBe("false");
  }
  expect(accessBlocks).toEqual(["../../infrastructure/modules/alb/main.tf"]);
  expect(wafSinks).toEqual(["../../infrastructure/modules/lab/waf.tf"]);
});
