import { Switch } from "@/components/ui/switch";

/** مفتاح «لا تحفظ محادثتي»: عند تفعيله لا تُخزَّن رسائل هذه المحادثة في حسابك. */
export function PrivateChatToggle({
  saving,
  onChange,
}: {
  saving: boolean;
  onChange: (saving: boolean) => void;
}) {
  return (
    <div className="mz-glass-inset rounded-xl border border-border/60 px-3 py-2.5 text-[11px] text-muted-foreground">
      <label className="flex cursor-pointer items-center justify-between gap-3">
        <span className="min-w-0 leading-relaxed">
          <span className="block text-xs font-semibold text-foreground">لا تحفظ محادثتي</span>
          <span className="block" role="status">
            {saving
              ? "المحادثة تُحفظ في حسابك."
              : "لن تُحفظ هذه المحادثة وستختفي عند إعادة التحميل."}
          </span>
        </span>
        <Switch
          checked={!saving}
          onCheckedChange={(v) => onChange(!v)}
          aria-label="لا تحفظ محادثتي"
          className="shrink-0"
        />
      </label>
    </div>
  );
}
