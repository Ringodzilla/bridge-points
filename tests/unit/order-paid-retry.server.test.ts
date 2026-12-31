import { PrismaClient } from "@prisma/client";
import { AsyncLocalStorage } from "node:async_hooks";
import { appendFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  billing: vi.fn(),
  usage: vi.fn(),
  database: { client: null as PrismaClient | null, current: null as (() => PrismaClient) | null },
}));
vi.mock("../../app/db.server", () => ({
  default: new Proxy({}, { get: (_, key) => {
    if (!mocks.database.client) throw Error("Test DB not initialized");
    return Reflect.get(mocks.database.current?.() ?? mocks.database.client, key);
  } }),
}));
vi.mock("../../app/shopify.server", () => ({ unauthenticated: { admin: mocks.admin } }));
vi.mock("../../app/lib/billing.server", () => ({
  getBridgePointsBillingGate: mocks.billing,
  recordProcessedOrderUsageCharge: mocks.usage,
}));

import { processOrderPaidGrant, retryFailedOrderPaidGrant } from "../../app/lib/store-credit.server";
import { action } from "../../app/routes/api.internal.order-paid-retries";

const shop = "synthetic.invalid";
const orderId = "gid://shopify/Order/123";
const customerId = "gid://shopify/Customer/456";
const nativePgUrl = process.env.BRIDGEPOINT_NATIVE_PG_TEST_URL;
const workerScope = new AsyncLocalStorage<PrismaClient>();
let dir: string | undefined;
let db: PrismaClient;
let secondWorker: PrismaClient | undefined;
let fixtureVerified = false;

async function recordNativeEvidence(kind: string, evidence: Record<string, unknown>) {
  const resultLog = process.env.BRIDGEPOINT_PG_RESULT_LOG;
  if (!resultLog) throw Error("Native PostgreSQL evidence log missing");
  await appendFile(resultLog, JSON.stringify({ kind, ...evidence }) + "\n", { mode: 0o600 });
}

function fixturePostgresUrl() {
  const url = new URL(nativePgUrl ?? "");
  if (url.protocol !== "postgresql:" || url.hostname !== "127.0.0.1" ||
      url.username !== "fixture" || url.pathname !== "/bridgepoint_retry_fixture" ||
      !url.port || !url.password || url.search || url.hash) {
    throw Error("Refusing PostgreSQL URL outside the dedicated loopback test fixture");
  }
  url.searchParams.set("connection_limit", "1");
  return url.toString();
}

function workerTwo<T>(run: () => Promise<T>): Promise<T> {
  return secondWorker ? workerScope.run(secondWorker, run) : run();
}

