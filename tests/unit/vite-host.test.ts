import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

function loadWithHost(host: string, appUrl?: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, HOST: host };
  delete env.SHOPIFY_APP_URL;
  if (appUrl !== undefined) env.SHOPIFY_APP_URL = appUrl;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { loadConfigFromFile } from "vite";
    const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, "vite.config.ts");
    console.log(JSON.stringify({ HOST: process.env.HOST ?? null,
      SHOPIFY_APP_URL: process.env.SHOPIFY_APP_URL ?? null,
      allowedHosts: loaded.config.server.allowedHosts }));
  `], { env, encoding: "utf8" });
  expect(result.status, result.stderr).toBe(0);
  return JSON.parse(result.stdout.trim());
}

describe("Vite HOST compatibility", () => {
  it("does not treat Docker's bind address as an application URL", () => {
    expect(loadWithHost("0.0.0.0")).toEqual({
      HOST: "0.0.0.0", SHOPIFY_APP_URL: null, allowedHosts: ["localhost"],
    });
  });

  it.each(["http://localhost:3000", "https://dev.bridgepoint.invalid"])("migrates a legacy URL HOST %s", (url) => {
    expect(loadWithHost(url)).toEqual({
      HOST: null, SHOPIFY_APP_URL: url, allowedHosts: [new URL(url).hostname],
    });
  });

  it("retains the bind address alongside an explicit app URL", () => {
    expect(loadWithHost("0.0.0.0", "https://app.bridgepoint.invalid")).toEqual({
      HOST: "0.0.0.0", SHOPIFY_APP_URL: "https://app.bridgepoint.invalid",
      allowedHosts: ["app.bridgepoint.invalid"],
    });
  });

  it("does not override a different explicitly configured application URL", () => {
    expect(loadWithHost("https://legacy.bridgepoint.invalid", "https://app.bridgepoint.invalid")).toEqual({
      HOST: "https://legacy.bridgepoint.invalid", SHOPIFY_APP_URL: "https://app.bridgepoint.invalid",
      allowedHosts: ["app.bridgepoint.invalid"],
    });
  });
});
