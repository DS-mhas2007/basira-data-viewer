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

import { reportChartNote } from "@/lib/report-derive";

describe("reportChartNote", () => {
  it("returns null when nothing to flag", () => {
    expect(reportChartNote(10, 10, 0)).toBeNull();
  });
  it("flags truncation and missing values", () => {
    const n = reportChartNote(40, 24, 3)!;
    expect(n).toContain("أول 24 من 40");
    expect(n).toContain("3 قيمة فارغة");
  });
});
