import { describe, expect, it } from "vitest";
import { assessResultCompleteness } from "@/lib/sql-validator";

describe("assessResultCompleteness", () => {
  it("flags a result that hit its LIMIT", () => {
    const r = assessResultCompleteness("SELECT * FROM t\nLIMIT 1000", 1000);
    expect(r).toEqual({ possiblyTruncated: true, limit: 1000, hasOffset: false });
  });
  it("is complete when rows < limit", () => {
    expect(assessResultCompleteness("SELECT * FROM t LIMIT 1000", 37).possiblyTruncated).toBe(false);
  });
  it("detects OFFSET", () => {
    expect(assessResultCompleteness("SELECT * FROM t LIMIT 10 OFFSET 20", 5).hasOffset).toBe(true);
  });
  it("ignores LIMIT inside comments/strings and no-limit queries", () => {
    expect(assessResultCompleteness("SELECT 'limit 5' AS x FROM t", 5).limit).toBeNull();
  });
});
