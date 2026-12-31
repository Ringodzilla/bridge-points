import { describe, expect, it } from "vitest";
import { reconcile } from "../../scripts/order-paid-reconciliation.mjs";
import fixture from "../fixtures/order-paid-reconciliation.json";

describe("offline reconciliation report", () => {
  it("distinguishes proof, uncertainty, missing records, simulations, and definitive rejection", () => {
    const result = reconcile(fixture);
    expect(result.rows.map((x) => x.classification)).toEqual([
      "CONFIRMED_GRANTED", "UNKNOWN_CANDIDATES_REVIEW", "MISSING_RECORD_REVIEW",
      "DEFINITIVE_REJECTION_REVIEW", "UNKNOWN_NO_PROOF", "MISSING_RECORD_REVIEW",
    ]);
    expect(result.rows[1].candidateTransactionIds).toEqual(["credit-2"]);
    expect(result.rows.every((row) => !row.mayGrant)).toBe(true);
    expect(result.rows[5].simulationCount).toBe(1);
  });
  it("fails closed for missing pages or older orders without read_all_orders", () => {
    expect(reconcile({ ...fixture, transactionsComplete: false }).rows.every(
      (row) => row.classification === "INCOMPLETE_HISTORY")).toBe(true);
    expect(reconcile({ ...fixture, from: "2026-01-01T00:00:00Z" }).complete).toBe(false);
  });
  it("flags other rule versions, shared IDs, and ambiguous transaction evidence", () => {
    const extra = { ...fixture.locks[0], ruleVersion: "other-version" };
    expect(reconcile({ ...fixture, locks: [...fixture.locks, extra] }).rows[0].classification)
      .toBe("MULTIPLE_RECORDS_REVIEW");
  });
  it("rejects cross-shop rows and duplicate order IDs", () => {
    expect(() => reconcile({ ...fixture, orders: [...fixture.orders, { ...fixture.orders[0], shop: "other.invalid" }] })).toThrow();
    expect(() => reconcile({ ...fixture, orders: [...fixture.orders, fixture.orders[0]] })).toThrow();
  });
});
