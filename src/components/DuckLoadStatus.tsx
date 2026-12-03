import { useEffect, useState } from "react";
import {
  describeDuckProgress,
  subscribeDuckProgress,
  type DuckLoadProgress,
} from "@/lib/duckdb-progress";

/** يشرح للمستخدم سبب الانتظار الطويل (تنزيل المحرك) مع شريط تقدّم. */
export function DuckLoadStatus() {
  const [p, setP] = useState<DuckLoadProgress | null>(null);
  useEffect(() => subscribeDuckProgress(setP), []);
  const text = describeDuckProgress(p);
  if (!p || !text || (p.phase === "start" && p.loaded >= p.total && p.total === 1)) return null;
  const pct = p.total > 0 ? Math.min(100, Math.round((p.loaded / p.total) * 100)) : 0;
  return (
    <div
      role="status"
      aria-live="polite"
      className="rounded-xl border border-white/10 px-4 py-3 text-xs"
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <span>{text}</span>
        <span dir="ltr" className="tabular-nums text-muted-foreground">
          {pct}%
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
