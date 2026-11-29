import { describe, expect, it } from "vitest";
import { stringifyMixedColumns } from "@/lib/mixed-columns";

describe("stringifyMixedColumns", () => {
  it("stringifies only mixed columns and keeps nulls", () => {
    const rows = [
      { a: 1, b: 1, c: "x" },
      { a: "y", b: 2.5, c: null },
      { a: null, b: 3, c: "z" },
    ];
    const out = stringifyMixedColumns(["a", "b", "c"], rows as never);
    expect(out.map((r) => r["a"])).toEqual(["1", "y", null]);
    expect(out.map((r) => r["b"])).toEqual([1, 2.5, 3]);
    expect(out.map((r) => r["c"])).toEqual(["x", null, "z"]);
  });
  it("returns the same array when nothing is mixed", () => {
    const rows = [{ a: 1 }, { a: 2 }];
    expect(stringifyMixedColumns(["a"], rows as never)).toBe(rows);
  });
  it("treats boolean+number as mixed", () => {
    expect(
      stringifyMixedColumns(["a"], [{ a: true }, { a: 1 }] as never).map((r) => r["a"]),
    ).toEqual(["true", "1"]);
  });
});
