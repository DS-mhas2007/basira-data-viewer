import { describe, expect, it } from "vitest";
import { pptxChartNote } from "@/lib/pptx-report";

describe("pptxChartNote", () => {
  it("flags truncation", () => {
    expect(pptxChartNote("Sales", 40, 12)).toContain("أول 12 من 40");
  });
  it("states full count otherwise", () => {
    expect(pptxChartNote("Sales", 8, 8)).toContain("8 نقطة");
    expect(pptxChartNote("Sales", 8, 8)).not.toContain("أول");
  });
});
