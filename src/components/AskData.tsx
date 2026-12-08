import { useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import {
  AlertCircle,
  ChevronDown,
  HelpCircle,
  Lightbulb,
  Loader2,
  Pin,
  RotateCcw,
  Send,
  Sparkles,
  Trash2,
  User,
  X,
} from "@/components/icons";

import { Button } from "@/components/ui/button";
import { CloudAiConsentControl, useCloudAiConsent } from "@/lib/cloud-ai-consent.tsx";
import { EChartsView } from "@/components/EChartsView";
import type { EChartsOption } from "echarts";
import { resolveAskChart, toNumber } from "@/lib/ask-chart";
import { planAiQuery, type AiPlan } from "@/lib/ai-query.functions";
import { metered } from "@/lib/ai-action";
import { QuotaMeter } from "@/components/QuotaMeter";
import { duckdb, type TableInfo } from "@/lib/duckdb-service";
import { claimLevel, describeClaim } from "@/lib/evidence-claims";
import {
  assessResultCompleteness,
  runValidatedQuery,
  schemaFromTableInfo,
} from "@/lib/sql-validator";
import type { Row } from "@/lib/parse-file";
import type { HealthReport } from "@/lib/data-health";
import { EvidenceCard, type EvidenceData } from "@/components/EvidenceCard";
import {
  addDateCastQuality,
  buildWarnings,
  countBaseRows,
  extractFilters,
  getSourceColumnQuality,
  pickHighlights,
} from "@/lib/evidence";
import type { PinnedInsight } from "@/lib/report";
import { buildSuggestionGroups } from "@/lib/question-suggestions";
import { friendlyError } from "@/lib/friendly-error";
import { getActiveCleanSteps } from "@/lib/cleaning";
import { buildMetricLineage } from "@/lib/metric-lineage";
import { summarizeDuckDbExplain } from "@/lib/duckdb-plan";
import { buildLocalAskPlan } from "@/lib/local-ask-plan";

const CHART_COLORS = ["#287F74", "#735C9A", "#7A9DBB", "#B78642"];

interface Props {
  tableInfo: TableInfo;
  sample: Row[];
  health?: HealthReport | null;
  pinned: PinnedInsight[];
  onPinnedChange: (next: PinnedInsight[]) => void;
  /** داخل اللوحة الجانبية: بدون إطار بطاقة ولا عنوان مكرر. */
  bare?: boolean;
  /** سؤال يُنفَّذ تلقائياً عند فتح اللوحة (قادم من مُلحِّن "اسأل MIZYAi"). */
  initialQuestion?: string | undefined;
}

interface Turn {
  id: string;
  question: string;
  plan: AiPlan;
  rows: Row[];
  evidence: EvidenceData;
  autoFixed: boolean;
  /** الاستعلام الذي نُفّذ فعلياً (بعد فرض LIMIT)، لتقييم اكتمال النتيجة. */
  executedSql: string;
}

export function AskData({
  tableInfo,
  sample,
  health = null,
  pinned,
  onPinnedChange,
  bare = false,
  initialQuestion,
}: Props) {
  const askAi = useServerFn(planAiQuery);
  const { cloudAiConsent, cloudAiConsentReady, setCloudAiConsent } = useCloudAiConsent();
  const [question, setQuestion] = useState("");
  const [typing, setTyping] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [clarify, setClarify] = useState<string | null>(null);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [retrying, setRetrying] = useState(false);
  const pinnedList = pinned;
  const groups = useMemo(() => buildSuggestionGroups(tableInfo), [tableInfo]);
  const [activeGroup, setActiveGroup] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const current = groups[activeGroup] ?? groups[0];
  const visible = current ? (showAll ? current.questions : current.questions.slice(0, 6)) : [];

  const reset = () => {
    setError(null);
    setClarify(null);
    setRetrying(false);
  };

  async function runQuestion(raw: string) {
    const q = raw.trim();
    if (!q || loading) return;
    setQuestion(q);
    reset();
    setLoading(true);
    const registry = schemaFromTableInfo(tableInfo);
    const localPlan = cloudAiConsent ? null : buildLocalAskPlan(q, tableInfo);
    if (!cloudAiConsent && !localPlan) {
      setError(
        "هذا السؤال يحتاج تخطيطاً بالذكاء الاصطناعي السحابي. فعّل الموافقة لإرساله، أو استخدم سؤالاً قياسياً مثل الإجمالي أو المتوسط أو العدد أو الترتيب حسب فئة.",
      );
      setLoading(false);
      return;
    }
    // السؤال وإعادة المحاولة التلقائية = عملية AI واحدة محسوبة
    const ask = metered(askAi);
    let retry: { sql: string; error: string } | null = null;
    let lastError = "تعذّر تنفيذ الاستعلام.";
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt > 0) setRetrying(true);
        const res: Awaited<ReturnType<typeof ask>> = localPlan
          ? { ok: true as const, plan: localPlan }
          : await ask({
              data: {
                cloudAiConsent,
                question: q,
                table: tableInfo.table,
                rowCount: tableInfo.rowCount,
                schema: tableInfo.schema.map((c) => ({ name: c.name, type: c.type })),
                sample: sample.slice(0, 8),
                retry,
              },
            });

        if (!res.ok) {
          setError(res.error);
          return;
        }

        const p: AiPlan = res.plan;
        if (p.needs_clarification) {
          setClarify(p.clarification_question ?? "هل يمكنك توضيح سؤالك أكثر؟");
          return;
        }

        let data: Row[] | undefined;
        let reason: string | undefined;
        let executedSql = p.sql;
        try {
          const out = await runValidatedQuery(p.sql, registry);
          data = out.rows;
          reason = out.result.rejectionReason;
          executedSql = out.result.sanitizedQuery ?? p.sql;
          if (!out.result.isValid) data = undefined;
        } catch (e) {
          reason = e instanceof Error ? e.message : "فشل تنفيذ الاستعلام في المحرك.";
        }

        if (!data) {
          lastError = reason ?? lastError;
          retry = { sql: p.sql.slice(0, 4000), error: lastError.slice(0, 600) };
          continue;
        }

        const baseRowCount = await countBaseRows(executedSql, registry);
        const sourceColumns = await addDateCastQuality(
          executedSql,
          getSourceColumnQuality(executedSql, health),
          registry,
        );
        let executionPlan = null;
        try {
          executionPlan = summarizeDuckDbExplain(await duckdb.explainSelect(executedSql));
        } catch {
          // Physical-plan evidence is optional and must not fail a successful analysis.
        }
        const turn: Turn = {
          id: `${Date.now()}`,
          question: q,
          plan: p,
          rows: data,
          autoFixed: attempt > 0,
          executedSql,
          evidence: {
            id: `${Date.now()}`,
            title: p.title_ar,
            sql: executedSql,
            filters: extractFilters(executedSql),
            baseRowCount,
            resultRowCount: data.length,
            highlights: pickHighlights(p, data),
            sourceColumns,
            warnings: buildWarnings(p, health, [
              ...(data[0] ? Object.keys(data[0]) : []),
              ...sourceColumns.map((col) => col.name),
            ], { rows: data, baseRowCount, sql: executedSql }),
            lineage: buildMetricLineage(
              executedSql,
              {
                table: tableInfo.table,
                columns: tableInfo.schema,
              },
              getActiveCleanSteps(),
              executionPlan ?? undefined,
            ),
          },
        };
        setTurns((prev) => [...prev, turn]);
        setQuestion("");
        return;
      }
      setError(
        `تعذّر تنفيذ هذا السؤال بأمان حتى بعد محاولة تصحيح تلقائية. (${friendlyError(lastError)}) جرّب صياغة أوضح.`,
      );
    } catch {
      setError("حدث خطأ غير متوقع أثناء تحليل سؤالك. حاول مرة أخرى.");
    } finally {
      setLoading(false);
      setRetrying(false);
    }
  }

  // سؤال قادم من مُلحِّن "اسأل MIZYAi" في الصفحة الرئيسية: نفّذه مرة واحدة.
  const firedRef = useRef<string | null>(null);
  useEffect(() => {
    const q = initialQuestion?.trim();
    if (!q || !cloudAiConsentReady || firedRef.current === q) return;
    firedRef.current = q;
    void runQuestion(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialQuestion, cloudAiConsentReady]);

  /** اقتراحات فورية مطابقة لما يكتبه المستخدم. */
  const query = question.trim();
  const matches =
    query.length === 0
      ? []
      : groups
          .flatMap((g) => g.questions)
          .filter((q) => q.includes(query) || q.replace(/[أإآ]/g, "ا").includes(query))
          .slice(0, 6);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    void runQuestion(question);
  }

  return (
    <section
      className={
        bare
          ? "space-y-5"
          : "mz-glass-card mz-glass-card--dual space-y-5 rounded-2xl border border-primary/15 px-5 py-5"
      }
    >
      {!bare && (
        <div className="flex items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-xl bg-accent/15 text-accent">
            <Sparkles className="size-4" strokeWidth={2} />
          </span>
          <h2 className="font-display text-lg font-bold">اسأل بياناتك أي شيء</h2>
        </div>
      )}

      <form
        onSubmit={handleSubmit}
        className={bare ? "flex flex-col gap-3" : "flex flex-col gap-3 sm:flex-row"}
      >
        <div className="relative flex-1">
          <input
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value);
              setTyping(true);
            }}
            onFocus={() => setTyping(true)}
            onBlur={() => setTimeout(() => setTyping(false), 120)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setTyping(false);
            }}
            placeholder="جرّب: أي خمس مدن تقود المبيعات؟"
            maxLength={500}
            autoComplete="off"
            className="mz-glass-inset h-11 w-full rounded-xl border border-border/70 bg-background/60 px-4 text-sm outline-none transition focus:border-primary/60 focus:ring-2 focus:ring-primary/25"
          />
          {/* اقتراحات فورية أثناء الكتابة */}
          {typing && matches.length > 0 && (
            <ul className="glass absolute inset-x-0 top-[calc(100%+6px)] z-30 max-h-64 overflow-auto rounded-xl p-1.5 shadow-xl">
              {matches.map((q) => (
                <li key={q}>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setTyping(false);
                      setQuestion(q);
                      void runQuestion(q);
                    }}
                    className="flex w-full items-start gap-2 rounded-lg px-3 py-2 text-start text-xs leading-relaxed transition hover:bg-primary/10 hover:text-primary"
                  >
                    <Lightbulb className="mt-0.5 size-3.5 shrink-0 text-accent" strokeWidth={2} />
                    <span>{q}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <Button type="submit" disabled={loading || !question.trim()} className="h-11 gap-2 px-5">
          {loading ? (
            <Loader2 className="size-4 animate-spin" strokeWidth={2} />
          ) : (
            <Send className="size-4" strokeWidth={2} />
          )}
          إرسال
        </Button>
      </form>
      <CloudAiConsentControl checked={cloudAiConsent} onChange={setCloudAiConsent} />
      <QuotaMeter />

      {current && (
        <div className="mz-glass-inset space-y-3 rounded-xl border border-border/60 bg-background/35 px-4 py-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-muted-foreground">
            <Lightbulb className="size-4 text-accent" strokeWidth={2} />
            أسئلة مقترحة حسب بياناتك
          </div>
          <div className="flex flex-wrap gap-1.5">
            {groups.map((g, i) => (
              <button
                key={g.key}
                type="button"
                onClick={() => {
                  setActiveGroup(i);
                  setShowAll(false);
                }}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-medium transition ${
                  i === activeGroup
                    ? "bg-primary/20 text-primary"
                    : "text-muted-foreground hover:bg-muted/40"
                }`}
              >
                {g.label}
                <span className="ms-1 font-mono opacity-60">{g.questions.length}</span>
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            {visible.map((q) => (
              <button
                key={q}
                type="button"
                disabled={loading}
                onClick={() => void runQuestion(q)}
                className="mz-glass-inset rounded-xl border border-primary/15 bg-surface-1/70 px-3 py-1.5 text-start text-xs leading-relaxed text-foreground/90 transition hover:border-primary/50 hover:text-primary disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>
          {current.questions.length > 6 && (
            <button
              type="button"
              onClick={() => setShowAll((v) => !v)}
              className="flex items-center gap-1 text-[11px] font-medium text-accent transition hover:opacity-80"
            >
              <ChevronDown
                className={`size-3.5 transition-transform ${showAll ? "rotate-180" : ""}`}
                strokeWidth={2}
              />
              {showAll ? "عرض أقل" : `عرض كل الأسئلة (${current.questions.length})`}
            </button>
          )}
        </div>
      )}

      {loading && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" strokeWidth={2} />
          {retrying ? "الاستعلام الأول لم ينجح — جاري تصحيحه تلقائياً..." : "جاري تحليل سؤالك..."}
        </p>
      )}

      {error && !loading && (
        <div className="flex items-start gap-2 rounded-xl border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
          <span>{error}</span>
        </div>
      )}

      {clarify && !loading && (
        <div className="space-y-2 rounded-xl border border-accent/40 bg-accent/10 px-4 py-3 text-sm">
          <p className="flex items-start gap-2 text-accent">
            <HelpCircle className="mt-0.5 size-4 shrink-0" strokeWidth={2} />
            <span>{clarify}</span>
          </p>
          <p className="text-xs text-muted-foreground">
            أعد صياغة سؤالك بتفاصيل أوضح ثم أرسله مجدداً.
          </p>
        </div>
      )}

      {turns.length > 0 && (
        <div className="space-y-4 border-t border-border/60 pt-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground">
              سجل المحادثة ({turns.length})
            </span>
            <button
              type="button"
              onClick={() => setTurns([])}
              className="flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="size-3.5" strokeWidth={2} />
              مسح المحادثة
            </button>
          </div>

          {turns.map((t) => (
            <div key={t.id} className="space-y-3">
              <div className="flex items-start gap-2">
                <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
                  <User className="size-3.5" strokeWidth={2} />
                </span>
                <p className="text-sm font-semibold leading-relaxed text-foreground/90">
                  {t.question}
                </p>
              </div>

              {t.autoFixed && (
                <p className="flex items-center gap-1.5 text-[11px] text-accent">
                  <RotateCcw className="size-3.5" strokeWidth={2} />
                  تم تصحيح الاستعلام تلقائياً بعد محاولة فاشلة.
                </p>
              )}

              {(() => {
                const c = assessResultCompleteness(t.executedSql, t.rows.length);
                return c.possiblyTruncated || c.hasOffset ? (
                  <p className="text-[11px] text-warning" role="note">
                    {c.possiblyTruncated
                      ? `النتيجة بلغت حد ${c.limit} صف وقد توجد صفوف أخرى لم تُعرض؛ الأرقام هنا لا تمثل كل البيانات.`
                      : "الاستعلام يتخطى بعض الصفوف (OFFSET)."}
                  </p>
                ) : null;
              })()}

              {t.rows.length > 0 && (
                <p className="text-[11px] text-muted-foreground">
                  {describeClaim(claimLevel({ limitations: t.evidence.warnings.length }))}
                </p>
              )}

              {t.rows.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  لم نجد ما يطابق هذا السؤال. جرّب صياغة أخرى، أو اسأل عن عمود بعينه.
                </p>
              ) : (
                <EvidenceCard
                  tableInfo={tableInfo}
                  evidence={t.evidence}
                  plan={t.plan}
                  rows={t.rows}
                  pinned={pinnedList.some((p) => p.evidence.id === t.evidence.id)}
                  onPin={() =>
                    onPinnedChange([
                      ...pinnedList,
                      { evidence: t.evidence, plan: t.plan, rows: t.rows },
                    ])
                  }
                  onUnpin={() =>
                    onPinnedChange(pinnedList.filter((x) => x.evidence.id !== t.evidence.id))
                  }
                  chart={<ChartView plan={t.plan} rows={t.rows} />}
                />
              )}
            </div>
          ))}
        </div>
      )}

      {pinnedList.length > 0 && (
        <div className="space-y-3 border-t border-border/60 pt-5">
          <h3 className="flex items-center gap-2 font-display text-base font-bold">
            <Pin className="size-4 text-primary" strokeWidth={2} />
            الاستنتاجات المثبتة
          </h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {pinnedList.map(({ evidence: p }) => (
              <div
                key={p.id}
                className="clay clay-lift relative rounded-xl border border-border/70 bg-card/70 px-4 py-3"
              >
                <button
                  type="button"
                  aria-label="إزالة الاستنتاج المثبت"
                  onClick={() => onPinnedChange(pinnedList.filter((x) => x.evidence.id !== p.id))}
                  className="absolute left-3 top-3 rounded-lg p-1 text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive"
                >
                  <X className="size-4" strokeWidth={2} />
                </button>
                <p className="pe-6 ps-6 text-sm font-semibold leading-relaxed">{p.title}</p>
                {p.highlights[0] && (
                  <p className="mt-2 font-mono text-xl font-bold text-primary">
                    {p.highlights[0].value}
                  </p>
                )}
                <p className="mt-1 text-xs text-muted-foreground">
                  الصفوف الداخلة في الحساب:{" "}
                  <span className="font-mono">
                    {p.baseRowCount === null ? "—" : p.baseRowCount.toLocaleString("en-US")}
                  </span>
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export function ChartView({ plan, rows }: { plan: AiPlan; rows: Row[] }) {
  const spec = resolveAskChart(plan, rows);
  if (!spec) return null;
  const { x, metrics } = spec;

  if (spec.type === "kpi") {
    const key = metrics[0]!;
    return (
      <div className="mz-glass-inset rounded-xl border border-border/70 px-6 py-8 text-center">
        <p className="font-mono text-3xl font-bold text-primary">{String(rows[0]?.[key] ?? "—")}</p>
        <p dir="ltr" className="mt-2 font-mono text-xs text-muted-foreground">
          {key}
        </p>
      </div>
    );
  }

  const data = rows.slice(0, 60).map((r) => {
    const o: Record<string, unknown> = { [x]: String(r[x] ?? "") };
    for (const m of metrics) o[m] = toNumber(r[m]);
    return o;
  });

  const option: EChartsOption = {
    color: CHART_COLORS,
    grid: { left: 12, right: 16, top: 16, bottom: 12, containLabel: true },
    tooltip: {
      trigger: "axis",
      backgroundColor: "#FFFFFF",
      borderColor: "#E7E3DA",
      textStyle: { color: "#263344", fontFamily: "IBM Plex Mono, Tajawal, monospace" },
    },
    xAxis: {
      type: "category" as const,
      data: data.map((row) => String(row[x] ?? "")),
      axisLabel: { color: "#78818A", fontSize: 11, hideOverlap: true },
      axisLine: { lineStyle: { color: "#E7E3DA" } },
    },
    yAxis: {
      type: "value" as const,
      axisLabel: { color: "#78818A", fontSize: 11 },
      splitLine: { lineStyle: { color: "#E7E3DA" } },
    },
    series: (spec.type === "line"
      ? metrics.map((metric, index) => ({
          name: metric,
          type: "line" as const,
          data: data.map((row) => Number(row[metric] ?? 0)),
          smooth: true,
          showSymbol: false,
          lineStyle: { width: 2 },
          itemStyle: { color: CHART_COLORS[index % CHART_COLORS.length] || "#287F74" },
        }))
      : spec.type === "scatter"
        ? metrics.map((metric, index) => ({
            name: metric,
            type: "scatter" as const,
            data: data.map((row) => [String(row[x] ?? ""), Number(row[metric] ?? 0)]),
            symbolSize: 8,
            itemStyle: { color: CHART_COLORS[index % CHART_COLORS.length] || "#287F74" },
          }))
        : metrics.map((metric, index) => ({
            name: metric,
            type: "bar" as const,
            data: data.map((row) => Number(row[metric] ?? 0)),
            itemStyle: {
              color: CHART_COLORS[index % CHART_COLORS.length] || "#287F74",
              borderRadius: [6, 6, 0, 0],
            },
          }))) as NonNullable<EChartsOption["series"]>,
  };

  return (
    <div className="mz-glass-inset h-72 rounded-xl border border-border/70 p-3">
      <EChartsView option={option} label={plan.title_ar || "نتيجة تحليل البيانات"} />
    </div>
  );
}
