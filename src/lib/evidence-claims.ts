import type { EvidenceStatus } from "./unified-evidence";

/**
 * مستوى الادعاء الذي يجوز للمنصة أن تنسبه إلى نتيجة، من الأضعف إلى الأقوى.
 * validated وcausal لا يُمنحان تلقائياً: يتطلبان اختبار منهج وتصميماً سببياً غير متوفرين هنا.
 */
export type ClaimLevel = "computed" | "verified" | "supported";

export interface ClaimInput {
  /** حالة الدليل الموحّد إن وُجد (لم يُجرَ فحص → undefined). */
  unifiedStatus?: EvidenceStatus;
  /** تحذيرات تقلل الدعم: عينة صغيرة، قيم مفقودة مؤثرة، نتيجة مبتورة. */
  limitations: number;
}

export function claimLevel(input: ClaimInput): ClaimLevel {
  if (input.unifiedStatus !== "aligned") return "computed";
  return input.limitations === 0 ? "supported" : "verified";
}

const LABELS: Record<ClaimLevel, string> = {
  computed: "محسوب: نُفّذ الحساب فقط، دون تحقق من الشروط.",
  verified: "متحقَّق منه: اجتازت الشروط المحددة، لكن توجد تحفظات مذكورة أدناه.",
  supported: "مدعوم: اجتاز التحقق ولا توجد تحفظات معروفة.",
};

export function describeClaim(level: ClaimLevel): string {
  return `${LABELS[level]} لا يثبت سببية ولم يُختبر منهجه إحصائياً.`;
}
