import { describe, expect, it } from "vitest";
import { compareRestoredFingerprint } from "@/lib/workspace-store";

describe("compareRestoredFingerprint", () => {
  it("matches equal fingerprints", () => {
    expect(compareRestoredFingerprint("output-v1:sha256:a", "output-v1:sha256:a")).toBe("match");
  });
  it("flags different fingerprints", () => {
    expect(compareRestoredFingerprint("output-v1:sha256:a", "output-v1:sha256:b")).toBe("mismatch");
  });
  it("is unknown when either side is missing (old sessions)", () => {
    expect(compareRestoredFingerprint(undefined, "x")).toBe("unknown");
    expect(compareRestoredFingerprint("x", null)).toBe("unknown");
  });
});
