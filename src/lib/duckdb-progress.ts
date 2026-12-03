/** تقدّم تحميل محرك DuckDB (وحدة صغيرة بلا اعتماديات كي لا تسحب المحرك إلى الحزمة الرئيسية). */
export interface DuckLoadProgress {
  loaded: number;
  total: number;
  phase: "download" | "verify" | "start";
}
type Listener = (p: DuckLoadProgress) => void;
const listeners = new Set<Listener>();
let last: DuckLoadProgress | null = null;

export function subscribeDuckProgress(fn: Listener): () => void {
  listeners.add(fn);
  if (last) fn(last);
  return () => {
    listeners.delete(fn);
  };
}
export function emitDuckProgress(p: DuckLoadProgress) {
  last = p;
  for (const fn of listeners) fn(p);
}
/** يُستدعى عند اكتمال التهيئة كي لا يظهر شريط قديم. */
export function clearDuckProgress() {
  last = null;
  for (const fn of listeners) fn({ loaded: 1, total: 1, phase: "start" });
}

export function describeDuckProgress(p: DuckLoadProgress | null): string | null {
  if (!p) return null;
  const mb = (n: number) => (n / 1048576).toFixed(1);
  if (p.phase === "download")
    return `جارٍ تنزيل محرك التحليل (أول زيارة فقط): ${mb(p.loaded)} / ${mb(p.total)} ميغابايت`;
  if (p.phase === "verify") return "جارٍ التحقق من المحرك…";
  return "جارٍ تشغيل المحرك…";
}
