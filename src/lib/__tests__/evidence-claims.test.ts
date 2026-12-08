import { describe, expect, it } from "vitest";
import { claimLevel, describeClaim } from "@/lib/evidence-claims";

describe("claimLevel", () => {
  it("computed without aligned evidence", () => {
    expect(claimLevel({ limitations: 0 })).toBe("computed");
    expect(claimLevel({ unifiedStatus: "mismatch", limitations: 0 })).toBe("computed");
    expect(claimLevel({ unifiedStatus: "insufficient-evidence", limitations: 0 })).toBe("computed");
  });
  it("verified when aligned but limited, supported when clean", () => {
    expect(claimLevel({ unifiedStatus: "aligned", limitations: 2 })).toBe("verified");
    expect(claimLevel({ unifiedStatus: "aligned", limitations: 0 })).toBe("supported");
  });
  it("never claims causality", () => {
    for (const l of ["computed", "verified", "supported"] as const) {
      expect(describeClaim(l)).toContain("لا يثبت سببية");
    }
  });
});
