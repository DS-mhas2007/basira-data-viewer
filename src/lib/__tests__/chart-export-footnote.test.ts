import { describe, expect, it } from "vitest";
import { appendSvgFootnote } from "@/lib/chart-export";

const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="960" height="540" viewBox="0 0 960 540"><g/></svg>';

describe("appendSvgFootnote", () => {
  it("grows height and adds escaped text", () => {
    const out = appendSvgFootnote(svg, ["متوسط <السعر> & ...", "تحذير"], { background: "#010A19" });
    expect(out).toContain('height="594"');
    expect(out).toContain('viewBox="0 0 960 594"');
    expect(out).toContain("&lt;السعر&gt; &amp;");
    expect(out.match(/<text/g)).toHaveLength(2);
    expect(out.endsWith("</svg>")).toBe(true);
  });
  it("is a no-op without lines or for non-svg", () => {
    expect(appendSvgFootnote(svg, [])).toBe(svg);
    expect(appendSvgFootnote("hello", ["x"])).toBe("hello");
  });
});
