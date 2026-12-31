import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { flyReleaseFindings } from "../../scripts/fly-release-config.mjs";

const source = readFileSync(new URL("../../fly.toml", import.meta.url), "utf8");
describe("Fly release guard", () => {
  it("accepts the integrated suspend and guarded migration policy", () => {
    expect(flyReleaseFindings(source)).toEqual([]);
  });
  it.each([
    ['auto_stop_machines = "suspend"', "auto_stop_machines = false"],
    ['auto_stop_machines = "suspend"', 'auto_stop_machines = "stop"'],
    ["min_machines_running = 0", "min_machines_running = 1"],
    ["min_machines_running = 0", ""],
    ["auto_start_machines = true", "auto_start_machines = false"],
    ['primary_region = "nrt"', 'primary_region = "iad"'],
    ['release_command = "npm run release:migrate"', 'release_command = "npm run prisma:prod:migrate"'],
  ])("rejects %s replaced with %s", (before, after) => {
    expect(flyReleaseFindings(source.replace(before, after))).not.toEqual([]);
  });
  it("rejects invalid TOML", () => {
    expect(flyReleaseFindings("[invalid")).not.toEqual([]);
  });
});