let requests: number;
let credits: number;
let mode: "normal" | "throttle" | "always-throttle" | "timeout" | "unknown" | "stale-during-dispatch";
let barrier: (() => Promise<void>) | undefined;
const admin = {
  graphql: async (query: string, options?: { variables?: Record<string, unknown> }) => {
    if (query.includes("query BridgePointsShopContext")) {
      return Response.json({ data: { shop: { currencyCode: "JPY", ianaTimezone: "Asia/Tokyo" } } });
    }
    if (!query.includes("mutation BridgePointsManualCredit")) throw Error("Unexpected external operation");
    requests++;
    if ((requests === 1 && mode === "throttle") || mode === "always-throttle") {
      return Response.json({ errors: [{ message: "Throttled", extensions: { code: "THROTTLED" } }] });
    }
    credits++;
    if (mode === "stale-during-dispatch") {
      await db.grantExecutionLock.updateMany({ data: { status: "unknown", failureCategory: "UNKNOWN", nextRetryAt: null } });
    }
    if (requests === 1 && mode === "timeout") throw Error("network timeout after commit");
    if (requests === 1 && mode === "unknown") throw Error("response parse failure after commit");
    const input = options?.variables?.creditInput as { creditAmount: { amount: string; currencyCode: string }; expiresAt: string };
    return Response.json({ data: { storeCreditAccountCredit: {
      storeCreditAccountTransaction: {
        id: "gid://shopify/StoreCreditAccountCreditTransaction/" + credits,
        amount: input.creditAmount, createdAt: new Date().toISOString(), expiresAt: input.expiresAt,
        account: { id: "gid://shopify/StoreCreditAccount/1", balance: input.creditAmount },
      }, userErrors: [],
    } } });
  },
};
const row = () => db.grantExecutionLock.findFirstOrThrow({ where: { shop } });
const initial = () => processOrderPaidGrant({ admin, shop, orderId, customerId, orderTotalAmount: "10000" });
const manual = async () => retryFailedOrderPaidGrant({ admin, shop, key: (await row()).key });
const due = async () => db.grantExecutionLock.updateMany({ where: { shop }, data: { nextRetryAt: new Date(Date.now() - 1000) } });
async function post() {
  const response = await action({ request: new Request("https://synthetic.invalid/api/internal/order-paid-retries", {
    method: "POST", headers: { authorization: "Bearer fixture-only" },
  }), params: {}, context: {} } as Parameters<typeof action>[0]);
  expect(response.status).toBe(200);
  return response.json() as Promise<{ processedCount: number; results: { status: string }[] }>;
}
function synchronizeClaims() {
  let count = 0;
  let done!: () => void;
  const ready = new Promise<void>((resolve) => { done = resolve; });
  barrier = async () => { if (++count === 2) done(); await ready; };
}
beforeEach(async () => {
  fixtureVerified = false;
  if (nativePgUrl) {
    const datasourceUrl = fixturePostgresUrl();
    db = new PrismaClient({ datasourceUrl });
    secondWorker = new PrismaClient({ datasourceUrl });
    const identity = await db.$queryRaw<Array<{ database: string; owner: string; address: string; version: string; pid: number }>>`SELECT current_database() AS database, current_user AS owner,
        inet_server_addr()::text AS address, version(), pg_backend_pid() AS pid`;
    const other = await secondWorker.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
    if (identity[0]?.database !== "bridgepoint_retry_fixture" || identity[0]?.owner !== "fixture" ||
        (identity[0]?.address !== "127.0.0.1/32" && identity[0]?.address !== "127.0.0.1") ||
        !identity[0]?.version.startsWith("PostgreSQL ") || identity[0]?.pid === other[0]?.pid) {
      throw Error("Refusing database identity or shared backend");
    }
    // No setup or cleanup outside a freshly initialized dedicated fixture.
    if (await db.grantExecutionLock.count({ where: { shop: { not: shop } } }) ||
        await db.shopSettings.count({ where: { shop: { not: shop } } })) {
      throw Error("Unexpected non-fixture rows; refusing cleanup");
    }
    fixtureVerified = true;
    await db.grantExecutionLock.deleteMany({ where: { shop } });
    await db.shopSettings.deleteMany({ where: { shop } });
    await recordNativeEvidence("NATIVE_POSTGRES", { version: identity[0].version,
      database: identity[0].database, address: identity[0].address,
      backends: [identity[0].pid, other[0].pid] });
  } else {
    dir = await mkdtemp(join(tmpdir(), "bridgepoint-retry-"));
    db = new PrismaClient({ datasourceUrl: "file:" + join(dir, "fixture.sqlite") });
    // The foundation already includes the later duplicate columns; use its exact schema,
    // not the known duplicate-column migration chain or any configured database URL.
    const sql = await readFile("prisma/migrations/20260417000100_add_bridge_points_foundation/migration.sql", "utf8");
    for (const statement of sql.split(";").map((s) => s.trim()).filter(Boolean)) {
      await db.$executeRawUnsafe(statement);
    }
  }
  mocks.database.client = db;
  mocks.database.current = () => workerScope.getStore() ?? db;
  await db.shopSettings.create({ data: { shop, defaultGrantCurrencyCode: "JPY" } });
  requests = credits = 0;
  mode = "normal";
  barrier = undefined;
  mocks.admin.mockResolvedValue({ admin });
  mocks.billing.mockImplementation(async () => {
    if (barrier) await barrier();
    return { ok: true, hasActivePayment: true };
  });
  mocks.usage.mockResolvedValue({ status: "processed" });
  vi.stubEnv("ORDER_PAID_RETRY_JOB_SECRET", "fixture-only");
});
afterEach(async ({ task }) => {
  if (nativePgUrl && fixtureVerified) {
    const rows = await db.$queryRaw<Array<{ status: string; failureCategory: string | null; retryCount: number }>>`SELECT status, "failureCategory", "retryCount" FROM "GrantExecutionLock" WHERE shop = ${shop}`;
    await recordNativeEvidence("NATIVE_RESULT", { test: task.name, requests, credits,
      usageCalls: mocks.usage.mock.calls.length, rows });
  }
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  await db?.$disconnect();
  await secondWorker?.$disconnect();
  secondWorker = undefined;
  mocks.database.client = null;
  mocks.database.current = null;
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = undefined;
});

