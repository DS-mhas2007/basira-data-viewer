import { describe, it, expect, vi } from "vitest";

// test-setup.ts يستبدل xlsx بـ mock عام؛ هنا نحتاج المكتبة الحقيقية لقراءة ملف فعلي
vi.unmock("xlsx");
import * as XLSX from "xlsx";
import { parseNumericValue } from "../value-normalize";
import { parseFile, decodeBuffer } from "../parse-file";

const num = (v: string) => parseNumericValue(v)?.value;

describe("parseNumericValue keeps identifiers as text", () => {
  it("leading zeros", () => {
    expect(parseNumericValue("007")).toBeNull();
    expect(parseNumericValue("0501234567")).toBeNull();
  });
  it("international phone numbers", () => expect(parseNumericValue("+966501234567")).toBeNull());
  it("ids beyond 15 digits", () => expect(parseNumericValue("12345678901234567890")).toBeNull());
  it("decimal comma is not silently turned into thousands", () => expect(parseNumericValue("3,5")).toBeNull());
});

describe("parseNumericValue still parses real numbers", () => {
  it("plain / decimals", () => {
    expect(num("42")).toBe(42);
    expect(num("0.5")).toBe(0.5);
    expect(num(".5")).toBe(0.5);
    expect(num("-12.75")).toBe(-12.75);
  });
  it("thousands separators", () => {
    expect(num("1,234")).toBe(1234);
    expect(num("1,234,567.89")).toBe(1234567.89);
  });
  it("arabic digits", () => expect(num("١٢٣٤")).toBe(1234));
  it("percent, currency, parentheses", () => {
    expect(parseNumericValue("15%")).toMatchObject({ value: 15, isPercent: true });
    expect(parseNumericValue("$1,200")).toMatchObject({ value: 1200, unit: "$" });
    expect(num("(500)")).toBe(-500);
  });
  it("rejects text", () => {
    expect(parseNumericValue("abc")).toBeNull();
    expect(parseNumericValue("")).toBeNull();
    expect(parseNumericValue("1,23,4")).toBeNull();
  });
});

function csvFile(text: string, name = "t.csv") {
  const f = new File([text], name);
  if (!f.arrayBuffer) (f as any).arrayBuffer = async () => new TextEncoder().encode(text).buffer;
  return f;
}

describe("parseFile csv", () => {
  it("preserves leading zeros in a column", async () => {
    const r = await parseFile(csvFile("id,phone\n1,0501234567\n2,0509999999"));
    expect(r.sheets["البيانات"]!.rows[0]!["phone"]).toBe("0501234567");
    expect(r.contentFingerprints?.["البيانات"]).toMatch(/^content-v1:sha256:[0-9a-f]{64}$/);
  });
  it("rejects an unclosed quote instead of swallowing the file", async () => {
    await expect(parseFile(csvFile('a,b\n1,"unclosed\n4,5\n6,7'))).rejects.toThrow(/اقتباس/);
  });

  it("rejects extra CSV fields rather than silently discarding their values", async () => {
    await expect(parseFile(csvFile("name,amount\nitem,10,unexpected"))).rejects.toThrow(
      /حقولاً زائدة.*لتجنب فقدان البيانات/,
    );
  });

  it("normalizes a consistently inferred US date column to ISO dates", async () => {
    const parsed = await parseFile(csvFile(
      "OrderDate,amount\n1/1/2013,10\n2/15/2013,20\n12/31/2013,30",
    ));
    const rows = parsed.sheets["البيانات"]!.rows;
    expect(rows.map((row) => row["OrderDate"])).toEqual([
      "2013-01-01",
      "2013-02-15",
      "2013-12-31",
    ]);
    expect(parsed.sheets["البيانات"]!.columnMeta?.["OrderDate"]?.ambiguousDate).not.toBe(true);
  });

  it("does not guess an ambiguous slash-date convention", async () => {
    const parsed = await parseFile(csvFile(
      "OrderDate,amount\n1/2/2013,10\n2/3/2013,20\n3/4/2013,30",
    ));
    const sheet = parsed.sheets["البيانات"]!;
    expect(sheet.rows[0]!["OrderDate"]).toBe("1/2/2013");
    expect(sheet.columnMeta?.["OrderDate"]?.ambiguousDate).toBe(true);
  });
});

describe("parseFile xlsx", () => {
  it("converts date cells to ISO text, not serial numbers", async () => {
    // أرقام تسلسلية Excel دقيقة (45306 = 2024-01-15) مع تنسيق تاريخ، كما في ملف حقيقي
    const ws = XLSX.utils.aoa_to_sheet([["name", "joined", "amount"], ["a", 45306, 10.5], ["b", 45325, 20]]);
    for (const addr of ["B2", "B3"]) ws[addr]!.z = "yyyy-mm-dd";
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "S");
    const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const f = new File([buf], "t.xlsx");
    if (!f.arrayBuffer) (f as any).arrayBuffer = async () => buf;
    const r = await parseFile(f);
    const rows = r.sheets["S"]!.rows;
    expect(rows[0]!["joined"]).toBe("2024-01-15");
    expect(rows[1]!["joined"]).toBe("2024-02-03");
    expect(rows[0]!["amount"]).toBe(10.5);
  });
});

describe("decodeBuffer (Arabic encodings)", () => {
  // بايتات Windows-1256: ا=C7 س=D3 م=E3 ع=DA ر=D1 ح=CD د=CF
  const cp1256 = (header: number[], name: number[], padRows: number) => {
    const bytes: number[] = [...header, 0x2c, ...[0x61, 0x67, 0x65], 0x0a];
    for (let i = 0; i < padRows; i++) bytes.push(...Array.from(`x${i},${i % 90}\n`).map((c) => c.charCodeAt(0)));
    bytes.push(...name, 0x2c, 0x33, 0x30, 0x0a);
    return new Uint8Array(bytes).buffer;
  };

  it("detects windows-1256 even when the file is mostly ASCII and large", () => {
    const buf = cp1256([0xc7, 0xd3, 0xe3], [0xe3, 0xcd, 0xe3, 0xcf], 6000);
    const r = decodeBuffer(buf);
    expect(r.encoding).toBe("Windows-1256");
    expect(r.text.startsWith("اسم,age")).toBe(true);
    expect(r.text).toContain("محمد");
  });

  it("keeps valid UTF-8 as UTF-8", () => {
    const buf = new TextEncoder().encode("اسم,عمر\nمحمد,30").buffer as ArrayBuffer;
    expect(decodeBuffer(buf).encoding).toBe("UTF-8");
  });

  it("keeps mostly-valid UTF-8 with a stray bad byte as UTF-8", () => {
    const good = new TextEncoder().encode("اسم,عمر\n" + "محمد,30\n".repeat(200));
    const bytes = new Uint8Array([...good, 0xff]);
    expect(decodeBuffer(bytes.buffer).encoding).toBe("UTF-8");
  });

  it("honours a forced encoding", () => {
    const buf = cp1256([0xc7, 0xd3, 0xe3], [0xe3, 0xcd, 0xe3, 0xcf], 3);
    expect(decodeBuffer(buf, "windows-1256").text).toContain("محمد");
    expect(decodeBuffer(buf, "utf-8").text).toContain("�");
  });
});
