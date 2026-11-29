import type { Row } from "./parse-file";

/**
 * أعمدة مختلطة النوع (أرقام ونصوص معاً) تُسقط read_json_auto داخل DuckDB-WASM
 * بخطأ «function signature mismatch». نحوّلها إلى نصوص قبل التسجيل، وهو نفس
 * ما كان يحدث لاحقاً (JSON → VARCHAR) لكن بدون المرور بالمسار المنهار.
 * لا يتغير شيء في الأعمدة المتجانسة، وتبقى القيم الفارغة null.
 */
export function stringifyMixedColumns(columns: string[], rows: Row[]): Row[] {
  const mixed = new Set<string>();
  for (const col of columns) {
    let seen: string | null = null;
    for (const row of rows) {
      const v = row[col];
      if (v === null || v === undefined) continue;
      const t = typeof v;
      if (seen === null) seen = t;
      else if (seen !== t) {
        mixed.add(col);
        break;
      }
    }
  }
  if (mixed.size === 0) return rows;
  return rows.map((row) => {
    const next: Row = { ...row };
    for (const col of mixed) {
      const v = row[col];
      if (v !== null && v !== undefined) next[col] = typeof v === "string" ? v : String(v);
    }
    return next;
  });
}
