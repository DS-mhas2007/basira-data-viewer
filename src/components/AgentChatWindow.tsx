import { useEffect, useMemo, useRef, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { useServerFn } from "@tanstack/react-start";
import {
  DefaultChatTransport,
  lastAssistantMessageIsCompleteWithToolCalls,
  type UIMessage,
} from "ai";
import type { HealthReport } from "@/lib/data-health";
import { ChatMarkdown } from "@/components/ChatMarkdown";
import { findUnsupportedNumbers } from "@/lib/answer-numbers-check";
import { formatCell } from "@/lib/format-cell";
import { supabase } from "@/integrations/supabase/client";
import { hasAiSession, metered, notifyQuota } from "@/lib/ai-action";
import { planAiQuery } from "@/lib/ai-query.functions";
import { parseQuotaError } from "@/lib/quota";
import { Button } from "@/components/ui/button";
import { ChatComposer } from "@/components/ChatComposer";
import { PrivateChatToggle } from "@/components/PrivateChatToggle";
import { CloudAiConsentControl, useCloudAiConsent } from "@/lib/cloud-ai-consent.tsx";
import { toast } from "sonner";
import {
  ArrowDown,
  Copy,
  Check,
  RotateCcw,
  Loader2,
  Sparkles,
  Database,
  BarChart3,
  Wand2,
  Pin,
  FileText,
  ChevronDown,
  BrainCircuit,
  SearchCheck,
  LayoutDashboard,
} from "@/components/icons";
import {
  currentDataset,
  execAddChart,
  execClean,
  execPinInsight,
  pinnedFromToolOutput,
  execQuickAnalysis,
  execReportOutline,
  execRunSql,
  type ToolOutput,
} from "@/lib/agent-chat-tools";
import { cleanApprovalMessage, type DatasetContext } from "@/lib/agent-chat";
import { friendlyError } from "@/lib/friendly-error";
import { EChartsView } from "@/components/EChartsView";
import { buildInlineAnalysisChart, type InlineChartSpec } from "@/lib/inline-analysis-chart";
import {
  inspectAssistantTurn,
  getToolResultFallback,
  splitAssistantFollowUp,
  type AssistantTurnMessage,
  type AssistantTurnPart,
} from "@/lib/agent-chat-response";

const TOOL_META: Record<string, { label: string; icon: typeof Database }> = {
  "tool-quick_analysis": { label: "تحليل سريع مع دليل", icon: SearchCheck },
  "tool-run_sql": { label: "تنفيذ استعلام محلي", icon: Database },
  "tool-add_chart_widget": { label: "إضافة رسم للوحة", icon: BarChart3 },
  "tool-clean_data": { label: "تنظيف البيانات", icon: Wand2 },
  "tool-pin_insight": { label: "تثبيت استنتاج", icon: Pin },
  "tool-report_outline": { label: "هيكلية التقرير", icon: FileText },
};

// أسئلة مقترحة مبنية على القدرات الحقيقية للأدوات (SQL محلي، رسم، تنظيف)
// — لا نقترح قدرات غير موجودة فعلياً (مثل التنبؤ) حتى لا نخلق توقعات غير صحيحة.
const STARTERS = [
  { text: "أعطني ملخصاً سريعاً عن هذا الملف", icon: Sparkles },
  { text: "ما أكثر 5 قيم تكراراً في البيانات؟", icon: Database },
  { text: "هل توجد صفوف مكرّرة؟ نظّفها إن وُجدت", icon: Wand2 },
  { text: "أضف رسماً بيانياً يوضح أهم اتجاه", icon: BarChart3 },
];

type ToolPart = { type: string; state?: string; output?: ToolOutput; input?: unknown };

function isToolPart(part: { type: string }): part is ToolPart {
  return part.type in TOOL_META;
}

/** يحدد تسمية "مرحلة التحليل" الحالية بالاعتماد على الحالة الفعلية للبث — بدون أي مراحل وهمية. */
function useLiveStage(status: string, lastMessage: UIMessage | undefined) {
  if (status === "submitted") return "فهم السؤال…";
  if (status !== "streaming" || !lastMessage || lastMessage.role !== "assistant") return null;

  const parts = lastMessage.parts as ToolPart[];
  const runningTool = [...parts]
    .reverse()
    .find((p) => isToolPart(p) && p.state !== "output-available");
  if (runningTool) {
    const meta = TOOL_META[runningTool.type];
    return meta ? `تنفيذ التحليل — ${meta.label}…` : "تنفيذ التحليل…";
  }
  const hasCompletedTool = parts.some((p) => isToolPart(p) && p.state === "output-available");
  if (hasCompletedTool) return "التحقق من النتائج والأدلة…";
  const hasText = parts.some((p) => p.type === "text");
  if (hasText) return "صياغة الخلاصة…";
  return "اختيار طريقة التحليل…";
}

const ANALYSIS_STEPS = [
  { key: "understand", label: "فهم السؤال", detail: "نحوّل سؤالك إلى هدف تحليلي واضح" },
  { key: "analyze", label: "تحليل البيانات", detail: "نفحص الأعمدة والقيم ونختار الطريقة الأنسب" },
  { key: "evidence", label: "تجهيز الدليل", detail: "نراجع النتيجة ونبني SQL ومصدرها" },
  { key: "answer", label: "صياغة الإجابة", detail: "نرتب الخلاصة بلغة واضحة وقابلة للمراجعة" },
] as const;

function getAnalysisStepIndex(stage: string | null) {
  if (!stage) return 0;
  if (stage.includes("التحقق") || stage.includes("الدليل")) return 2;
  if (stage.includes("صياغة")) return 3;
  if (stage.includes("تنفيذ") || stage.includes("اختيار")) return 1;
  return 0;
}

export function AgentChatWindow({
  threadId,
  projectId,
  datasetAlias,
  health,
  initialMessages,
  onFirstMessage,
  onInitialQuestionSent,
  initialQuestion,
  onOpenDashboard,
  onChromeHiddenChange,
}: {
  /** يُبلَّغ بإخفاء الرأس أثناء التمرير للأسفل على الجوال (ويعود عند التمرير للأعلى). */
  onChromeHiddenChange?: ((hidden: boolean) => void) | undefined;
  threadId: string;
  projectId: string | null;
  datasetAlias?: string | null | undefined;
  health: HealthReport | null;
  initialMessages: UIMessage[];
  onFirstMessage?: (text: string) => void;
  onInitialQuestionSent?: ((question: string) => void) | undefined;
  initialQuestion?: string | undefined;
  onOpenDashboard?: (() => void) | undefined;
}) {
  const [input, setInput] = useState("");
  const [requestError, setRequestError] = useState<string | null>(null);
  const requestPendingRef = useRef(false);
  const stoppedRef = useRef(false);
  const [stopped, setStopped] = useState(false);
  // Acquire synchronously before awaiting session setup to prevent duplicate concurrent sends.
  const sendLockRef = useRef(false);
  const retryRef = useRef(false);
  const [dataset, setDataset] = useState<DatasetContext | null>(null);
  const { cloudAiConsent, cloudAiConsentReady, setCloudAiConsent } = useCloudAiConsent();
  const planQuickQuery = useServerFn(planAiQuery);
  const quickPlanner = useMemo(() => metered(planQuickQuery), [planQuickQuery]);
  const [chromeHidden, setChromeHidden] = useState(false);
  const chromeHiddenRef = useRef(false);
  const chromeToggledAtRef = useRef(0);
  const lastTopRef = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const followingRef = useRef(true);
  const [showLatest, setShowLatest] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  // تحميل البيانات وتحديثها بشكل فوري عند رفع ملف
  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setInterval> | undefined;
    let attempts = 0;

    const stopPoll = () => {
      if (timer) {
        clearInterval(timer);
        timer = undefined;
      }
      attempts = 0;
    };

    const loadDataset = async () => {
      try {
        const d = await currentDataset();
        if (active) setDataset(d);
        return d;
      } catch {
        if (active) setDataset(null);
        return null;
      }
    };

    const startPoll = () => {
      if (timer) return;
      timer = setInterval(async () => {
        attempts += 1;
        const d = await loadDataset();
        if (d || attempts >= 20) stopPoll();
      }, 700);
    };

    const refresh = async () => {
      const d = await loadDataset();
      if (d) stopPoll();
      else startPoll();
    };

    void refresh();

    // ✅ عند رفع ملف جديد (الحدث المرسل من FileDropzone)
    const onDatasetChanged = () => void refresh();
    // ✅ عند العودة للنافذة (مفيد إذا كان المستخدم بعيداً ثم رجع)
    const onFocus = () => void refresh();

    window.addEventListener("basira:dataset-changed", onDatasetChanged);
    window.addEventListener("basira:data-changed", onDatasetChanged);
    window.addEventListener("focus", onFocus);

    return () => {
      active = false;
      stopPoll();
      window.removeEventListener("basira:dataset-changed", onDatasetChanged);
      window.removeEventListener("basira:data-changed", onDatasetChanged);
      window.removeEventListener("focus", onFocus);
    };
  }, [threadId]);

  // معرّف دور المستخدم الحالي: طلبات الأدوات المتتالية داخل الدور تُحسب مرة واحدة
  const turnIdRef = useRef<string>(crypto.randomUUID());
  const initialQuestionSentRef = useRef<string | null>(null);

  // خيار عدم حفظ المحادثة (يُتذكَّر في هذا المتصفح)
  const [saveChat, setSaveChat] = useState(true);
  const saveChatRef = useRef(true);
  const cloudAiConsentRef = useRef(false);
  cloudAiConsentRef.current = cloudAiConsent;
  useEffect(() => {
    try {
      const off = localStorage.getItem("basira:no-save-chat") === "1";
      setSaveChat(!off);
      saveChatRef.current = !off;
    } catch {
      /* تجاهل */
    }
  }, []);
  function changeSaveChat(v: boolean) {
    setSaveChat(v);
    saveChatRef.current = v;
    try {
      localStorage.setItem("basira:no-save-chat", v ? "0" : "1");
    } catch {
      /* تجاهل */
    }
  }

  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        headers: async () => {
          const { data } = await supabase.auth.getSession();
          const token = data.session?.access_token;
          return token ? { Authorization: `Bearer ${token}` } : {};
        },
        body: () => ({
          threadId,
          projectId,
          dataset,
          actionId: turnIdRef.current,
          persist: saveChatRef.current,
          cloudAiConsent: cloudAiConsentRef.current,
          retry: retryRef.current,
        }),
      }),
    [threadId, projectId, dataset],
  );

  const { messages, sendMessage, regenerate, stop, status, addToolResult } = useChat({
    id: threadId,
    messages: initialMessages,
    transport,
    // بعد الإيقاف لا نعيد الإرسال تلقائياً حتى لو اكتملت نتيجة أداة محلية لاحقاً.
    sendAutomaticallyWhen: (opts) =>
      !stoppedRef.current && lastAssistantMessageIsCompleteWithToolCalls(opts),
    onError: (err) => {
      requestPendingRef.current = false;
      const msg = err.message || "";
      const quota = parseQuotaError(msg);
      if (quota) {
        setRequestError("وصلت إلى حد الاستخدام الحالي. يمكنك المحاولة لاحقاً.");
        notifyQuota(quota);
        return;
      }
      if (/unauthorized|401/i.test(msg)) {
        const message = "انتهت جلستك — سجّل الدخول من جديد لتشغيل المحلل.";
        setRequestError(message);
        toast.error(message);
        return;
      }
      if (/cloud_consent_required|403/i.test(msg)) {
        const message = "لم يُرسل محتوى المحادثة إلى AI سحابي. فعّل الموافقة المستقلة أدناه إذا رغبت باستخدام المحلل السحابي.";
        setRequestError(message);
        toast.error(message);
        return;
      }
      if (/thread not found|404/i.test(msg)) {
        const message = "لم يتم العثور على المحادثة. ابدأ محادثة جديدة ثم أعد السؤال.";
        setRequestError(message);
        toast.error(message);
        return;
      }
      if (/429/.test(msg)) {
        const message = "تم تجاوز حد الطلبات مؤقتاً. حاول بعد قليل.";
        setRequestError(message);
        toast.error(message);
        return;
      }
      if (/402/.test(msg)) {
        const message = "نفدت أرصدة الذكاء الاصطناعي المتاحة حالياً.";
        setRequestError(message);
        toast.error(message);
        return;
      }
      const message = friendlyError(err, "تعذّر الاتصال بالمحلل. حاول مجدداً.");
      setRequestError(message);
      toast.error(message);
    },
    onToolCall: async ({ toolCall }) => {
      const input = toolCall.input as never;
      let output: ToolOutput;
      try {
        switch (toolCall.toolName) {
          case "quick_analysis":
            output = await execQuickAnalysis(input as { question: string }, quickPlanner, health, projectId, datasetAlias, cloudAiConsentRef.current);
            break;
          case "run_sql":
            output = await execRunSql(input, projectId, datasetAlias);
            break;
          case "add_chart_widget":
            output = await execAddChart(input);
            break;
          case "clean_data": {
            const cleanInput = input as { operation: "dedupe" | "trim"; reason_ar: string };
            const approved = window.confirm(cleanApprovalMessage(cleanInput));
            output = approved
              ? await execClean(cleanInput)
              : {
                  ok: false,
                  message_ar: "ألغيت عملية التنظيف بناءً على اختيارك؛ لم يتم تعديل البيانات.",
                };
            break;
          }
          case "pin_insight":
            output = execPinInsight(input);
            break;
          case "report_outline":
            output = execReportOutline(input);
            break;
          default:
            output = { ok: false, message_ar: "أداة غير معروفة." };
        }
      } catch (err) {
        output = {
          ok: false,
          message_ar: friendlyError(err, "فشل تنفيذ الأداة محلياً."),
        };
      }
      addToolResult({
        tool: toolCall.toolName as never,
        toolCallId: toolCall.toolCallId,
        output: output as never,
      });
    },
  });

  const pendingTool =
    status === "ready" &&
    !stopped &&
    inspectAssistantTurn(messages as unknown as AssistantTurnMessage[]).kind === "pending-tool";
  const busy = status === "submitted" || status === "streaming" || pendingTool;
  const liveStage = useLiveStage(status, messages[messages.length - 1]);
  const lastUserMessage = [...messages].reverse().find((message) => message.role === "user");
  const latestAssistantMessageId = [...messages]
    .reverse()
    .find((message) => message.role === "assistant")?.id;
  const retryQuestion = lastUserMessage?.parts
    .filter((part) => part.type === "text")
    .map((part) => (part as { text: string }).text)
    .join("\n")
    .trim();

  // لا تعتبر ready نهاية الدور إذا كان هناك tool-call بانتظار نتيجته؛
  // قد ينتقل useChat إلى ready بين استجابة النموذج وتنفيذ الأداة/إعادة الإرسال التلقائي.
  useEffect(() => {
    if (status !== "ready" || !requestPendingRef.current) return;
    const outcome = inspectAssistantTurn(messages as unknown as AssistantTurnMessage[]);
    if (outcome.kind === "pending-tool") return;

    requestPendingRef.current = false;
    if (outcome.kind === "empty") {
      setRequestError(
        "انتهى الطلب دون نص إجابة أو نتيجة أداة. أعد المحاولة؛ وإذا تكرر ذلك فقد يكون هناك خلل في مزوّد AI أو مسار البث.",
      );
    } else {
      // وجود نتيجة أداة مكتملة يعني أن لدينا مخرجاً قابلاً للعرض حتى إن لم يكتب النموذج خاتمة.
      setRequestError(null);
    }
  }, [status, messages]);

  // مزوّد AI أحياناً يعلق بعد اكتمال الأدوات فلا تظهر الخلاصة أبداً: نوقف الانتظار بعد 75 ثانية بلا أي تقدّم،
  // ونُبقي نتائج التحليل ظاهرة مع رسالة واضحة بدل شاشة «التحقق…» الأبدية.
  const progressSignature = useMemo(() => {
    const last = messages[messages.length - 1];
    if (!last) return "0";
    return `${messages.length}:${last.parts.length}:${JSON.stringify(last.parts).length}`;
  }, [messages]);
  useEffect(() => {
    if (status !== "submitted" && status !== "streaming") return;
    const timer = setTimeout(() => {
      stoppedRef.current = true;
      requestPendingRef.current = false;
      void stop();
      setRequestError(
        "تأخّر مزوّد الذكاء الاصطناعي في كتابة الخلاصة فأوقفت الانتظار. نتائج التحليل أعلاه سليمة؛ أعد المحاولة لصياغة الخلاصة.",
      );
    }, 75_000);
    return () => clearTimeout(timer);
  }, [status, progressSignature, stop]);

  useEffect(() => {
    const scroll = scrollRef.current;
    if (!scroll || !followingRef.current) return;
    scroll.scrollTop = scroll.scrollHeight;
  }, [messages, status]);

  useEffect(() => {
    if (!copiedId) return;
    const timer = setTimeout(() => setCopiedId(null), 2000);
    return () => clearTimeout(timer);
  }, [copiedId]);

  function scrollToLatest() {
    followingRef.current = true;
    setShowLatest(false);
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    bottomRef.current?.scrollIntoView({
      behavior: reducedMotion ? "instant" : "smooth",
      block: "end",
    });
  }

  function stopResponse() {
    stoppedRef.current = true;
    setStopped(true);
    requestPendingRef.current = false;
    setRequestError(null);
    void stop();
  }

  async function copyAnswer(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
    } catch {
      toast.error("تعذّر نسخ الإجابة.");
    }
  }

  // إعادة المحاولة تعيد تشغيل الدور نفسه، دون إضافة رسالة مستخدم مكررة (لا في الواجهة ولا في القاعدة)
  async function retryLastTurn() {
    if (busy || sendLockRef.current) return;
    if (!cloudAiConsent) {
      setRequestError("لم تتم إعادة المحاولة. فعّل موافقة AI السحابي أولاً؛ إعداد حفظ المحادثة مستقل عن ذلك.");
      return;
    }
    sendLockRef.current = true;
    try {
      turnIdRef.current = crypto.randomUUID();
      setRequestError(null);
      requestPendingRef.current = true;
      stoppedRef.current = false;
      setStopped(false);
      retryRef.current = true;
      await regenerate();
    } catch (err) {
      requestPendingRef.current = false;
      setRequestError(friendlyError(err, "تعذّرت إعادة المحاولة."));
    } finally {
      retryRef.current = false;
      sendLockRef.current = false;
    }
  }

  async function send(text: string, isInitialQuestion = false): Promise<boolean> {
    const value = text.trim();
    if (!value || busy || sendLockRef.current) return false;
    if (!cloudAiConsent) {
      setRequestError("لم يُرسل السؤال. فعّل موافقة AI السحابي أدناه؛ هذا الخيار مستقل عن حفظ المحادثة.");
      if (isInitialQuestion) setInput(value);
      return false;
    }

    // Lock before the first await: rapid clicks/submits must not enqueue duplicate turns.
    sendLockRef.current = true;
    try {
      // Cloud AI uses an existing account session; never register visitors implicitly.
      if (!(await hasAiSession())) {
        setInput(value);
        notifyQuota({ code: "login_required" });
        return false;
      }

      if (isInitialQuestion) onInitialQuestionSent?.(value);
      turnIdRef.current = crypto.randomUUID();
      setRequestError(null);
      requestPendingRef.current = true;
      stoppedRef.current = false;
      setStopped(false);
      if (messages.length === 0) onFirstMessage?.(value);
      followingRef.current = true;
      setShowLatest(false);
      setInput("");
      await sendMessage({ text: value });
      return true;
    } catch (err) {
      // onError normally handles transport failures; this covers unexpected send rejections.
      if (requestPendingRef.current) {
        requestPendingRef.current = false;
        setRequestError(friendlyError(err, "تعذّر إرسال السؤال. حاول مجدداً."));
      }
      return false;
    } finally {
      sendLockRef.current = false;
    }
  }

  // استقبال سؤال الصفحة الرئيسية داخل نفس المحادثة، دون تحويل المستخدم إلى واجهة ثانية.
  useEffect(() => {
    const value = initialQuestion?.trim();
    if (!value || !cloudAiConsentReady || busy || sendLockRef.current) return;
    if (!cloudAiConsent) {
      if (initialQuestionSentRef.current !== value) {
        initialQuestionSentRef.current = value;
        setInput(value);
        setRequestError("السؤال جاهز ولم يُرسل. وافق على AI السحابي ثم أرسله بنفسك إذا رغبت.");
      }
      return;
    }
    if (initialQuestionSentRef.current === value) return;
    initialQuestionSentRef.current = value;
    void send(value, true).then((sent) => {
      // If session setup failed or the send was blocked, allow the effect to retry.
      if (!sent && initialQuestionSentRef.current === value) {
        initialQuestionSentRef.current = null;
      }
    });
  }, [initialQuestion, cloudAiConsentReady, cloudAiConsent, busy, send]);

  return (
    <div className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden bg-[radial-gradient(circle_at_85%_0%,hsl(var(--primary)/0.10),transparent_32%),radial-gradient(circle_at_10%_20%,hsl(var(--accent)/0.08),transparent_28%)]" dir="rtl">
      <header className={`relative z-10 shrink-0 border-b border-border/60 bg-surface-1/90 px-4 py-2 backdrop-blur-xl sm:px-6 sm:py-3 ${chromeHidden ? "max-sm:hidden" : ""}`}>
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <div className="relative flex size-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-primary via-primary/80 to-accent text-primary-foreground shadow-lg shadow-primary/20">
              <Sparkles className="size-5" />
              <span className="absolute -bottom-0.5 -start-0.5 size-3 rounded-full border-2 border-surface-1 bg-emerald-500" aria-label="متصل" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-sm font-bold tracking-tight text-foreground sm:text-base">اسأل MIZYAi</h1>
                <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">جاهز للتحليل</span>
              </div>
              <p className="mt-0.5 hidden truncate text-[11px] text-muted-foreground sm:block">مساعد Basira لتحويل بياناتك إلى إجابات قابلة للإثبات</p>
            </div>
          </div>
          <div className="hidden shrink-0 items-center gap-2 text-[11px] sm:flex">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border/60 bg-background/45 px-2.5 py-1 text-muted-foreground">
              <Database className="size-3.5 text-primary" />
              {dataset ? `${dataset.rowCount.toLocaleString("ar")} صف · ${dataset.schema.length} عمود` : "بانتظار ملف"}
            </span>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/5 px-2.5 py-1 text-primary">
              <SearchCheck className="size-3.5" /> تحليل محلي أولاً
            </span>
          </div>
        </div>
        <div className="mx-auto mt-3 hidden max-w-5xl items-center gap-2 rounded-xl border border-primary/15 bg-primary/[0.045] px-3 py-2 text-[11px] text-muted-foreground sm:flex">
          <SearchCheck className="size-3.5 shrink-0 text-primary" />
          <span>بياناتك تبقى داخل التحليل المحلي. لا يُستخدم AI السحابي إلا عند تفعيل موافقتك الصريحة.</span>
          {cloudAiConsent && <span className="ms-auto shrink-0 font-semibold text-emerald-700 dark:text-emerald-300">AI السحابي مفعّل</span>}
        </div>
      </header>
      <div
        ref={scrollRef}
        onScroll={(event) => {
          const { scrollTop, scrollHeight, clientHeight } = event.currentTarget;
          const nearBottom = scrollHeight - scrollTop - clientHeight < 80;
          followingRef.current = nearBottom;
          setShowLatest(!nearBottom);
          // إخفاء الرأس عند التمرير للأسفل وإظهاره عند الصعود (بهامش لتفادي الاهتزاز).
          const now = Date.now();
          const delta = scrollTop - lastTopRef.current;
          if (now - chromeToggledAtRef.current > 500 && scrollHeight - clientHeight > 260) {
            if (delta > 12 && scrollTop > 90 && !chromeHiddenRef.current) {
              chromeHiddenRef.current = true;
              chromeToggledAtRef.current = now;
              setChromeHidden(true);
              onChromeHiddenChange?.(true);
            } else if ((delta < -12 || scrollTop < 30) && chromeHiddenRef.current) {
              chromeHiddenRef.current = false;
              chromeToggledAtRef.current = now;
              setChromeHidden(false);
              onChromeHiddenChange?.(false);
            }
          }
          lastTopRef.current = scrollTop;
        }}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-6 sm:px-6 sm:py-8"
      >
        {messages.length === 0 && (
          <div className="mx-auto max-w-3xl py-4 sm:py-8">
            <div className="relative mb-7 overflow-hidden rounded-3xl border border-primary/15 bg-card/70 p-6 text-center shadow-xl shadow-primary/[0.04] backdrop-blur-sm sm:p-10">
              <div className="pointer-events-none absolute -end-16 -top-20 size-48 rounded-full bg-primary/10 blur-3xl" />
              <div className="pointer-events-none absolute -start-12 bottom-0 size-32 rounded-full bg-accent/10 blur-3xl" />
              <span className="relative mx-auto mb-5 flex size-14 items-center justify-center rounded-2xl bg-gradient-to-br from-primary/20 to-accent/20 text-primary ring-1 ring-primary/20">
                <Sparkles className="size-7" />
              </span>
              <p className="relative mb-2 text-[11px] font-bold uppercase tracking-[0.22em] text-primary">Basira intelligence layer</p>
              <h2 className="relative text-2xl font-bold tracking-tight sm:text-3xl">ماذا تريد أن تعرف عن بياناتك؟</h2>
              <p className="relative mx-auto mt-3 max-w-xl break-words text-sm leading-7 text-muted-foreground">اسأل بلغة طبيعية، وستحصل على تحليل واضح مع SQL والأدلة ومسار الاشتقاق عند الحاجة.</p>
              <p className="relative mt-4 break-words text-xs text-muted-foreground">
                {dataset ? (
                  <span className="inline-flex flex-wrap items-center justify-center gap-2">
                    <Database className="size-3.5 text-primary" />
                    {dataset.rowCount.toLocaleString("ar")} صف · {dataset.schema.length} عمود
                  </span>
                ) : (
                  "لم يتم تحميل ملف بعد — ارفع ملفاً من مساحة العمل ليتمكّن الوكيل من تحليله."
                )}
              </p>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              {STARTERS.map(({ text, icon: Icon }) => (
                <Button
                  key={text}
                  variant="outline"
                  disabled={busy}
                  onClick={() => void send(text)}
                  className="mz-glass-inset h-auto min-h-14 justify-start whitespace-normal rounded-lg border-border/60 bg-card/60 px-3 py-3 text-start text-sm leading-6"
                >
                  <Icon className="size-4 shrink-0 text-primary/80" />
                  <span className="min-w-0 break-words">{text}</span>
                </Button>
              ))}
            </div>
          </div>
        )}

        <div className="mx-auto w-full min-w-0 max-w-3xl space-y-6">
          {messages.map((m) => {
            const textParts = m.parts.filter((p) => p.type === "text");
            const toolParts = m.parts.filter(isToolPart);
            const rawAnswerText = textParts
              .map((part) => part.text)
              .join("\n")
              .trim();
            const fallbackText =
              rawAnswerText.length === 0
                ? (getToolResultFallback(m.parts as unknown as AssistantTurnPart[]) ?? "")
                : "";
            const parsedAnswer =
              m.role === "assistant"
                ? splitAssistantFollowUp(rawAnswerText || fallbackText)
                : { text: rawAnswerText || fallbackText, followUp: null };
            const answerText = parsedAnswer.text || fallbackText;
            const followUp = parsedAnswer.followUp;
            const unsupportedNumbers =
              m.role === "assistant" && rawAnswerText
                ? findUnsupportedNumbers(answerText, [
                    // مخرجات الأدوات في كل المحادثة (قد يشير الرد إلى رقم سابق) + ما كتبه المستخدم نفسه.
                    ...messages.flatMap((msg) =>
                      msg.role === "user"
                        ? msg.parts.flatMap((p) => (p.type === "text" ? [p.text] : []))
                        : msg.parts
                            .filter(isToolPart)
                            .map((p) => JSON.stringify((p as { output?: unknown }).output ?? "")),
                    ),
                    String(dataset?.rowCount ?? ""),
                    String(dataset?.schema.length ?? ""),
                  ])
                : [];

            return (
              <div
                key={m.id}
                className={
                  m.role === "user" ? "flex min-w-0 justify-start" : "flex min-w-0 justify-end"
                }
              >
                <div
                  className={
                    m.role === "user"
                      ? "mz-glass-card mz-glass-card--teal min-w-0 max-w-[88%] rounded-2xl border border-primary/25 bg-gradient-to-br from-primary/[0.14] to-primary/[0.05] px-4 py-3.5 text-sm shadow-sm"
                      : "min-w-0 w-full rounded-2xl border-s-2 border-primary/25 bg-card/35 px-4 py-4 text-sm shadow-sm sm:px-5"
                  }
                >
                  <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                    {m.role === "assistant" ? <Sparkles className="size-3.5 text-accent" /> : <span className="size-1.5 rounded-full bg-primary" />}
                    <span>{m.role === "user" ? "أنت" : "MIZYAi"}</span>
                    {m.role === "assistant" && <span className="rounded-full bg-accent/10 px-1.5 py-0.5 text-[9px] font-medium text-accent">تحليل موثّق</span>}
                  </div>
                  {/* الإجابة أولاً؛ استخدم رسالة الأداة كإجابة احتياطية إذا انتهى النموذج دون صياغة نصية. */}
                  {m.role === "assistant" && answerText ? (
                    <div className="prose prose-sm max-w-none break-words leading-7 text-foreground [&_p]:my-2 [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted/40 [&_pre]:p-3 [&_code]:break-all [&_a]:text-primary [&_ul]:list-disc [&_ul]:ps-5 [&_ol]:list-decimal [&_ol]:ps-5 [&_strong]:text-foreground">
                      {/* منع الصور: رابط صورة يكتبه النموذج (بتأثير محتوى الملف) قد يسرّب بيانات عبر الطلب */}
                      <ChatMarkdown>{answerText}</ChatMarkdown>
                    </div>
                  ) : (
                    textParts.map((part, i) => (
                      <div
                        key={i}
                        className="prose prose-sm max-w-none break-words leading-7 text-foreground [&_p]:my-2 [&_pre]:max-w-full [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted/40 [&_pre]:p-3 [&_code]:break-all [&_a]:text-primary [&_ul]:list-disc [&_ul]:ps-5 [&_ol]:list-decimal [&_ol]:ps-5 [&_strong]:text-foreground"
                      >
                        <ChatMarkdown>{(part as { text: string }).text}</ChatMarkdown>
                      </div>
                    ))
                  )}

                  {unsupportedNumbers.length > 0 && (
                    <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                      تنبيه: الأرقام التالية لم تظهر في نتائج الأدوات، تحقق منها قبل الاعتماد عليها:{" "}
                      <span dir="ltr" className="font-mono">
                        {unsupportedNumbers.slice(0, 5).join("، ")}
                      </span>
                    </p>
                  )}

                  {/* Show a chart inline when the planner selected one and returned rows support it. */}
                  {toolParts.map((rawPart, i) => {
                    const part = rawPart as {
                      output?: {
                        rows?: Record<string, unknown>[];
                        extra?: { chart?: InlineChartSpec; title_ar?: string };
                      };
                    };
                    const chartOption = buildInlineAnalysisChart(
                      part.output?.extra?.chart,
                      part.output?.rows ?? [],
                    );
                    if (!chartOption) return null;
                    return (
                      <section
                        key={i}
                        className="mt-4 rounded-xl border border-primary/20 bg-background/45 p-3"
                      >
                        <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-foreground">
                          <BarChart3 className="h-4 w-4 text-primary" />
                          {part.output?.extra?.title_ar ?? "تمثيل بصري للنتيجة"}
                        </div>
                        <EChartsView
                          option={chartOption as never}
                          className="h-64 w-full"
                          label={part.output?.extra?.title_ar ?? "رسم بياني لنتيجة التحليل"}
                        />
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          استكشف القيم بتمرير المؤشر أو الضغط على عناصر الرسم.
                        </p>
                      </section>
                    );
                  })}

                  {/* ثقة/شفافية: الأدلة والأدوات المستخدَمة قابلة للطي، مو مفروضة على القارئ */}
                  {toolParts.length > 0 && (
                    <details className="group mt-3 rounded-xl border border-border/50 bg-background/40">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs font-medium text-muted-foreground hover:text-primary">
                        <span className="flex items-center gap-1.5">
                          <SearchCheck className="h-3.5 w-3.5" />
                          كيف وصل MIZYAi إلى هذه النتيجة؟ ({toolParts.length})
                        </span>
                        <ChevronDown className="h-3.5 w-3.5 transition group-open:rotate-180" />
                      </summary>
                      <div className="space-y-2 px-3 pb-3 pt-1">
                        {toolParts.map((rawPart, i) => {
                          const part = rawPart as {
                            type: string;
                            state?: string;
                            output?: {
                              sql?: string;
                              message_ar?: string;
                              ok?: boolean;
                              rows?: Record<string, unknown>[];
                              columns?: string[];
                              extra?: {
                                chart?: InlineChartSpec;
                                title_ar?: string;
                                evidence?: {
                                  filters?: string[];
                                  baseRowCount?: number | null;
                                  resultRowCount?: number;
                                  highlights?: { label: string; value: string }[];
                                  sourceColumns?: {
                                    name: string;
                                    type: string;
                                    nullCount: number;
                                    nullRatio: number;
                                    castFailureCount?: number;
                                    castCheckedCount?: number;
                                    castTarget?: string;
                                  }[];
                                  lineage?: {
                                    status: "complete" | "partial" | "unsupported";
                                    sourceColumns: string[];
                                    outputColumns: Array<{
                                      outputName: string;
                                      expression: string;
                                      sourceColumns: string[];
                                      role: string;
                                      confidence: string;
                                    }>;
                                    operations: Array<{ kind: string; label: string }>;
                                    warnings: string[];
                                  };
                                  joinDiagnostics?: {
                                    status: "not-applicable" | "complete" | "partial" | "unsupported";
                                    scope: string;
                                    warnings: string[];
                                    joins: Array<{
                                      index: number;
                                      status: "measured" | "unsupported" | "failed";
                                      reason: string;
                                      spec?: {
                                        joinType: "inner" | "left" | "right" | "full";
                                        leftInputKind?: "base-relation" | "intermediate-join-tree";
                                        leftInputRelations?: string[];
                                        leftInputAliases?: string[];
                                        leftKeyExpressions?: string[];
                                        rightAlias?: string;
                                        rightColumns: string[];
                                      };
                                      diagnostics?: {
                                        relationship: string;
                                        leftRows: number;
                                        rightRows: number;
                                        joinedRows: number;
                                        matchedLeftRows: number;
                                        matchedRightRows: number;
                                        unmatchedLeftRows: number;
                                        unmatchedRightRows: number;
                                        leftDuplicateKeyGroups: number;
                                        rightDuplicateKeyGroups: number;
                                        matchedKeyGroups: number;
                                        leftMaxKeyFrequency: number;
                                        rightMaxKeyFrequency: number;
                                        expansionFactor: number;
                                        warning: boolean;
                                        reasons: string[];
                                      };
                                    }>;
                                  };
                                  metricAlignments?: Array<{
                                    definitionId: string;
                                    name: string;
                                    status: "aligned" | "mismatch" | "insufficient-evidence";
                                    reasons: string[];
                                    evidence?: {
                                      version: "evidence-v1";
                                      status: "aligned" | "mismatch" | "insufficient-evidence" | "unsupported";
                                      evaluatedAt: string;
                                      reasons: string[];
                                      checks: Array<{
                                        dimension: string;
                                        status: "aligned" | "mismatch" | "insufficient-evidence" | "unsupported";
                                        reason: string;
                                        observedAt?: string;
                                        revision?: string | number;
                                        details?: Record<string, string | number | boolean | null>;
                                      }>;
                                      policy: {
                                        required: string[];
                                        missing: string[];
                                        duplicates: string[];
                                      };
                                    };
                                  }>;
                                };
                              };
                            };
                          };
                          const meta = TOOL_META[part.type];
                          if (!meta) return null;
                          const Icon = meta.icon;
                          return (
                            <div
                              key={i}
                              className="rounded-lg border border-border/50 bg-background/60 p-3 text-xs space-y-2"
                            >
                              <div className="flex items-center gap-2 text-primary">
                                <Icon className="h-3.5 w-3.5" />
                                <span className="font-medium">{meta.label}</span>
                                {part.state !== "output-available" && (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                )}
                              </div>
                              {part.output?.sql && (
                                <pre
                                  dir="ltr"
                                  className="overflow-x-auto rounded-lg bg-muted/40 p-2 font-mono text-[11px]"
                                >
                                  {part.output.sql}
                                </pre>
                              )}
                              {(() => {
                                const pinned = pinnedFromToolOutput(part.output ?? {});
                                if (!pinned) return null;
                                return (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      window.dispatchEvent(
                                        new CustomEvent("basira:pin-insight", { detail: { pinned } }),
                                      );
                                      toast.success("ثُبّتت النتيجة في «الرؤى».");
                                    }}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-primary/30 bg-primary/10 px-2.5 py-1 text-[11px] font-medium text-primary transition hover:bg-primary/20"
                                  >
                                    <Pin className="h-3 w-3" />
                                    تثبيت في الرؤى
                                  </button>
                                );
                              })()}
                              {part.output?.message_ar && (
                                <p
                                  className={
                                    part.output.ok ? "text-muted-foreground" : "text-destructive"
                                  }
                                >
                                  {part.output.message_ar}
                                </p>
                              )}
                              {part.type === "tool-add_chart_widget" &&
                                part.output?.ok &&
                                onOpenDashboard && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    className="h-8 gap-1.5 text-xs"
                                    onClick={onOpenDashboard}
                                  >
                                    <LayoutDashboard className="h-3.5 w-3.5" />
                                    فتح لوحة القيادة
                                  </Button>
                                )}
                              {part.output?.extra?.evidence && (
                                <div className="space-y-1 rounded-lg border border-border/40 bg-muted/20 p-2 text-[11px] text-muted-foreground">
                                  <p>
                                    نطاق الدليل:{" "}
                                    {part.output.extra.evidence.baseRowCount == null
                                      ? "غير محدد بدقة"
                                      : `${part.output.extra.evidence.baseRowCount.toLocaleString("en-US")} صف من المصدر`}
                                    {" · "}النتيجة:{" "}
                                    {(
                                      part.output.extra.evidence.resultRowCount ?? 0
                                    ).toLocaleString("en-US")}{" "}
                                    صف
                                  </p>
                                  {part.output.extra.evidence.highlights
                                    ?.slice(0, 2)
                                    .map((item) => (
                                      <p key={item.label}>
                                        {item.label}:{" "}
                                        <span className="font-mono text-foreground">
                                          {item.value}
                                        </span>
                                      </p>
                                    ))}
                                  {part.output.extra.evidence.sourceColumns?.map((column) => (
                                    <p key={column.name}>
                                      <span dir="ltr" className="font-mono">
                                        {column.name}
                                      </span>
                                      : {column.nullCount.toLocaleString("en-US")} قيمة مفقودة
                                      {column.castFailureCount !== undefined &&
                                        ` · ${column.castFailureCount.toLocaleString("en-US")} فشل تحويل ${column.castTarget ?? "التاريخ"}`}
                                    </p>
                                  ))}
                                  {part.output.extra.evidence.joinDiagnostics && part.output.extra.evidence.joinDiagnostics.status !== "not-applicable" && (
                                    <div className="mt-2 border-t border-border/40 pt-2">
                                      <p className="font-semibold text-foreground">
                                        تشخيص JOIN · {part.output.extra.evidence.joinDiagnostics.status === "complete" ? "اكتمل القياس"
                                          : part.output.extra.evidence.joinDiagnostics.status === "unsupported" ? "بعض الأنماط غير مدعومة"
                                            : "الأدلة غير مكتملة"}
                                      </p>
                                      <p className="text-[10px]">يُقاس كل JOIN على مدخله الأيسر الفعلي: الجدول الأساسي أو شجرة JOIN الوسيطة السابقة، قبل تطبيق مرشحات WHERE والتجميع النهائي.</p>
                                      {part.output.extra.evidence.joinDiagnostics.joins.map((join) => (
                                        <div key={join.index} className="mt-1 rounded-md bg-background/60 p-2">
                                          <p className="font-medium text-foreground">JOIN #{join.index} · {join.status}</p>
                                          <p>{join.reason}</p>
                                          {join.spec && (
                                            <div className="mt-1 space-y-0.5 text-[10px] text-muted-foreground">
                                              <p>
                                                {join.spec.leftInputKind === "intermediate-join-tree" ? "المدخل الأيسر: ناتج JOIN سابق" : "المدخل الأيسر: علاقة أساسية"}
                                                {join.spec.leftInputRelations?.length ? ` · ${join.spec.leftInputRelations.join(" + ")}` : ""}
                                              </p>
                                              {(join.spec?.leftKeyExpressions?.length ?? 0) > 0 && join.spec?.leftKeyExpressions?.length === join.spec?.rightColumns?.length && (
                                                <p dir="ltr" className="font-mono break-all">
                                                  {join.spec?.leftKeyExpressions?.map((key, index) => `${key} = ${join.spec?.rightAlias ?? "right"}.${join.spec?.rightColumns?.[index] ?? ""}`).join(" AND ")}
                                                </p>
                                              )}
                                            </div>
                                          )}
                                          {join.diagnostics && (
                                            <p dir="ltr" className="mt-1 font-mono text-[10px]">
                                              {join.diagnostics.relationship} · {join.diagnostics.leftRows.toLocaleString("en-US")} × {join.diagnostics.rightRows.toLocaleString("en-US")} → {join.diagnostics.joinedRows.toLocaleString("en-US")} · {join.diagnostics.expansionFactor.toFixed(2)}x
                                            </p>
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                  {part.output.extra.evidence.lineage && (
                                    <div className="mt-2 border-t border-border/40 pt-2">
                                      <p className="font-semibold text-foreground">
                                        تتبّع الاشتقاق · {
                                          part.output.extra.evidence.lineage.status === "complete"
                                            ? "مكتمل ضمن حدود المحلل"
                                            : part.output.extra.evidence.lineage.status === "partial"
                                              ? "جزئي — لا يكفي لإثبات التوافق"
                                              : "غير مدعوم"
                                        }
                                      </p>
                                      {part.output.extra.evidence.lineage.outputColumns.map((column) => (
                                        <p key={column.outputName} className="mt-1">
                                          <span dir="ltr" className="font-mono text-foreground">{column.outputName}</span>
                                          {" ← "}
                                          <span dir="ltr">{column.sourceColumns.length ? column.sourceColumns.join(", ") : "اعتماديات غير محسومة"}</span>
                                          {" · "}{column.role}/{column.confidence}
                                        </p>
                                      ))}
                                      {part.output.extra.evidence.lineage.operations.map((operation, index) => (
                                        <p key={index}>العملية: {operation.label}</p>
                                      ))}
                                      {part.output.extra.evidence.lineage.warnings.map((warning, index) => (
                                        <p key={index} className="text-amber-700 dark:text-amber-300">{warning}</p>
                                      ))}
                                      {part.output.extra.evidence.metricAlignments?.map((alignment) => (
                                        <div key={alignment.definitionId} className="mt-2 rounded-md border border-border/50 p-3">
                                          <p className="font-semibold text-foreground">{alignment.name} · {
                                            alignment.evidence?.status === "aligned" || alignment.status === "aligned"
                                              ? "الأدلة متوافقة"
                                              : alignment.evidence?.status === "mismatch" || alignment.status === "mismatch"
                                                ? "يوجد اختلاف في الأدلة"
                                                : alignment.evidence?.status === "unsupported"
                                                  ? "بُعد غير مدعوم"
                                                  : "الأدلة غير كافية"
                                          }</p>
                                          {alignment.evidence ? (
                                            <div className="mt-2 space-y-2">
                                              <div className="flex flex-wrap items-center gap-2 text-[10px] text-muted-foreground">
                                                <span dir="ltr" className="rounded border border-border/60 px-1.5 py-0.5 font-mono">{alignment.evidence.version}</span>
                                                <span>آخر تقييم: {new Date(alignment.evidence.evaluatedAt).toLocaleString("ar")}</span>
                                              </div>
                                              {alignment.evidence.policy.missing.length > 0 && (
                                                <p className="text-amber-700 dark:text-amber-300">
                                                  أدلة مطلوبة مفقودة: {alignment.evidence.policy.missing.join("، ")}
                                                </p>
                                              )}
                                              {alignment.evidence.policy.duplicates.length > 0 && (
                                                <p className="text-amber-700 dark:text-amber-300">
                                                  أبعاد ذات أدلة مكررة: {alignment.evidence.policy.duplicates.join("، ")}
                                                </p>
                                              )}
                                              <div className="space-y-1.5">
                                                {alignment.evidence.checks.map((check, index) => {
                                                  const dimensionLabels: Record<string, string> = {
                                                    "source-identity": "هوية المصدر",
                                                    schema: "مخطط البيانات",
                                                    content: "محتوى البيانات",
                                                    transformation: "وصفة التحويل",
                                                    execution: "إثبات التنفيذ",
                                                    output: "بصمة المخرجات",
                                                    definition: "تعريف المقياس",
                                                    lineage: "مسار الاشتقاق",
                                                    grain: "تفرد مستوى النتيجة",
                                                    quality: "جودة البيانات",
                                                    join: "سلامة مفاتيح JOIN",
                                                  };
                                                  const statusLabel = check.status === "aligned" ? "متوافق"
                                                    : check.status === "mismatch" ? "اختلاف"
                                                      : check.status === "unsupported" ? "غير مدعوم"
                                                        : "دليل غير كافٍ";
                                                  const statusClass = check.status === "aligned"
                                                    ? "text-emerald-700 dark:text-emerald-300"
                                                    : check.status === "mismatch"
                                                      ? "text-destructive"
                                                      : "text-amber-700 dark:text-amber-300";
                                                  return (
                                                    <div key={`${check.dimension}-${index}`} className="rounded-md bg-background/60 px-2.5 py-2">
                                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                                        <span className="font-medium text-foreground">{dimensionLabels[check.dimension] ?? check.dimension}</span>
                                                        <span className={statusClass}>{statusLabel}</span>
                                                      </div>
                                                      <p className="mt-1 leading-relaxed text-muted-foreground">{check.reason}</p>
                                                      {(check.revision !== undefined || check.observedAt) && (
                                                        <p className="mt-1 text-[10px] text-muted-foreground">
                                                          {check.revision !== undefined && <span dir="ltr" className="font-mono">Revision: {check.revision}</span>}
                                                          {check.revision !== undefined && check.observedAt && " · "}
                                                          {check.observedAt && <span>وقت الرصد: {new Date(check.observedAt).toLocaleString("ar")}</span>}
                                                        </p>
                                                      )}
                                                      {check.details && Object.keys(check.details).length > 0 && (
                                                        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-muted-foreground">
                                                          {Object.entries(check.details).map(([key, value]) => (
                                                            <span key={key}><span dir="ltr" className="font-mono">{key}</span>: {String(value ?? "—")}</span>
                                                          ))}
                                                        </div>
                                                      )}
                                                    </div>
                                                  );
                                                })}
                                              </div>
                                            </div>
                                          ) : (
                                            alignment.reasons.map((reason, index) => (
                                              <p key={index} className="mt-1 text-muted-foreground">{reason}</p>
                                            ))
                                          )}
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              )}
                              {part.output?.rows && part.output.rows.length > 0 && (
                                <div className="overflow-x-auto">
                                  <table className="w-full table-auto text-[11px]">
                                    <thead className="text-muted-foreground">
                                      <tr>
                                        {(part.output.columns ?? []).map((c: string) => (
                                          <th
                                            key={c}
                                            className="break-words px-2 py-1 text-right font-medium"
                                          >
                                            {c}
                                          </th>
                                        ))}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {part.output.rows
                                        .slice(0, 8)
                                        .map((row: Record<string, unknown>, ri: number) => (
                                          <tr
                                            key={ri}
                                            className="border-t border-border/45 transition-colors hover:bg-surface-2/60"
                                          >
                                            {(part.output?.columns ?? []).map((c: string) => (
                                              <td key={c} className="break-words px-2 py-1">
                                                {formatCell(row[c])}
                                              </td>
                                            ))}
                                          </tr>
                                        ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </details>
                  )}
                  {m.role === "assistant" &&
                    m.id === latestAssistantMessageId &&
                    followUp &&
                    answerText &&
                    !busy &&
                    !requestError && (
                      <div className="mt-4 rounded-xl border border-primary/20 bg-primary/[0.04] p-3">
                        <p className="flex items-center gap-1.5 text-[11px] font-semibold text-primary">
                          <Sparkles className="size-3.5" /> سؤال متابعة مقترح
                        </p>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => void send(followUp)}
                          className="mt-2 h-auto min-h-10 w-full justify-start whitespace-normal rounded-lg px-3 py-2 text-start text-xs leading-6"
                        >
                          {followUp}
                        </Button>
                      </div>
                    )}
                  {m.role === "assistant" &&
                    answerText &&
                    !(busy && m.id === messages[messages.length - 1]?.id) && (
                      <div className="mt-3 flex items-center gap-1 border-t border-border/40 pt-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-9 text-muted-foreground"
                          onClick={() => void copyAnswer(m.id, answerText)}
                          aria-label={copiedId === m.id ? "تم نسخ الإجابة" : "نسخ الإجابة"}
                          title={copiedId === m.id ? "تم النسخ" : "نسخ الإجابة"}
                        >
                          {copiedId === m.id ? <Check /> : <Copy />}
                        </Button>
                        {m.id === messages[messages.length - 1]?.id && !requestError && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="size-9 text-muted-foreground"
                            disabled={busy}
                            onClick={() => void retryLastTurn()}
                            aria-label="إعادة توليد الإجابة"
                            title="إعادة توليد الإجابة"
                          >
                            <RotateCcw />
                          </Button>
                        )}
                      </div>
                    )}
                </div>
              </div>
            );
          })}

          {busy && (
            <div className="flex justify-start px-0.5 sm:px-1">
              <div
                role="status"
                aria-live="polite"
                className="w-full max-w-[34rem] rounded-2xl border border-primary/20 bg-card/75 p-3.5 shadow-lg shadow-primary/[0.05] backdrop-blur-sm sm:p-4"
              >
                <div className="flex items-center gap-2.5">
                  <span className="relative flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                    <BrainCircuit className="size-4 motion-safe:animate-pulse" />
                    <span className="absolute inset-0 rounded-xl border border-primary/30 motion-safe:animate-ping" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-foreground">{liveStage ?? "المحلل يعالج طلبك…"}</p>
                    <p className="mt-0.5 truncate text-[11px] text-muted-foreground">نعمل على إجابة دقيقة، لحظات فقط</p>
                  </div>
                  <span className="ms-auto flex shrink-0 gap-1" aria-hidden="true">
                    <span className="size-1.5 rounded-full bg-primary motion-safe:animate-bounce [animation-delay:-0.2s]" />
                    <span className="size-1.5 rounded-full bg-primary/70 motion-safe:animate-bounce [animation-delay:-0.1s]" />
                    <span className="size-1.5 rounded-full bg-primary/45 motion-safe:animate-bounce" />
                  </span>
                </div>
                <div className="mt-4 grid grid-cols-4 gap-1.5" aria-label="مراحل التحليل">
                  {ANALYSIS_STEPS.map((step, index) => {
                    const activeIndex = getAnalysisStepIndex(liveStage);
                    const completed = index < activeIndex;
                    const active = index === activeIndex;
                    return (
                      <div key={step.key} className="min-w-0">
                        <div className={`h-1 rounded-full transition-all duration-500 ${completed || active ? "bg-primary" : "bg-border/70"}`} />
                        <p className={`mt-1.5 truncate text-[10px] ${active ? "font-bold text-primary" : completed ? "text-foreground/70" : "text-muted-foreground/70"}`}>{step.label}</p>
                      </div>
                    );
                  })}
                </div>
                <p className="mt-2 truncate text-[10px] text-muted-foreground/80">{ANALYSIS_STEPS[getAnalysisStepIndex(liveStage)].detail}</p>
              </div>
            </div>
          )}

          {requestError && (
            <div
              role="alert"
              className="mx-auto flex w-full max-w-2xl flex-col gap-3 rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm"
            >
              <div className="flex items-start gap-2">
                <SearchCheck className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />
                <div>
                  <p className="font-semibold text-foreground">لم تكتمل الإجابة</p>
                  <p className="mt-1 text-muted-foreground">{requestError}</p>
                </div>
              </div>
              {retryQuestion && (
                <div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => void retryLastTurn()}
                  >
                    إعادة المحاولة
                  </Button>
                </div>
              )}
            </div>
          )}
        </div>
        <div ref={bottomRef} />
      </div>

      <div className="shrink-0 border-t border-border/60 bg-surface-1/95 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 shadow-[0_-12px_35px_hsl(var(--background)/0.18)] backdrop-blur-xl sm:px-5">
        {showLatest && (
          <div className="mb-2 flex justify-center">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={scrollToLatest}
              className="rounded-lg"
            >
              <ArrowDown className="size-3.5" /> أحدث الرسائل
            </Button>
          </div>
        )}
        <div className="mx-auto w-full max-w-3xl">
          <ChatComposer
            value={input}
            onChange={setInput}
            onSend={() => void send(input)}
            busy={busy}
            onStop={stopResponse}
          />
          <details className="group mt-2 rounded-xl border border-border/50 bg-background/35">
            <summary className="flex cursor-pointer select-none items-center justify-between gap-2 px-3 py-2 text-[11px] text-muted-foreground">
              <span>
                الخصوصية: {saveChat ? "المحادثة تُحفظ" : "بدون حفظ"} · AI السحابي{" "}
                {cloudAiConsent ? "مفعّل" : "مغلق"}
              </span>
              <span className="text-primary/80 group-open:hidden">تعديل</span>
              <span className="hidden text-primary/80 group-open:inline">إخفاء</span>
            </summary>
            <div className="space-y-2 px-2 pb-2">
              <PrivateChatToggle saving={saveChat} onChange={changeSaveChat} />
              <CloudAiConsentControl checked={cloudAiConsent} onChange={setCloudAiConsent} />
            </div>
          </details>
        </div>
      </div>
    </div>
  );
}
