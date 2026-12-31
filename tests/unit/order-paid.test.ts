import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildOrderPaidGrantLockKey,
  buildOrderPaidRetryWindow,
  calculateOrderPaidGrantAmount,
  classifyOrderPaidGrantError,
  parseGrantLockPayload,
} from "../../app/lib/order-paid";

afterEach(() => vi.useRealTimers());

describe("order paid grant rules", () => {
  it("keeps the existing deduplication key and accepts an explicit rule version", () => {
    expect(
      buildOrderPaidGrantLockKey({ orderId: " gid://shopify/Order/123 " }),
    ).toBe("order_paid:2026-06-v1:gid://shopify/Order/123");
    expect(
      buildOrderPaidGrantLockKey({ orderId: "123", ruleVersion: "next" }),
    ).toBe("order_paid:next:123");
  });

  it.each([
    ["1000", 1, 100, 10],
    ["199.99", 3, 100, 5],
    ["0.01", 1, 100, 0],
  ])(
    "floors the grant for %s at %s/%s",
    (orderTotalAmount, grantRateNumerator, grantRateDenominator, expected) => {
      expect(
        calculateOrderPaidGrantAmount({
          orderTotalAmount,
          grantRateNumerator,
          grantRateDenominator,
        }),
      ).toBe(expected);
    },
  );

  it.each(["", "0", "-1", "invalid", "Infinity"])(
    "rejects invalid order totals: %s",
    (orderTotalAmount) => {
      expect(() =>
        calculateOrderPaidGrantAmount({
          orderTotalAmount,
          grantRateNumerator: 1,
          grantRateDenominator: 100,
        }),
      ).toThrow("注文金額は 0 より大きい数値で入力してください。");
    },
  );
});

describe("order paid failure classification", () => {
  it.each([
    ["throttled", "failed", "TEMPORARY"],
    ["rejected", "failed", "PERMANENT"],
    ["ambiguous", "unknown", "UNKNOWN"],
  ] as const)("classifies only structured dispatch evidence: %s", (evidence, status, failureCategory) => {
    expect(classifyOrderPaidGrantError(evidence)).toEqual({ status, failureCategory });
  });
});

describe("order paid retry window", () => {
  it("uses UTC across a year boundary without mutating the supplied date", () => {
    const now = new Date("2026-12-31T23:30:00.000Z");
    expect(buildOrderPaidRetryWindow(now)).toEqual({
      nextRetryAt: new Date("2027-01-01T23:30:00.000Z"),
      retryEligibleUntil: new Date("2027-01-30T23:30:00.000Z"),
    });
    expect(now.toISOString()).toBe("2026-12-31T23:30:00.000Z");
  });

  it("defaults to the current time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2028-02-28T10:00:00.000Z"));
    expect(buildOrderPaidRetryWindow()).toEqual({
      nextRetryAt: new Date("2028-02-29T10:00:00.000Z"),
      retryEligibleUntil: new Date("2028-03-29T10:00:00.000Z"),
    });
  });
});

describe("grant lock payload recovery", () => {
  it("preserves extra fields needed to replay a stored grant", () => {
    const payload = {
      orderId: "123",
      customerId: "456",
      orderTotalAmount: "1000",
      grantCurrencyCode: "JPY",
      grantAmount: "10",
    };
    expect(parseGrantLockPayload(JSON.stringify(payload))).toEqual(payload);
  });

  it.each([null, "", "not json", "null"])(
    "rejects missing or unreadable payloads: %s",
    (payload) => {
      expect(parseGrantLockPayload(payload)).toBeNull();
    },
  );

  it.each([
    {},
    [],
    123,
    { orderId: 123 },
    { orderId: "123", customerId: 456 },
    { orderId: "123", customerId: "456", orderTotalAmount: 1000 },
  ])(
    "does not recover incomplete or incorrectly typed payloads: %j",
    (payload) => {
      expect(parseGrantLockPayload(JSON.stringify(payload))).toBeUndefined();
    },
  );
});
