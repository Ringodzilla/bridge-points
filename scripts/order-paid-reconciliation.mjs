// Read-only offline report. No credentials, database, network, or grant entry points.
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

/**
 * Input is a normalized, shop-scoped export. Completeness flags are assertions
 * by the collector after exhausting all cursors; absent flags fail closed.
 * A candidate is never authorization to mutate Shopify or the DB.
 */
export function reconcile(snapshot) {
  if (typeof snapshot?.shop !== "string" || !snapshot.shop ||
      !Array.isArray(snapshot.orders) || !Array.isArray(snapshot.locks) ||
      !Array.isArray(snapshot.transactions) || !Array.isArray(snapshot.manualTransactionIds)) {
    throw new Error("Invalid reconciliation snapshot");
  }
  const from = Date.parse(snapshot.from);
  const to = Date.parse(snapshot.to);
  const observedAt = Date.parse(snapshot.observedAt);
  if (![from, to, observedAt].every(Number.isFinite) || from > to || to > observedAt) {
    throw new Error("Invalid UTC reconciliation interval");
  }
  const complete = snapshot.ordersComplete === true && snapshot.locksComplete === true &&
    snapshot.transactionsComplete === true &&
    (from >= observedAt - 60 * 86400000 || snapshot.readAllOrders === true);
  const sameShop = (row) => row.shop === snapshot.shop;
  if (![...snapshot.orders, ...snapshot.locks, ...snapshot.transactions].every(sameShop)) {
    throw new Error("Cross-shop rows are forbidden");
  }
  const manualIds = new Set(snapshot.manualTransactionIds);
  const report = [];
  const seen = new Set();
  // Stable ordering irrespective of source page order.
  for (const order of [...snapshot.orders].sort((a, b) => String(a.orderId).localeCompare(String(b.orderId)))) {
    const id = order.orderId;
    const paid = Date.parse(order.paidAt);
    if (typeof id !== "string" || !Number.isFinite(paid) || seen.has(id)) {
      throw new Error("Invalid or duplicate order");
    }
    seen.add(id);
    if (paid < from || paid > to) continue;
    const locks = snapshot.locks.filter((lock) => lock.orderId === id && lock.sourceType === "order_paid");
    const simulations = snapshot.locks.filter((lock) => lock.orderId === id && lock.sourceType === "order_paid_simulation");
    // Check all rule versions and all references to the same transaction.
    const confirmed = locks.filter((lock) => lock.status === "processed" &&
      typeof lock.transactionId === "string" && !manualIds.has(lock.transactionId) &&
      snapshot.locks.filter((other) => other.transactionId === lock.transactionId).length === 1 &&
      snapshot.transactions.filter((txn) => txn.id === lock.transactionId &&
        txn.kind === "credit" && txn.customerId === order.customerId &&
        txn.accountId === lock.accountId && txn.currencyCode === lock.currencyCode &&
        txn.amount === lock.amount && txn.expiresAt === lock.expiresAt).length === 1);
    let classification, candidates = [];
    if (!complete) classification = "INCOMPLETE_HISTORY";
    else if (order.financialStatus !== "PAID" || order.cancelled || !order.customerId) classification = "INELIGIBLE_OR_REVIEW";
    else if (confirmed.length === 1 && locks.length === 1) classification = "CONFIRMED_GRANTED";
    else if (confirmed.length > 1 || locks.length > 1) classification = "MULTIPLE_RECORDS_REVIEW";
    else if (!locks.length) classification = "MISSING_RECORD_REVIEW";
    else {
      const lock = locks[0];
      if (lock.status === "failed" && lock.retrySafetyVersion === 1 &&
          lock.dispatcherEvidence === "throttled") classification = "DEFINITIVE_REJECTION_REVIEW";
      else {
        const start = Date.parse(lock.attemptStartedAt);
        const end = Date.parse(lock.attemptEndedAt);
        candidates = snapshot.transactions.filter((txn) => txn.kind === "credit" &&
          txn.customerId === order.customerId && !manualIds.has(txn.id) &&
          (!lock.accountId || txn.accountId === lock.accountId) &&
          txn.amount === lock.amount && txn.currencyCode === lock.currencyCode &&
          txn.expiresAt === lock.expiresAt && Number.isFinite(start) && Number.isFinite(end) &&
          Date.parse(txn.createdAt) >= start && Date.parse(txn.createdAt) <= end)
          .map((txn) => txn.id).sort();
        classification = candidates.length ? "UNKNOWN_CANDIDATES_REVIEW" : "UNKNOWN_NO_PROOF";
      }
    }
    report.push({ orderId: id, classification, candidateTransactionIds: candidates,
      ruleVersions: [...new Set(locks.map((lock) => lock.ruleVersion))].sort(),
      simulationCount: simulations.length, mayGrant: false });
  }
  return { shop: snapshot.shop, from: snapshot.from, to: snapshot.to, complete,
    readOnly: true, rows: report };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.length !== 3) throw Error("Usage: node scripts/order-paid-reconciliation.mjs <snapshot.json>");
  const snapshot = JSON.parse(await readFile(process.argv[2], "utf8"));
  console.log(JSON.stringify(reconcile(snapshot), null, 2));
}
