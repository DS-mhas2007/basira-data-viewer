import { useSyncExternalStore, type ReactNode } from "react";
import { ShieldCheck, ShieldAlert } from "@/components/icons";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { formatBytes } from "@/lib/parse-file";
import {
  observedBodiesBelowFileSize,
  getLedgerEntries,
  getLedgerFileBytes,
  getLedgerVersion,
  subscribeLedger,
  summarize,
  type LedgerCategory,
} from "@/lib/network-ledger";

const CATEGORY_LABEL: Record<LedgerCategory, string> = {
  engine: "ملفات التطبيق (تنزيل)",
  account: "الحساب والمشاريع",
  server: "الخادم والذكاء الاصطناعي",
  other: "وجهات أخرى",
};

/** مؤشر مساعد لحركة الشبكة المرصودة فقط، وليس إثباتاً شاملاً لعدم رفع الملف. */
export function PrivacyLedger({ children }: { children: ReactNode }) {
  useSyncExternalStore(subscribeLedger, getLedgerVersion, getLedgerVersion);
  const entries = getLedgerEntries();
  const fileBytes = getLedgerFileBytes();
  const summary = summarize(entries);
  const belowObserved = observedBodiesBelowFileSize(summary, fileBytes);
  const recent = [...entries].reverse().slice(0, 12);

  return (
    <Dialog>
      <DialogTrigger asChild>{children}</DialogTrigger>
      <DialogContent dir="rtl" className="mz-glass-card mz-glass-card--dual max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {belowObserved ? (
              <ShieldCheck className="size-5 text-accent" />
            ) : (
              <ShieldAlert className="size-5 text-muted-foreground" />
            )}
            سجل حركة الشبكة المرصودة
          </DialogTitle>
          <DialogDescription>
            يرصد هذا السجل طلبات fetch وXMLHttpRequest وsendBeacon التي تمر عبر الصفحة. يعرض الوجهات
            وأحجام الأجسام فقط، ولا يسجّل محتوى الطلبات. لا يشمل كل قنوات الشبكة التي يديرها المتصفح،
            ولا الاتصالات من الخادم إلى مزوّد النموذج؛ لذا فهو ليس تدقيقاً شاملاً لرفع الملف.
          </DialogDescription>
        </DialogHeader>

        <div
          className={`mz-glass-inset rounded-xl px-4 py-3 text-sm ${belowObserved ? "border-[rgba(96,245,210,0.3)] text-primary" : "text-muted-foreground"}`}
        >
          {fileBytes <= 0 ? (
            "ارفع ملفاً لمقارنة حجمه بمجموع أجسام الطلبات المرصودة."
          ) : belowObserved ? (
            <>
              مجموع أجسام الطلبات المرصودة أقل بوضوح من حجم الملف ({formatBytes(fileBytes)}).{" "}
              {summary.maxBytes > 0
                ? `المجموع المرصود ${formatBytes(summary.totalBytes)}، وأكبر جسم ${formatBytes(summary.maxBytes)}. هذا مؤشر محدود للقنوات التي يرصدها المتصفح فقط، ولا يثبت أن الملف لم يُرفع عبر قناة أخرى.`
                : "لم يُرصد جسم طلب في القنوات التي يتابعها السجل؛ هذا لا يثبت غياب الإرسال عبر قنوات أخرى."}
            </>
          ) : (
            <>
              لا يمكن الاستنتاج من السجل وحده: {" "}
              {summary.unknownSize > 0
                ? "هناك طلب واحد أو أكثر بحجم غير معروف."
                : "مجموع أجسام الطلبات المرصودة قريب من حجم الملف أو أكبر."}
            </>
          )}
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          <Stat label="طلبات صادرة" value={summary.requests.toLocaleString("en-US")} />
          <Stat label="طلبات تحمل بيانات" value={summary.withBody.toLocaleString("en-US")} />
          <Stat label="أكبر طلب" value={summary.maxBytes > 0 ? formatBytes(summary.maxBytes) : "—"} />
        </div>

        <div className="mz-glass-inset max-h-52 overflow-auto rounded-xl">
          {recent.length === 0 ? (
            <p className="p-3 text-xs text-muted-foreground">لا طلبات بعد.</p>
          ) : (
            <table className="w-full text-[11px]" dir="ltr">
              <tbody>
                {recent.map((entry) => (
                  <tr key={entry.id} className="border-b border-foreground/[0.08] last:border-0">
                    <td className="px-2 py-1.5 font-mono text-muted-foreground">{entry.method}</td>
                    <td className="max-w-[16rem] truncate px-2 py-1.5 font-mono">
                      {entry.host}{entry.path}
                    </td>
                    <td className="px-2 py-1.5 text-right font-mono" dir="rtl">
                      {entry.bytes > 0 ? formatBytes(entry.bytes) : entry.bytes < 0 ? "؟" : "بلا جسم"}
                    </td>
                    <td className="px-2 py-1.5 text-right text-muted-foreground" dir="rtl">
                      {CATEGORY_LABEL[entry.category]}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        <p className="text-xs leading-relaxed text-muted-foreground">
          قد ترسل ميزات الذكاء الاصطناعي السؤال وأسماء الأعمدة وعينة محدودة من القيم أو نتائج الاستعلام إلى الخادم ومزوّد النموذج. لا يستخدم هذا السجل لفحص محتوى الطلبات؛ راجع سياسة الخصوصية قبل إرسال بيانات حساسة.
        </p>
      </DialogContent>
    </Dialog>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="mz-glass-inset rounded-xl px-2 py-2">
      <p className="font-mono text-base font-semibold">{value}</p>
      <p className="text-[11px] text-muted-foreground">{label}</p>
    </div>
  );
}
