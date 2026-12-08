import { describe, expect, it } from "vitest";
import { nestedTreemapData, buildEChartsOption } from "@/lib/echarts-adapter";
import { resolveChartFit, type ChartConfig, type ChartPoint } from "@/lib/chart-studio";

const pts: ChartPoint[] = [
  { label: "North", series: "A", value: 10 },
  { label: "North", series: "B", value: 5 },
  { label: "South", series: "A", value: 7 },
];
const colors = ["#1", "#2"];

describe("nested treemap", () => {
  it("groups series under their category with one color per parent", () => {
    const nodes = nestedTreemapData(pts, colors);
    expect(nodes.map((n) => n.name)).toEqual(["North", "South"]);
    expect(nodes[0]!.children!.map((c) => c.name)).toEqual(["A", "B"]);
    expect(nodes[0]!.children!.every((c) => c.itemStyle.color === "#1")).toBe(true);
    expect(nodes[1]!.itemStyle.color).toBe("#2");
  });
  it("omits non-finite cells instead of drawing zeros", () => {
    const nodes = nestedTreemapData([...pts, { label: "East", series: "A", value: NaN }], colors);
    expect(nodes.map((n) => n.name)).toEqual(["North", "South"]);
  });
  it("builds a hierarchical ECharts series", () => {
    const cfg = { kind: "treemap", x: "r", y: "v", agg: "SUM", series: "s", radius: 8 } as unknown as ChartConfig;
    const option = buildEChartsOption(cfg, pts) as unknown as { series: { data: { children?: unknown[] }[] }[] };
    expect(option.series[0]!.data[0]!.children).toHaveLength(2);
  });
  it("falls back safely when values are negative", () => {
    const fit = resolveChartFit("treemap", [{ label: "N", series: "A", value: -3 }, ...pts]);
    expect(fit.kind).toBe("bar");
    expect(fit.notice).toContain("سالبة");
  });
});
