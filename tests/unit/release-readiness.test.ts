import { afterEach, describe, expect, it, vi } from "vitest";
import { loader } from "../../app/routes/app.release-readiness";

vi.mock("../../app/shopify.server", () => ({
  authenticate: { admin: vi.fn() },
}));

const requestUrl = new URL(
  "https://example.invalid/app/release-readiness?shop=test.myshopify.com",
);
const loaderArgs: Parameters<typeof loader>[0] = {
  request: new Request(requestUrl),
  url: requestUrl,
  pattern: "/app/release-readiness",
  params: {},
  context: {},
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("internal release-readiness route", () => {
  it("redirects production requests to merchant help without losing shop context", async () => {
    vi.stubEnv("NODE_ENV", "production");

    const result = await loader(loaderArgs).catch((error: unknown) => error);
    expect(result).toBeInstanceOf(Response);
    if (!(result instanceof Response)) throw new Error("Expected a redirect");
    expect(result.status).toBe(302);
    expect(result.headers.get("Location")).toBe("/app/about?shop=test.myshopify.com");
  });

  it("keeps the checklist available in development", async () => {
    vi.stubEnv("NODE_ENV", "development");

    const result = await loader(loaderArgs);
    expect(result.localReadyItems.length).toBeGreaterThan(0);
  });
});