describe(`order-paid retry safety (actual Prisma + ${nativePgUrl ? "native PostgreSQL" : "temporary SQLite"}; mocked Shopify)`, () => {
  it("initial concurrent webhook grants once", async () => {
    const results = await Promise.all([initial(), workerTwo(initial)]);
    expect(results.map((r) => r.status).sort()).toEqual(["duplicate", "processed"]);
    expect(credits).toBe(1);
    expect(await db.grantExecutionLock.count()).toBe(1);
  });
  it("concurrent daily POSTs grant once with atomic CAS", async () => {
    mode = "throttle";
    expect((await initial()).status).toBe("failed");
    await due(); synchronizeClaims();
    const results = await Promise.all([post(), workerTwo(post)]);
    expect(results.flatMap((r) => r.results).filter((r) => r.status === "processed")).toHaveLength(1);
    expect(credits).toBe(1);
    expect((await row()).retryCount).toBe(1);
    expect(mocks.usage).toHaveBeenCalledTimes(1);
  });
  it("manual and scheduled retry racing grant only once", async () => {
    mode = "throttle"; await initial(); await due(); synchronizeClaims();
    await Promise.allSettled([manual(), workerTwo(post)]);
    expect(credits).toBe(1);
    expect((await row()).retryCount).toBe(1);
    expect((await row()).status).toBe("processed");
  });
  it.each(["timeout", "unknown"] as const)("commit then %s quarantines, no automatic or manual resend", async (failure) => {
    mode = failure; expect((await initial()).status).toBe("unknown");
    expect((await row()).failureCategory).toBe("UNKNOWN");
    expect((await post()).processedCount).toBe(0);
    await expect(manual()).rejects.toThrow("結果不明");
    const key = (await row()).key;
    const bypass = { admin, shop, key, allowUnknown: true };
    await expect(retryFailedOrderPaidGrant(bypass)).rejects.toThrow("結果不明");
    expect(credits).toBe(1);
    expect(mocks.usage).not.toHaveBeenCalled();
  });
  it("definitive throttle then retry, never resend completed", async () => {
    mode = "throttle"; await initial(); await due();
    const original = JSON.parse((await row()).payloadJson!);
    expect((await post()).results[0].status).toBe("processed");
    expect(JSON.parse((await row()).payloadJson!).grantExpiresAt).toBe(original.grantExpiresAt);
    expect((await post()).processedCount).toBe(0);
    await expect(manual()).rejects.toThrow();
    expect(credits).toBe(1);
  });
  it("stale retrying lock quarantines, never reclaims", async () => {
    mode = "throttle"; await initial();
    await db.grantExecutionLock.updateMany({ data: { status: "retrying", nextRetryAt: null, updatedAt: new Date(Date.now() - 7200000) } });
    expect((await post()).processedCount).toBe(0);
    expect((await row()).status).toBe("unknown");
    await expect(manual()).rejects.toThrow("結果不明");
    expect(credits).toBe(0);
  });
  it("missing lock cannot be inferred by the retry job", async () => {
    expect((await post()).processedCount).toBe(0);
    expect(credits).toBe(0);
  });
  it("auto-grant disabled before retry prevents dispatch", async () => {
    mode = "throttle"; await initial(); await due();
    await db.shopSettings.update({ where: { shop }, data: { autoGrantEnabled: false } });
    await post(); await expect(manual()).rejects.toThrow();
    expect(credits).toBe(0);
  });
  it("legacy TEMPORARY record quarantines without dispatch", async () => {
    mode = "throttle"; await initial(); await due();
    const payload = JSON.parse((await row()).payloadJson!);
    delete payload.retrySafetyVersion;
    await db.grantExecutionLock.updateMany({ data: { payloadJson: JSON.stringify(payload) } });
    await post(); expect((await row()).status).toBe("unknown"); expect(credits).toBe(0);
  });
  it("rejects inactive billing and changed rule without dispatch", async () => {
    mode = "throttle"; await initial(); await due();
    mocks.billing.mockResolvedValue({ ok: true, hasActivePayment: false });
    await post(); expect(credits).toBe(0);
    mocks.billing.mockResolvedValue({ ok: true, hasActivePayment: true });
    await db.shopSettings.update({ where: { shop }, data: { grantRateNumerator: 2 } });
    await expect(manual()).rejects.toThrow(); expect(credits).toBe(0);
  });
  it("retry deadline stays fixed even after another definitive throttle", async () => {
    mode = "always-throttle"; await initial(); await due();
    const first = (await row()).retryEligibleUntil;
    await post();
    expect((await row()).retryEligibleUntil).toEqual(first);
    expect(credits).toBe(0);
  });
  it("missing settings and mismatched shop do not dispatch", async () => {
    mode = "throttle"; await initial(); await due();
    await expect(retryFailedOrderPaidGrant({ admin, shop: "other.invalid", key: (await row()).key })).rejects.toThrow();
    await db.shopSettings.delete({ where: { shop } });
    await expect(manual()).rejects.toThrow();
    expect(await db.shopSettings.count()).toBe(0);
    expect(credits).toBe(0);
  });
  it("stale worker cannot overwrite quarantined result or dispatch again", async () => {
    mode = "stale-during-dispatch";
    await expect(initial()).rejects.toThrow("再送せず照合");
    expect((await row()).status).toBe("unknown");
    expect((await post()).processedCount).toBe(0);
    await expect(manual()).rejects.toThrow();
    expect(credits).toBe(1);
    expect(mocks.usage).not.toHaveBeenCalled();
  });

  it.each([
    "TIMEOUT", "timed out", "network", "fetch failed", "ECONNRESET", "EHOSTUNREACH",
    "HTTP 503", "HTTP 502", "HTTP 500", "rate limit", "throttle", "too many requests",
    "not approved to access the customer object", "protected customer data", "ACCESS_DENIED",
    "Customer not found", "権限がありません", "見つかりません", "通貨が異なります", "Invalid currency",
    "", "unexpected response", "customer error", "not found", "customer not found: network timeout",
  ])("arbitrary thrown message is insufficient rejection evidence: %s", async (message) => {
    const transport = {
      graphql: async (query: string, options?: { variables?: Record<string, unknown> }) => {
        if (query.includes("mutation BridgePointsManualCredit")) {
          requests++;
          credits++; // Model a dispatch that committed before the response was lost.
          throw Error(message);
        }
        return admin.graphql(query, options);
      },
    };
    const result = await processOrderPaidGrant({
      admin: transport, shop, orderId, customerId, orderTotalAmount: "10000",
    });
    expect(result.status).toBe("unknown");
    expect((await row()).failureCategory).toBe("UNKNOWN");
    expect((await post()).processedCount).toBe(0);
    await expect(manual()).rejects.toThrow("結果不明");
    expect(credits).toBe(1);
  });

});
