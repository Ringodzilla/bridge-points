export const ORDER_PAID_TRIGGER_TOPIC = "orders/paid";
export const ORDER_PAID_GRANT_RULE_VERSION = "2026-06-v1";
export const ORDER_PAID_LOCK_RETENTION_DAYS = 400;
const ORDER_PAID_LOCK_PREFIX = "order_paid";
const ORDER_PAID_RETRY_WINDOW_DAYS = 30;
const ORDER_PAID_AUTO_RETRY_INTERVAL_HOURS = 24;

export type GrantFailureCategory = "TEMPORARY" | "PERMANENT" | "UNKNOWN";

export function buildOrderPaidGrantLockKey({
  orderId,
  ruleVersion = ORDER_PAID_GRANT_RULE_VERSION,
}: {
  orderId: string;
  ruleVersion?: string;
}) {
  return `${ORDER_PAID_LOCK_PREFIX}:${ruleVersion}:${orderId.trim()}`;
}

// Only structured, definitive rejection evidence can make a dispatch retryable.
export function classifyOrderPaidGrantError(evidence: "throttled" | "rejected" | "ambiguous"): {
  status: "failed" | "unknown";
  failureCategory: GrantFailureCategory;
} {
  if (evidence === "throttled") {
    return { status: "failed", failureCategory: "TEMPORARY" };
  }
  if (evidence === "rejected") {
    return { status: "failed", failureCategory: "PERMANENT" };
  }
  return { status: "unknown", failureCategory: "UNKNOWN" };
}

export function calculateOrderPaidGrantAmount({
  orderTotalAmount,
  grantRateNumerator,
  grantRateDenominator,
}: {
  orderTotalAmount: string;
  grantRateNumerator: number;
  grantRateDenominator: number;
}) {
  const parsedOrderTotalAmount = Number(orderTotalAmount);

  if (!Number.isFinite(parsedOrderTotalAmount) || parsedOrderTotalAmount <= 0) {
    throw new Error("注文金額は 0 より大きい数値で入力してください。");
  }

  return Math.floor(
    (parsedOrderTotalAmount * grantRateNumerator) / grantRateDenominator,
  );
}

export function buildOrderPaidRetryWindow(now = new Date()) {
  const retryEligibleUntil = new Date(now);
  retryEligibleUntil.setUTCDate(
    retryEligibleUntil.getUTCDate() + ORDER_PAID_RETRY_WINDOW_DAYS,
  );

  const nextRetryAt = new Date(now);
  nextRetryAt.setUTCHours(
    nextRetryAt.getUTCHours() + ORDER_PAID_AUTO_RETRY_INTERVAL_HOURS,
  );

  return {
    retryEligibleUntil,
    nextRetryAt,
  };
}

export function parseGrantLockPayload(payloadJson: string | null) {
  if (!payloadJson) {
    return null;
  }

  try {
    const parsed = JSON.parse(payloadJson) as Record<string, unknown>;
    if (
      typeof parsed.orderId === "string" &&
      typeof parsed.customerId === "string" &&
      typeof parsed.orderTotalAmount === "string"
    ) {
      return parsed;
    }
  } catch {
    return null;
  }
}
