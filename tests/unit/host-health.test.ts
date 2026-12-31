import { beforeEach, describe, expect, it, vi } from "vitest";
import { loader as health } from "../../app/routes/healthz";
import { loader as ready } from "../../app/routes/readyz";
import { loader as support } from "../../app/routes/support";

const query = vi.hoisted(() => vi.fn());
vi.mock("../../app/db.server", () => ({ default: { $queryRaw: query } }));

describe("hosting endpoints", () => {
  beforeEach(() => {
    query.mockReset();
    vi.unstubAllEnvs();
  });

  it("checks liveness without connecting to the DB", async () => {
    const result = health();
    expect(result.status).toBe(200);
    expect(result.headers.get("Cache-Control")).toBe("no-store");
    expect(query).not.toHaveBeenCalled();
  });

  it("reports readiness only when the session table can be queried", async () => {
    query.mockResolvedValue([]);
    expect((await ready()).status).toBe(200);
    expect(query).toHaveBeenCalledTimes(1);
  });

  it("redacts database errors from public responses", async () => {
    query.mockRejectedValue(new Error("private connection details"));
    const result = await ready();
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ status: "unavailable" });
  });

  it("blocks launch if there is no public support route or the URL points back to itself", async () => {
    vi.stubEnv("SUPPORT_URL", "");
    expect(support().status).toBe(503);
    vi.stubEnv("SHOPIFY_APP_URL", "https://staging.bridgepoint-demo.net");
    vi.stubEnv("SUPPORT_URL", "https://staging.bridgepoint-demo.net/support/");
    expect(support().status).toBe(503);
    vi.stubEnv("SUPPORT_URL", "mailto:help@bridgepoint-demo.net");
    const result = support();
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ link: "mailto:help@bridgepoint-demo.net" });
    vi.unstubAllEnvs();
  });
});
