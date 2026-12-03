import { describe, expect, it } from "vitest";
import { AddChartInput } from "@/lib/agent-chat";

const base = { title: "t", x: "Age", y: "Fare", agg: "AVG" as const };

describe("AddChartInput kinds", () => {
  it("accepts scatter and the new kinds", () => {
    for (const kind of ["scatter", "histogram", "boxplot", "horizontalBar", "heatmap", "combo"]) {
      expect(AddChartInput.safeParse({ ...base, kind }).success).toBe(true);
    }
  });
  it("accepts series and y2", () => {
    expect(AddChartInput.safeParse({ ...base, kind: "stacked", series: "Sex", y2: "Age" }).success).toBe(true);
  });
  it("rejects unknown kinds", () => {
    expect(AddChartInput.safeParse({ ...base, kind: "sunburst" }).success).toBe(false);
  });
});
