import { publicHttpsOrigin } from "./release-target.mjs";

const origin = publicHttpsOrigin(process.argv[2] ?? process.env.SHOPIFY_APP_URL);
if (!origin) {
  console.error("Usage: npm run release:smoke-http -- https://approved-public-host");
  process.exit(1);
}

const checks = [
  ["/healthz", "ok"],
  ["/readyz", "ready"],
  ["/privacy-policy.html", "/support"],
  ["/terms-of-service.html", "/support"],
  ["/support", "サポート窓口へ"],
];
let failed = false;
for (const [path, expected] of checks) {
  const started = performance.now();
  try {
    const response = await fetch(new URL(path, origin), {
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
    const type = response.headers.get("Content-Type") ?? "";
    const bodyOk = path.endsWith("z")
      ? type.includes("application/json") && (await response.json()).status === expected
      : type.includes("text/html") && (await response.text()).includes(expected);
    const ok = response.status === 200 && bodyOk;
    console.log(`${ok ? "PASS" : "FAIL"} ${path} HTTP ${response.status} ${Math.round(performance.now() - started)}ms`);
    failed ||= !ok;
  } catch {
    // Do not echo exceptions or response bodies, which may contain private details.
    console.error(`FAIL ${path} request, TLS, redirect, or response validation failed`);
    failed = true;
  }
}
if (failed) process.exitCode = 1;
