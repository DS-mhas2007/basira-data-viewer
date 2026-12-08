import { describe, expect, it } from "vitest";
import { extractDateTryCasts, getSourceColumnQuality } from "./evidence";
import type { HealthReport } from "./data-health";

const health = {
  columns: [
    { name: "OrderDate", type: "VARCHAR", nullCount: 12, nullRatio: 0.1 },
    { name: "TotalAmount", type: "DOUBLE", nullCount: 2, nullRatio: 0.02 },
    { name: "Customer Name", type: "VARCHAR", nullCount: 5, nullRatio: 0.04 },
  ],
} as HealthReport;

describe("getSourceColumnQuality", () => {
  it("returns only source columns referenced by the SQL", () => {
    expect(
      getSourceColumnQuality(
        'SELECT MAX(TRY_CAST("OrderDate" AS DATE)) AS latest FROM "dataset" LIMIT 1',
        health,
      ),
    ).toEqual([
      { name: "OrderDate", type: "VARCHAR", nullCount: 12, nullRatio: 0.1 },
    ]);
  });

  it("matches bare identifiers and ignores names that only occur inside string literals", () => {
    expect(
      getSourceColumnQuality(
        "SELECT COUNT(*) AS n FROM dataset WHERE TotalAmount > 0 AND note = 'OrderDate' LIMIT 1",
        health,
      ).map((column) => column.name),
    ).toEqual(["TotalAmount"]);
  });

  it("returns no source metadata when the health report is unavailable", () => {
    expect(getSourceColumnQuality('SELECT "OrderDate" FROM dataset', null)).toEqual([]);
  });
});

describe("extractDateTryCasts", () => {
  it("detects explicit DATE and TIMESTAMP TRY_CAST expressions", () => {
    expect(extractDateTryCasts('SELECT TRY_CAST("OrderDate" AS DATE), TRY_CAST(created_at AS TIMESTAMP) FROM dataset')).toEqual([
      { column: "OrderDate", target: "DATE" },
      { column: "created_at", target: "TIMESTAMP" },
    ]);
  });

  it("ignores string literals, comments, and unsupported target types", () => {
    expect(extractDateTryCasts("SELECT 'TRY_CAST(OrderDate AS DATE)' AS note, TRY_CAST(amount AS DOUBLE) FROM dataset -- TRY_CAST(x AS DATE)")).toEqual([]);
  });

  it("does not guess from CAST or column names", () => {
    expect(extractDateTryCasts("SELECT CAST(OrderDate AS DATE), OrderDate FROM dataset")).toEqual([]);
  });
});

import { buildSampleWarnings } from "./evidence";

describe("buildSampleWarnings", () => {
  it("warns on a small overall sample", () => {
    expect(buildSampleWarnings("SELECT 1", [], 12)[0]).toContain("12 صفاً");
  });
  it("is silent for adequate samples or unknown size", () => {
    expect(buildSampleWarnings("SELECT 1", [], 500)).toEqual([]);
    expect(buildSampleWarnings("SELECT 1", [], null)).toEqual([]);
  });
  it("flags tiny groups only when a count column exists", () => {
    const rows = [
      { city: "a", count: 2 },
      { city: "b", count: 50 },
    ];
    expect(buildSampleWarnings("SELECT city, count(*) AS count FROM t GROUP BY city", rows, 100)[0]).toContain("1 من المجموعات");
    expect(buildSampleWarnings("SELECT city, avg(x) AS m FROM t GROUP BY city", [{ city: "a", m: 3 }], 100)).toEqual([]);
  });
});

import { buildMethodFitWarnings } from "./evidence";

describe("buildMethodFitWarnings", () => {
  const col = (name: string, distinctCount: number) => ({
    name, type: "BIGINT", isNumeric: true, nullCount: 0, nullRatio: 0, distinctCount,
    min: 0, max: 9, median: 1, typeMismatchCount: 0,
  });
  const health = { columns: [col("customer_id", 500), col("price", 80), col("flag", 1)] } as unknown as HealthReport;
  it("flags averaging an id-like column", () => {
    expect(buildMethodFitWarnings("SELECT AVG(customer_id) FROM t", health)[0]).toContain("معرّفاً");
    expect(buildMethodFitWarnings('SELECT sum("customer_id") FROM t', health)).toHaveLength(1);
  });
  it("does not flag real measures", () => {
    expect(buildMethodFitWarnings("SELECT AVG(price) FROM t", health)).toEqual([]);
  });
  it("flags correlation with a constant column", () => {
    expect(buildMethodFitWarnings("SELECT corr(price, flag) FROM t", health)[0]).toContain("ثابت");
  });
  it("is silent without a health report", () => {
    expect(buildMethodFitWarnings("SELECT AVG(customer_id) FROM t", null)).toEqual([]);
  });
});
