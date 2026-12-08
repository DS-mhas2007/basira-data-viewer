import { describe, expect, it } from "vitest";
import { buildSql, nextDrillColumn, validDrill, type ChartConfig } from "@/lib/chart-studio";

const info = {
  table: "dataset",
  rowCount: 100,
  schema: [
    { name: "region", type: "VARCHAR" },
    { name: "city", type: "VARCHAR" },
    { name: "day", type: "DATE" },
    { name: "sales", type: "DOUBLE" },
  ],
} as never;
const base = { kind: "bar", x: "region", y: "sales", agg: "SUM", sort: "value_desc", limit: 20 } as unknown as ChartConfig;

describe("drill-down", () => {
  it("leaves SQL unchanged without a drill path", () => {
    expect(buildSql(info, base)).not.toContain("__chart_src__");
  });
  it("filters the table with escaped values and keeps the SQL valid-shaped", () => {
    const sql = buildSql(info, { ...base, x: "city", drill: [{ column: "region", value: "O'Brien" }] });
    expect(sql).toContain("FROM (SELECT * FROM \"dataset\" WHERE CAST(\"region\" AS VARCHAR) = 'O''Brien') AS \"__chart_src__\"");
    expect(sql).not.toContain('FROM "__chart_src__"\n');
  });
  it("drops invalid steps (unknown or temporal columns) and caps depth", () => {
    const cfg = { ...base, drill: [{ column: "nope", value: "a" }, { column: "day", value: "x" }, { column: "region", value: "a" }] };
    expect(validDrill(info, cfg)).toEqual([{ column: "region", value: "a" }]);
  });
  it("picks the next categorical column", () => {
    expect(nextDrillColumn(info, base)).toBe("city");
    expect(nextDrillColumn(info, { ...base, x: "city", drill: [{ column: "region", value: "a" }] })).toBeNull();
  });
});
