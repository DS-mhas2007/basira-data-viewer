import { ThemeToggle } from "@/components/ThemeToggle";
import { AuthActions } from "@/components/AuthActions";
import { readGuideToolIntent } from "@/lib/guide-tools";
import { computeFindings, type Finding } from "@/lib/findings";
import { friendlyError } from "@/lib/friendly-error";
import { buildDatasetViewCacheKey } from "@/lib/dataset-view-key";
import { createFileRoute, Link } from "@tanstack/react-router";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  LayoutGrid,
  BellRing,
  ArrowLeft,
  Bot,
  Columns3,
  BookText,
  Database,
  FileText,
  HeartPulse,
  Home,
  LayoutTemplate,
  LayoutDashboard,
  Lightbulb,
  Pencil,
  SlidersHorizontal,
  Lock,
  Clapperboard,
  Rows3,
  Sparkles,
  Table2,
  UploadCloud,
  Wand2,
  Weight,
  X,
} from "@/components/icons";
import { setActiveBoardKey } from "@/lib/dashboard-board";
import { MizyaWorkspaceBar } from "@/components/MizyaWorkspaceBar";
import { MizyaSourcesPanel } from "@/components/MizyaSourcesPanel";
import {
  createDataSource,
  createProjectManifest,
  type MizyaProject,
  type DataSourceDescriptor,
} from "@/lib/mizya-project";
import { indexedDbProjectRepository } from "@/lib/mizya-project-repository";
import { saveProjectAndQueueSync } from "@/lib/mizya-sync-queue";
import { ensurePersonalWorkspace } from "@/lib/mizya-workspace";
import { FileDropzone } from "@/components/FileDropzone";
import { DiscoveryHome } from "@/components/discovery/DiscoveryHome";
import { BasiraLogo } from "@/components/BasiraLogo";
import { SpotlightTour } from "@/components/SpotlightTour";
import { ProcessingSteps, type Stage } from "@/components/ProcessingSteps";
import { DuckLoadStatus } from "@/components/DuckLoadStatus";
import { TableSkeleton } from "@/components/TableSkeleton";
import { StatsSkeleton } from "@/components/StatsSkeleton";
import { HealthScoreCard } from "@/components/HealthScoreCard";
import type { AgentOutcome } from "@/lib/agent";

// Serialize source-manifest appends so near-simultaneous uploads cannot overwrite
// each other's descriptors with stale IndexedDB snapshots.
let projectSourcePersistenceQueue: Promise<void> = Promise.resolve();
function enqueueProjectSourcePersistence<T>(operation: () => Promise<T>): Promise<T> {
  const result = projectSourcePersistenceQueue.then(operation, operation);
  projectSourcePersistenceQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

// تحميل كسول (lazy) للأقسام التي تظهر فقط بعد جهوزية البيانات.
// هذا يقلّل حجم الحزمة الأولية دون أي تغيير في السلوك أو الشكل.
const DataTable = lazy(() =>
  import("@/components/DataTable").then((m) => ({ default: m.DataTable })),
);
const CleaningPanel = lazy(() =>
  import("@/components/CleaningPanel").then((m) => ({ default: m.CleaningPanel })),
);
const PinnedInsightsList = lazy(() => import("@/components/PinnedInsightsList"));
const AgentPanel = lazy(() =>
  import("@/components/AgentPanel").then((m) => ({ default: m.AgentPanel })),
);
const TemplateGallery = lazy(() =>
  import("@/components/TemplateGallery").then((m) => ({ default: m.TemplateGallery })),
);
const DashboardPanel = lazy(() =>
  import("@/components/DashboardPanel").then((m) => ({ default: m.DashboardPanel })),
);
const WhatIfPanel = lazy(() =>
  import("@/components/WhatIfPanel").then((m) => ({ default: m.WhatIfPanel })),
);
const AlertsPanel = lazy(() =>
  import("@/components/AlertsPanel").then((m) => ({ default: m.AlertsPanel })),
);
const DashboardBuilder = lazy(() =>
  import("@/components/DashboardBuilder").then((m) => ({ default: m.DashboardBuilder })),
);
const ChartStudioModal = lazy(() =>
  import("@/components/ChartStudioModal").then((m) => ({ default: m.ChartStudioModal })),
);
import { ReportExportButton } from "@/components/ReportExportButton";
import { HealthSkeleton } from "@/components/HealthSkeleton";
import { TypeBadge } from "@/components/TypeBadge";
import { WorkspaceSidebar, type NavSection } from "@/components/WorkspaceSidebar";
import { PageHeader } from "@/components/shell/PageHeader";
import { EmptyState } from "@/components/shell/EmptyState";
import { MobileNav } from "@/components/shell/MobileNav";
import { MetricCard } from "@/components/MetricCard";
import { AskBasiraComposer } from "@/components/AskBasiraComposer";
import { buildSuggestionGroups } from "@/lib/question-suggestions";
import { FindingsPanel } from "@/components/discovery/FindingsPanel";
import { AskDataDrawer, AskDataFab } from "@/components/AskDataDrawer";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { formatBytes, validateFile, type ParsedFile } from "@/lib/parse-file";
import { parseFileOffMainThread as parseFile } from "@/lib/parse-file-client";
import { setLedgerFileBytes } from "@/lib/network-ledger";
import { DataDictionaryDialog } from "@/components/DataDictionaryDialog";
import { CommandPalette } from "@/components/CommandPalette";
import { AnomalyRadar } from "@/components/AnomalyRadar";
import { AuditSealBadge } from "@/components/AuditSeal";
import { VoiceSummaryButton } from "@/components/VoiceSummaryButton";
import { DataStory, buildStorySlides } from "@/components/DataStory";
import {
  computeAuditSeal,
  computeAuditSealIfCurrent,
  createIncompleteAuditSeal,
  isAuditSealSourceCurrent,
  type AuditSeal,
} from "@/lib/audit-seal";
import type { AnomalySignal } from "@/lib/anomaly-radar";
import { profileDataset, type DatasetProfile } from "@/lib/profile";
import { PlaybookPanel } from "@/components/PlaybookPanel";
import type { PlaybookResult } from "@/lib/playbooks";
import { ShareSummaryButton } from "@/components/ShareSummaryButton";
import { buildVoiceSummary } from "@/lib/voice-summary";
import { toast } from "sonner";
import {
  ACTIVE_RELATION_INVALIDATED_EVENT,
  duckdb,
  TABLE_NAME,
  type TableInfo,
} from "@/lib/duckdb-service";
import { computeHealthReport, type HealthReport } from "@/lib/data-health";
import { applySteps, getActiveCleanSteps, setActiveCleanSteps, type CleanStep } from "@/lib/cleaning";
import { computeTransformationFingerprint } from "@/lib/transformation-fingerprint";
import type { PinnedInsight } from "@/lib/report";
import { SessionMenu } from "@/components/SessionMenu";
import {
  clearProjectSession,
  clearProjectSourceFile,
  clearSession,
  downloadProject,
  loadProjectSession,
  loadProjectSourceFile,
  readProjectFile,
  saveProjectSession,
  saveProjectSourceFile,
  compareRestoredFingerprint,
  saveSession,
  type WorkspaceSession,
} from "@/lib/workspace-store";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "أداة تحليل Excel وCSV بالعربية | MIZYAi" },
      {
        name: "description",
        content:
          "افتح ملفات Excel وCSV بالعربية، وافحص جودتها ونظّفها واسأل عنها. التحليل الأساسي محلي، وميزات الذكاء الاصطناعي اختيارية وقد ترسل بيانات محدودة.",
      },
      { name: "keywords", content: "تحليل البيانات بالعربية, تحليل Excel, تحليل CSV, تنظيف البيانات, جودة البيانات, تحليل البيانات بالذكاء الاصطناعي" },
      { property: "og:title", content: "أداة تحليل Excel وCSV بالعربية | MIZYAi" },
      {
        property: "og:description",
        content: "افتح ملفات Excel وCSV بالعربية، وافحص جودتها ونظّفها واسأل عنها. التحليل الأساسي محلي، وميزات الذكاء الاصطناعي اختيارية وقد ترسل بيانات محدودة.",
      },
      { property: "og:type", content: "website" },
      { property: "og:locale", content: "ar" },
      { property: "og:url", content: "https://basira-data-viewer.lovable.app/" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: "أداة تحليل Excel وCSV بالعربية | MIZYAi" },
      {
        name: "twitter:description",
        content: "افتح ملفات Excel وCSV بالعربية، وافحص جودتها ونظّفها واسأل عنها. التحليل الأساسي محلي، وميزات الذكاء الاصطناعي اختيارية وقد ترسل بيانات محدودة.",
      },
    ],
    links: [{ rel: "canonical", href: "https://basira-data-viewer.lovable.app/" }],
    scripts: [
      {
        type: "application/ld+json",
        children: JSON.stringify({
          "@context": "https://schema.org",
          "@type": "WebApplication",
          "@id": "https://basira-data-viewer.lovable.app/#application",
          name: "MIZYAi",
          alternateName: "MIZYAi",
          url: "https://basira-data-viewer.lovable.app/",
          applicationCategory: "BusinessApplication",
          operatingSystem: "Web browser",
          inLanguage: "ar",
          isPartOf: { "@id": "https://basira-data-viewer.lovable.app/#website" },
          publisher: { "@id": "https://basira-data-viewer.lovable.app/#organization" },
          description:
            "تحليل ملفات Excel و CSV بالعربية داخل المتصفح مع فحص جودة البيانات والتنظيف وإجابات قابلة للمراجعة.",
          featureList: [
            "قراءة CSV و XLSX",
            "فحص جودة البيانات",
            "تنظيف البيانات",
            "أسئلة عربية وبطاقات دليل",
            "تصدير التقارير",
          ],
        }),
      },
    ],
  }),
  component: Index,
});

function GuideLinks({ links }: { links: Array<{ to: string; label: string }> }) {
  return (
    <nav aria-label="أدلة مرتبطة بهذه الأداة" className="flex flex-wrap gap-2">
      {links.map((item) => (
        <Link
          key={item.to}
          to={item.to as never}
          className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-border/60 bg-surface-1/70 px-2.5 py-1.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:text-primary"
        >
          <BookText className="size-3.5 shrink-0" strokeWidth={2} />
          {item.label}
        </Link>
      ))}
    </nav>
  );
}

function StatCard({ icon, label, value }: { icon: React.ReactNode; label: string; value: string }) {
  return (
    <div className="glass glass-hover flex items-center gap-3 rounded-2xl px-4 py-4 hover:-translate-y-0.5">
      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-primary/20 bg-primary/10 text-primary">
        {icon}
      </div>
      <div className="min-w-0 space-y-1">
        <p className="text-xs leading-none text-muted-foreground">{label}</p>
        <p dir="auto" className="truncate font-mono text-sm font-bold leading-none">
          {value}
        </p>
      </div>
    </div>
  );
}

/** يدمج الرؤى الجديدة دون تكرار نفس الدليل. */
function mergePinned(prev: PinnedInsight[], next: PinnedInsight[]): PinnedInsight[] {
  const seen = new Set(prev.map((p) => p.evidence.id));
  return [...prev, ...next.filter((p) => !seen.has(p.evidence.id))];
}

function Index() {
  // Capture guide deep-link intent before the upload flow can alter the URL.
  // The intent must survive file selection, parsing and workspace initialization.
  const [guideToolIntent] = useState(() =>
    typeof window === "undefined" ? null : readGuideToolIntent(window.location.search),
  );
  const [data, setData] = useState<ParsedFile | null>(null);
  const [activeMizyaProject, setActiveMizyaProject] = useState<MizyaProject | null>(null);
  const activeMizyaProjectRef = useRef<MizyaProject | null>(null);
  const [activeSourceAlias, setActiveSourceAlias] = useState<string | null>(null);
  const [sourcesRevision, setSourcesRevision] = useState(0);
  const [sheet, setSheet] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tableInfo, setTableInfo] = useState<TableInfo | null>(null);
  const [health, setHealth] = useState<HealthReport | null>(null);
  const [healthLoading, setHealthLoading] = useState(false);
  const healthRunRef = useRef(0);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [findingsLoading, setFindingsLoading] = useState(false);
  const [stage, setStage] = useState<Stage>("idle");
  const [cleanSteps, setCleanSteps] = useState<CleanStep[]>([]);
  const [pinned, setPinned] = useState<PinnedInsight[]>([]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [seal, setSeal] = useState<AuditSeal | null>(null);
  const [signals, setSignals] = useState<AnomalySignal[]>([]);
  const [profile, setProfile] = useState<DatasetProfile | null>(null);
  const [playbook, setPlaybook] = useState<PlaybookResult | null>(null);
  const [storyOpen, setStoryOpen] = useState(false);
  // الشريط الجانبي: أيقونات فقط على التابلت، مفتوح كاملاً على الديسكتوب (≥1024px).
  const [sidebarOpen, setSidebarOpen] = useState(true);

  useEffect(() => {
    const mql = window.matchMedia("(min-width: 1024px)");
    const sync = () => setSidebarOpen(mql.matches);
    sync();
    mql.addEventListener("change", sync);
    return () => mql.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    void duckdb.preload();
    // ⚠️ لا تستدعِ duckdb.dispose() هنا في cleanup.
    // هذا الـ effect يعمل mount/unmount مع كل تنقّل بين الصفحات (Routes)،
    // بما فيها الانتقال إلى /chat لفتح الوكيل الذكي — فكان يمسح قاعدة
    // DuckDB بالكامل (والملف المرفوع معها) قبل ما يوصل الوكيل يقرأها.
    // الآن dispose() تُستدعى فقط صراحةً داخل resetWorkspace() عند مسح
    // مساحة العمل فعلياً.
  }, []);

  // Each project owns its own local snapshot; bootstrap migrates the old Basira session.
  async function handleMizyaProjectChange(project: MizyaProject) {
    activeMizyaProjectRef.current = project;
    setActiveMizyaProject(project);
    setActiveSourceAlias(null);
    // Never leave tables from the previous project queryable in the new project context.
    setData(null);
    setSheet("");
    setTableInfo(null);
    setHealth(null);
    syncCleanSteps([]);
    setPinned([]);
    setSavedAt(null);
    setLoading(true);
    setStage("preparing");
    try {
      await duckdb.clearSources();
      const manifest = await indexedDbProjectRepository.getProject(project.id);
      const restored: Array<{ file: ParsedFile; sheetName: string; alias: string }> = [];
      const restoredSourceIds = new Set<string>();

      for (const source of manifest?.sources ?? []) {
        const file = await loadProjectSourceFile(project.id, source.id);
        if (!file) continue;

        // A source is complete only when every declared asset is restored.
        let sourceComplete = source.assets.length > 0;
        for (const asset of source.assets) {
          const sheetName = file.sheetNames.includes(asset.name)
            ? asset.name
            : file.sheetNames.includes(asset.id)
              ? asset.id
              : "";
          const sheetData = sheetName ? file.sheets[sheetName] : undefined;
          if (!sheetName || !sheetData || sheetData.columns.length === 0) {
            sourceComplete = false;
            continue;
          }

          const alias = `${source.id}__${sheetName}`;
          try {
            await duckdb.registerSheet(sheetData, alias, file.contentFingerprints?.[sheetName] ?? null);
            restored.push({ file, sheetName, alias });
          } catch {
            // Keep restoring other assets; report this source as incomplete below.
            sourceComplete = false;
          }
        }
        if (sourceComplete) restoredSourceIds.add(source.id);
      }

      const session = await loadProjectSession(project.id);
      if (session) {
        await restoreSession(session, "تم فتح المشروع واستعادة مصادره");
      } else if (restored[0]) {
        const first = restored[0];
        const info = await duckdb.activateSource(first.alias);
        await applySteps([]);
        setData(first.file);
        setSheet(first.sheetName);
        setTableInfo(info);
        setActiveSourceAlias(first.alias);
        void runHealth(info);
        toast.success("تم فتح المشروع", {
          description: `${restored.length} ورقة بيانات متاحة في DuckDB`,
        });
      }

      setSourcesRevision((revision) => revision + 1);
      const missingSourceCount = (manifest?.sources ?? []).filter(
        (source) => !restoredSourceIds.has(source.id),
      ).length;
      if (missingSourceCount > 0) {
        toast.warning("استعادة جزئية لمصادر المشروع", {
          description: `${missingSourceCount} من المصادر لم تُستعد محلياً. أعد رفع الملفات الناقصة لمتابعة التحليل الكامل.`,
        });
      }
    } catch (error) {
      setError("تعذّرت استعادة مصادر هذا المشروع. حاول إعادة تحميل الملفات.");
      toast.error("تعذّرت استعادة المشروع");
    } finally {
      setLoading(false);
      setStage("idle");
    }
  }

  async function registerSheet(parsed: ParsedFile, name: string) {
    const target = parsed.sheets[name];
    if (!target || target.columns.length === 0) {
      setTableInfo(null);
      return;
    }
    syncCleanSteps([]);
    // ✅ تمرير alias (اسم الورقة) يجعل loadTable يسلك مسار التسجيل الآمن
    // في duckdb-service.ts (الذي يستدعي registerSheet + setRelation)
    // بدل المسار القديم الذي يمسح كل registeredSources ويسجّلها تحت
    // alias ثابت اسمه "main" — وهذا ما كان يكسر البحث عن المصدر
    // بالـ alias الذي اختاره المستخدم عند الرفع.
    const info = await duckdb.loadTable(target, TABLE_NAME, name, parsed.contentFingerprints?.[name] ?? null);
    await applySteps([]);
    setActiveSourceAlias(name);
    setTableInfo(info);
    void runHealth(info);
  }

  /** فحص صحة البيانات عبر SQL على DuckDB (يعمل بعد ظهور الجدول). */
  async function runHealth(info: TableInfo) {
    const runId = ++healthRunRef.current;
    setHealth(null);
    setHealthLoading(true);
    try {
      const report = await computeHealthReport(info.schema, info.table);
      if (runId === healthRunRef.current) setHealth(report);
    } catch {
      if (runId === healthRunRef.current) setHealth(null);
    } finally {
      if (runId === healthRunRef.current) setHealthLoading(false);
    }
  }

  async function handleSheetChange(name: string) {
    if (!data) return;
    setSheet(name);
    setTableInfo(null);
    setHealth(null);
    syncCleanSteps([]);
    setPinned([]);
    setLoading(true);
    setError(null);
    setStage("preparing");
    try {
      await registerSheet(data, name);
    } catch {
      setError("تعذّر تحميل ورقة العمل داخل محرك DuckDB.");
    } finally {
      setLoading(false);
      setStage("idle");
    }
  }

  async function persistSourceInActiveProject(parsed: ParsedFile) {
    try {
      // Capture the destination at upload time; a later project switch must not
      // redirect an in-flight upload into another project.
      const project =
        activeMizyaProjectRef.current ??
        activeMizyaProject ??
        (await ensurePersonalWorkspace())[0] ??
        null;
      if (!project) return;

      await enqueueProjectSourcePersistence(async () => {
        // Read the latest manifest only after earlier queued writes have committed.
        const current = await indexedDbProjectRepository.getProject(project.id);
        if (!current) return;

        const source = createDataSource(project.id, {
          kind: parsed.fileName.toLowerCase().endsWith(".csv") ? "csv" : "xlsx",
          name: parsed.fileName,
          file: { fileName: parsed.fileName, fileSize: parsed.fileSize },
          assets: parsed.sheetNames.map((sheetName) => ({
            id: sheetName,
            name: sheetName,
            assetType: "sheet" as const,
            columns: parsed.sheets[sheetName]?.columns ?? [],
          })),
        });
        const sourceFileSaved = await saveProjectSourceFile(project.id, source.id, parsed);
        source.status = sourceFileSaved ? "ready" : "needs-relink";
        if (sourceFileSaved && activeMizyaProjectRef.current?.id === project.id) {
          // Register each sheet under a stable project/source alias. If the user
          // switches projects mid-upload, stop and remove any late registration.
          let registrationComplete = true;
          for (const sheetName of parsed.sheetNames) {
            if (activeMizyaProjectRef.current?.id !== project.id) {
              registrationComplete = false;
              break;
            }
            const sheetData = parsed.sheets[sheetName];
            if (sheetData?.columns.length) {
              const alias = `${source.id}__${sheetName}`;
              await duckdb.registerSheet(sheetData, alias, parsed.contentFingerprints?.[sheetName] ?? null);
              if (activeMizyaProjectRef.current?.id !== project.id) {
                await duckdb.dropSource(alias).catch(() => undefined);
                registrationComplete = false;
                break;
              }
            }
          }
          const firstSheet = parsed.sheetNames[0];
          const firstAlias = firstSheet ? `${source.id}__${firstSheet}` : "";
          if (
            registrationComplete &&
            firstAlias &&
            activeMizyaProjectRef.current?.id === project.id
          ) {
            // Remove the legacy sheet-name alias now that the stable alias exists.
            if (firstSheet) await duckdb.dropSource(firstSheet);
            const info = await duckdb.activateSource(firstAlias);
            setActiveSourceAlias(firstAlias);
            setTableInfo(info);
          } else {
            // A project transition won the race. Never leave this source registered
            // in the newly active workspace DuckDB session.
            for (const asset of source.assets) {
              await duckdb.dropSource(`${source.id}__${asset.name}`).catch(() => undefined);
            }
          }
        }
        const updatedProject = { ...current.project, updatedAt: Date.now() };
        const manifest = createProjectManifest(updatedProject, [...current.sources, source]);
        await saveProjectAndQueueSync(manifest);
        setSourcesRevision((revision) => revision + 1);
        if (activeMizyaProjectRef.current?.id === project.id) {
          activeMizyaProjectRef.current = manifest.project;
        }
        setActiveMizyaProject((active) => (active?.id === project.id ? manifest.project : active));
        if (!sourceFileSaved) {
          toast.warning("سُجّل مصدر البيانات، لكن تعذّر حفظ نسخته المحلية");
        }
      });
    } catch {
      toast.error("تم تحميل الملف، لكن تعذّر حفظ مصدره في سجل المشروع");
    }
  }

  async function handleFile(file: File) {
    const startedAt = typeof performance !== "undefined" ? performance.now() : 0;
    setError(null);
    const invalid = validateFile(file);
    if (invalid) {
      setError(invalid);
      toast.error("ملف غير مدعوم", { description: invalid });
      return;
    }
    setLoading(true);
    setStage("reading");
    setTableInfo(null);
    setHealth(null);
    syncCleanSteps([]);
    setPinned([]);
    try {
      const parsed = await parseFile(file);
      if (import.meta.env.DEV && startedAt > 0) {
        console.info("[perf] parse-file", {
          fileName: file.name,
          fileBytes: file.size,
          ms: Math.round(performance.now() - startedAt),
          sheets: parsed.sheetNames.length,
          rows: Object.values(parsed.sheets).reduce(
            (total, current) => total + current.rows.length,
            0,
          ),
        });
      }
      setStage("analyzing");
      const first = parsed.sheetNames[0] ?? "";
      setData(parsed);
      setSheet(first);
      if (!parsed.sheets[first] || parsed.sheets[first]!.columns.length === 0) {
        setError("تمت قراءة الملف لكنه لا يحتوي على بيانات قابلة للعرض.");
      } else {
        setStage("preparing");
        setLedgerFileBytes(parsed.fileSize);
        await registerSheet(parsed, first);
        await persistSourceInActiveProject(parsed);
        if (import.meta.env.DEV && startedAt > 0) {
          console.info("[perf] file-ready", {
            fileName: file.name,
            ms: Math.round(performance.now() - startedAt),
          });
        }
        applyGuideToolIntent();
        toast.success("ملفك جاهز — ابدأ بالاكتشاف", {
          description: `${parsed.fileName} · ${formatBytes(parsed.fileSize)}`,
        });
      }
    } catch (e) {
      setData(null);
      setTableInfo(null);
      setHealth(null);
      const raw = e instanceof Error ? e.message : "";
      const msg = raw
        ? raw.startsWith("تعذّر")
          ? raw
          : `فشلت قراءة الملف: ${raw}`
        : "فشلت قراءة الملف. تأكد أنه سليم وغير تالف ثم حاول مرة أخرى.";
      setError(msg);
      toast.error("تعذّرت قراءة الملف", { description: msg });
    } finally {
      setLoading(false);
      setStage("idle");
    }
  }

  const active = data && sheet ? data.sheets[sheet] : undefined;
  const dbColumns = tableInfo?.schema.map((c) => c.name) ?? [];

  const fetchRows = useCallback(
    (params: {
      offset: number;
      search?: string | undefined;
      sortCol?: string | undefined;
      sortDir?: "asc" | "desc";
      limit: number;
      signal?: AbortSignal | undefined;
    }) =>
      duckdb.fetchRows({
        columns: dbColumns,
        search: params.search ?? "",
        sortColumn: params.sortCol ?? null,
        sortDir: params.sortDir ?? "asc",
        limit: params.limit,
        offset: params.offset,
        signal: params.signal,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tableInfo],
  );

  const countRows = useCallback(
    (search: string, signal?: AbortSignal) =>
      duckdb.countRows(dbColumns, search, undefined, signal),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tableInfo],
  );

  /** Keep React state and the cleaning engine mirror in sync synchronously. */
  const syncCleanSteps = useCallback((steps: CleanStep[]) => {
    setCleanSteps(steps);
    setActiveCleanSteps(steps);
  }, []);

  /** بعد أي عملية تنظيف: حدّث الجدول وأعد حساب صحة البيانات. */
  useEffect(() => {
    const onPin = (e: Event) => {
      const pinned = (e as CustomEvent<{ pinned?: PinnedInsight }>).detail?.pinned;
      if (pinned) setPinned((prev) => mergePinned(prev, [pinned]));
    };
    window.addEventListener("basira:pin-insight", onPin);
    return () => window.removeEventListener("basira:pin-insight", onPin);
  }, []);

  const handleCleaned = useCallback((info: TableInfo) => {
    setTableInfo(info);
    void runHealth(info);
    // يخبر محادثة الوكيل لتحدّث سياق البيانات (عدد الصفوف والتلميحات).
    window.dispatchEvent(new CustomEvent("basira:data-changed"));
  }, []);

  // مزامنة خطوات التنظيف مع الوكيل، وتبنّي ما يطبّقه الوكيل من تنظيف.
  useEffect(() => {
    setActiveCleanSteps(cleanSteps);
  }, [cleanSteps]);

  useEffect(() => {
    const onSteps = (event: Event) => {
      const detail = (event as CustomEvent<{ steps: CleanStep[]; info: TableInfo }>).detail;
      if (!detail) return;
      syncCleanSteps(detail.steps);
      handleCleaned(detail.info);
    };
    window.addEventListener("basira:clean-steps-changed", onSteps);
    return () => window.removeEventListener("basira:clean-steps-changed", onSteps);
  }, [handleCleaned]);

  /** يزامن نتائج الوكيل مع بقية أقسام مساحة العمل. */
  const handleAgentOutcome = useCallback((o: AgentOutcome) => {
    setTableInfo(o.tableInfo);
    syncCleanSteps(o.cleanSteps);
    setHealth(o.health);
    setSignals(o.signals);
    if (o.playbook) setPlaybook(o.playbook);
    if (o.insights.length > 0) setPinned((prev) => mergePinned(prev, o.insights));
  }, []);

  const hasCleanableIssues =
    !!health &&
    (health.duplicateRows > 0 || health.missingCells > 0 || health.mismatchedColumns > 0);

  const ready = !!tableInfo && tableInfo.schema.length > 0 && !loading;
  const sourceKey = data ? `${data.fileName}:${sheet}:${cleanSteps.length}` : "";
  const parsedSourceFingerprint = data?.contentFingerprints?.[sheet] ?? null;
  const currentSeal = seal &&
    seal.fileName === data?.fileName &&
    seal.relationRevision === duckdb.getActiveRelationRevision() &&
    (
      (seal.status === "incomplete" && !seal.source.fingerprint && !seal.output) ||
      (!loading &&
        seal.source.alias === activeSourceAlias &&
        seal.source.fingerprint === parsedSourceFingerprint)
    )
    ? seal
    : null;

  useEffect(() => {
    const invalidateSeal = () => {
      setSeal(createIncompleteAuditSeal({
        fileName: data?.fileName ?? "",
        source: null,
        sourceFingerprint: null,
        steps: [],
        reason: "تغيّرت العلاقة النشطة؛ أُبطلت بصمة الناتج السابقة حتى اكتمال إعادة الحساب.",
        relationRevision: duckdb.getActiveRelationRevision(),
      }));
    };
    window.addEventListener(ACTIVE_RELATION_INVALIDATED_EVENT, invalidateSeal);
    return () => window.removeEventListener(ACTIVE_RELATION_INVALIDATED_EVENT, invalidateSeal);
  }, [data?.fileName]);

  // Build a client-side consistency record from one stable source/recipe/output snapshot.
  useEffect(() => {
    if (!data || !active) {
      setSeal(null);
      return;
    }
    let alive = true;
    const sourceFingerprint = data.contentFingerprints?.[sheet] ?? null;
    const sourceAtStart = duckdb.getActiveSourceIdentity();
    const relationRevisionAtStart = duckdb.getActiveRelationRevision();
    const stepsAtStart = getActiveCleanSteps().map((step) => structuredClone(step));
    const fileName = data.fileName;
    const capturedSnapshotIsCurrent = () => {
      const currentSource = duckdb.getActiveSourceIdentity();
      const sourceUnchanged = sourceAtStart
        ? isAuditSealSourceCurrent(sourceAtStart, currentSource)
        : currentSource === null;
      return sourceUnchanged && duckdb.getActiveRelationRevision() === relationRevisionAtStart;
    };
    const publishIncomplete = (reason: string, preserveSnapshot = capturedSnapshotIsCurrent()) => {
      if (!alive) return;
      setSeal(createIncompleteAuditSeal({
        fileName,
        source: preserveSnapshot ? sourceAtStart : null,
        sourceFingerprint: preserveSnapshot ? sourceFingerprint : null,
        steps: preserveSnapshot ? stepsAtStart : [],
        reason,
        relationRevision: preserveSnapshot
          ? relationRevisionAtStart
          : duckdb.getActiveRelationRevision(),
      }));
    };

    publishIncomplete(
      loading
        ? "توجد عملية تحميل أو تبديل مصدر جارية؛ لن تُعرض بصمات اللقطة السابقة على أنها حالية."
        : "جارٍ حساب بصمات المصدر والتحويل والناتج المحلي.",
      !loading,
    );

    if (loading) {
      return () => { alive = false; };
    }

    if (!tableInfo) {
      publishIncomplete("لا تتوفر علاقة DuckDB نشطة لحساب هوية الناتج.");
      return () => { alive = false; };
    }

    void (async () => {
      try {
        const output = await duckdb.computeOutputSnapshot();
        if (!alive) return;
        if (!capturedSnapshotIsCurrent() || duckdb.getActiveRelationRevision() !== output.relationRevision ||
            (sourceAtStart && output.relationRevision !== sourceAtStart.relationRevision)) {
          publishIncomplete("تغيّر المصدر أو العلاقة النشطة أثناء حساب البصمات؛ أُهملت النتيجة القديمة.", false);
          return;
        }

        const sealSnapshot = await computeAuditSealIfCurrent(
          {
            fileName,
            source: sourceAtStart,
            sourceFingerprint,
            steps: stepsAtStart,
            output,
            relationRevision: relationRevisionAtStart,
          },
          () => {
            return capturedSnapshotIsCurrent() &&
              duckdb.getActiveRelationRevision() === output.relationRevision;
          },
        );
        if (!alive) return;
        if (!sealSnapshot) {
          publishIncomplete("تغيّر المصدر أو العلاقة أثناء إعداد سجل الناتج؛ أُهملت النتيجة القديمة.", false);
          return;
        }

        let recipeUnchanged = true;
        if (sourceAtStart && sealSnapshot.transformation.fingerprint) {
          try {
            const currentRecipe = await computeTransformationFingerprint(
              sourceAtStart.contentFingerprint,
              getActiveCleanSteps(),
            );
            recipeUnchanged = currentRecipe === sealSnapshot.transformation.fingerprint;
          } catch {
            recipeUnchanged = false;
          }
        }
        if (!alive) return;
        if (!capturedSnapshotIsCurrent() || !recipeUnchanged ||
            duckdb.getActiveRelationRevision() !== output.relationRevision) {
          publishIncomplete("تغيّر المصدر أو وصف التحويل أثناء إعداد سجل الناتج؛ أُهملت النتيجة القديمة.", false);
          return;
        }
        setSeal(sealSnapshot);
      } catch (error) {
        const reason = `تعذّر حساب بصمة الناتج المحلي: ${error instanceof Error ? error.message : "خطأ غير معروف"}`;
        if (!capturedSnapshotIsCurrent()) {
          publishIncomplete(reason, false);
          return;
        }
        try {
          const incomplete = await computeAuditSeal({
            fileName,
            source: sourceAtStart,
            sourceFingerprint,
            steps: stepsAtStart,
            output: null,
            relationRevision: relationRevisionAtStart,
          });
          if (!alive) return;
          if (!capturedSnapshotIsCurrent()) {
            publishIncomplete(reason, false);
            return;
          }
          if (sourceAtStart && incomplete.transformation.fingerprint) {
            const currentRecipe = await computeTransformationFingerprint(
              sourceAtStart.contentFingerprint,
              getActiveCleanSteps(),
            ).catch(() => null);
            if (!alive) return;
            if (currentRecipe !== incomplete.transformation.fingerprint) {
              publishIncomplete(reason, false);
              return;
            }
          }
          setSeal({ ...incomplete, issues: [...incomplete.issues, reason] });
        } catch {
          publishIncomplete(reason);
        }
      }
    })();

    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.fileName, data?.contentFingerprints, active, sheet, activeSourceAlias, cleanSteps, tableInfo, loading]);

  // اكتشافات عربية محسوبة محلياً (بلا ذكاء اصطناعي)
  useEffect(() => {
    if (!tableInfo) {
      setFindings([]);
      return;
    }
    let alive = true;
    setFindingsLoading(true);
    void computeFindings(tableInfo)
      .then((f) => alive && setFindings(f))
      .catch(() => alive && setFindings([]))
      .finally(() => alive && setFindingsLoading(false));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableInfo?.table, sourceKey]);

  // توصيف مختصر يغذّي قصة البيانات والموجز الصوتي
  useEffect(() => {
    if (!tableInfo) {
      setProfile(null);
      return;
    }
    let alive = true;
    void profileDataset(tableInfo)
      .then((p) => alive && setProfile(p))
      .catch(() => alive && setProfile(null));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tableInfo?.table, sourceKey]);

  const voiceText = useMemo(
    () =>
      buildVoiceSummary({
        fileName: data?.fileName ?? "",
        health,
        profile,
        signals,
        insights: pinned.map((p) => p.evidence.title),
      }),
    [data?.fileName, health, profile, signals, pinned],
  );

  const storySlides = useMemo(
    () =>
      buildStorySlides({
        fileName: data?.fileName ?? "",
        health,
        profile,
        signals,
        insights: pinned.map((p) => p.evidence.title),
      }),
    [data?.fileName, health, profile, signals, pinned],
  );

  const [askOpen, setAskOpen] = useState(false);
  const [studioOpen, setStudioOpen] = useState(false);
  const [activeSection, setActiveSection] = useState("home");

  /** يفتح القسم الذي أوصى به الدليل بعد نجاح استيراد الملف. */
  function applyGuideToolIntent() {
    const intent = guideToolIntent;
    if (!intent) return;

    if (intent.tool === "ask") {
      setAskSeed(
        intent.prompt ?? "حلّل بياناتي بالعربية، واقترح أسئلة مفيدة يمكن الإجابة عنها من الملف.",
      );
      setAskOpen(true);
      return;
    }

    setActiveSection(intent.tool);
  }
  async function handleActivateProjectSource(source: DataSourceDescriptor, assetName: string) {
    const project = activeMizyaProjectRef.current;
    if (!project || source.projectId !== project.id) return;
    const parsed = await loadProjectSourceFile(project.id, source.id);
    const sheetName = parsed?.sheetNames.includes(assetName)
      ? assetName
      : parsed?.sheetNames.includes(
            source.assets.find((asset) => asset.name === assetName)?.id ?? "",
          )
        ? source.assets.find((asset) => asset.name === assetName)!.id
        : "";
    const sheetData = parsed && sheetName ? parsed.sheets[sheetName] : undefined;
    if (!parsed || !sheetData) {
      toast.warning("نسخة هذا المصدر غير متاحة محلياً", {
        description: "أعد رفع الملف لاستعادة بياناته.",
      });
      return;
    }

    setLoading(true);
    setError(null);
    setStage("preparing");
    try {
      const alias = `${source.id}__${sheetName}`;
      let info: TableInfo;
      try {
        info = await duckdb.activateSource(alias);
      } catch {
        await duckdb.registerSheet(sheetData, alias, parsed.contentFingerprints?.[sheetName] ?? null);
        info = await duckdb.activateSource(alias);
      }
      await applySteps([]);
      setData(parsed);
      setSheet(sheetName);
      setTableInfo(info);
      setActiveSourceAlias(alias);
      syncCleanSteps([]);
      setPinned([]);
      setHealth(null);
      setActiveSection("data");
      void runHealth(info);
    } catch {
      setError("تعذّر تفعيل ورقة البيانات داخل DuckDB.");
      toast.error("تعذّر تفعيل المصدر");
    } finally {
      setLoading(false);
      setStage("idle");
    }
  }

  async function handleDeleteProjectSource(source: DataSourceDescriptor) {
    const project = activeMizyaProjectRef.current;
    if (!project || source.projectId !== project.id) return;

    await enqueueProjectSourcePersistence(async () => {
      const current = await indexedDbProjectRepository.getProject(project.id);
      if (!current || !current.sources.some((item) => item.id === source.id)) return;

      const payload = await loadProjectSourceFile(project.id, source.id);
      const deletingActiveSource =
        activeSourceAlias?.startsWith(`${source.id}__`) ||
        (data?.fileName === source.file?.fileName &&
          source.assets.some((asset) => asset.name === sheet));
      try {
        // Remove all in-memory aliases before committing the metadata deletion.
        if (deletingActiveSource && !activeSourceAlias?.startsWith(`${source.id}__`) && sheet) {
          await duckdb.dropSource(sheet);
        }
        for (const asset of source.assets) {
          await duckdb.dropSource(`${source.id}__${asset.name}`);
        }

        const payloadCleared = await clearProjectSourceFile(project.id, source.id);
        if (!payloadCleared) throw new Error("source-payload-cleanup-failed");
        const remaining = current.sources.filter((item) => item.id !== source.id);
        const updatedProject = { ...current.project, updatedAt: Date.now() };
        const updatedManifest = createProjectManifest(updatedProject, remaining);
        await saveProjectAndQueueSync(updatedManifest);
        activeMizyaProjectRef.current = updatedManifest.project;
        setActiveMizyaProject(updatedManifest.project);
      } catch (error) {
        // Roll back local bytes and DuckDB registrations if either deletion step fails.
        if (payload) {
          const restored = await saveProjectSourceFile(project.id, source.id, payload);
          if (restored) {
            for (const asset of source.assets) {
              const restoredSheet = payload.sheets[asset.name] ?? payload.sheets[asset.id];
              if (restoredSheet?.columns.length) {
                await duckdb
                  .registerSheet(restoredSheet, `${source.id}__${asset.name}`, payload.contentFingerprints?.[asset.name] ?? payload.contentFingerprints?.[asset.id] ?? null)
                  .catch(() => undefined);
              }
            }
            if (deletingActiveSource) {
              const activeAsset =
                source.assets.find((asset) => asset.name === sheet) ?? source.assets[0];
              if (activeAsset) {
                const alias = `${source.id}__${activeAsset.name}`;
                await duckdb
                  .activateSource(alias)
                  .then((info) => {
                    setActiveSourceAlias(alias);
                    setTableInfo(info);
                  })
                  .catch(() => undefined);
              }
            }
          }
        }
        throw error;
      }

      if (deletingActiveSource) {
        await clearProjectSession(project.id);
        setActiveSourceAlias(null);
        const updated = await indexedDbProjectRepository.getProject(project.id);
        const next = updated?.sources.find((item) => item.status === "ready");
        const nextAsset = next?.assets[0];
        if (next && nextAsset) {
          const nextPayload = await loadProjectSourceFile(project.id, next.id);
          if (nextPayload) {
            const nextSheetName = nextPayload.sheetNames.includes(nextAsset.name)
              ? nextAsset.name
              : (nextPayload.sheetNames[0] ?? "");
            if (nextSheetName) {
              const alias = `${next.id}__${nextSheetName}`;
              let info: TableInfo;
              try {
                info = await duckdb.activateSource(alias);
              } catch {
                const nextSheetData = nextPayload.sheets[nextSheetName];
                if (!nextSheetData) throw new Error("next-source-sheet-missing");
                await duckdb.registerSheet(nextSheetData, alias, nextPayload.contentFingerprints?.[nextSheetName] ?? null);
                info = await duckdb.activateSource(alias);
              }
              setData(nextPayload);
              setSheet(nextSheetName);
              setTableInfo(info);
              setActiveSourceAlias(alias);
              void runHealth(info);
            } else {
              setData(null);
              setSheet("");
              setTableInfo(null);
            }
          } else {
            setData(null);
            setSheet("");
            setTableInfo(null);
          }
        } else {
          setData(null);
          setSheet("");
          setTableInfo(null);
          setHealth(null);
        }
      }
      setSourcesRevision((revision) => revision + 1);
      toast.success("حُذف المصدر وأُزيلت بياناته المحلية");
    });
  }

  const [askSeed, setAskSeed] = useState<string | undefined>(undefined);
  const contentRef = useRef<HTMLDivElement>(null);

  const sections = useMemo<NavSection[]>(
    () => [
      { id: "home", label: "الرئيسية", icon: Home, enabled: true, group: "main" },
      {
        id: "data",
        label: "البيانات",
        icon: Database,
        enabled: true,
        group: "main",
        hint: ready ? `${tableInfo!.schema.length}` : undefined,
      },
      {
        id: "quality",
        label: "جودة البيانات",
        icon: HeartPulse,
        enabled: !!health,
        group: "main",
        hint: health ? `${health.score}` : undefined,
      },
      { id: "analysis", label: "التحليل", icon: LayoutDashboard, enabled: ready, group: "main" },
      { id: "ask", label: "اسأل MIZYAi", icon: Sparkles, enabled: ready, group: "main" },
      {
        id: "insights",
        label: "الرؤى",
        icon: Lightbulb,
        enabled: ready,
        group: "main",
        hint: pinned.length ? `${pinned.length}` : undefined,
      },
      { id: "whatif", label: "ماذا لو؟", icon: SlidersHorizontal, enabled: ready, group: "main" },
      { id: "reports", label: "التقارير", icon: FileText, enabled: ready, group: "main" },
      { id: "board", label: "لوحة القيادة", icon: LayoutGrid, enabled: ready, group: "tools" },
      { id: "alerts", label: "التنبيهات", icon: BellRing, enabled: ready, group: "tools" },
      {
        id: "templates",
        label: "مكتبة القوالب",
        icon: LayoutTemplate,
        enabled: ready,
        group: "tools",
      },
    ],
    [health, ready, tableInfo, pinned.length],
  );

  useEffect(() => {
    setActiveBoardKey(data ? `${data.fileName}:${sheet}` : null);
  }, [data, sheet]);

  /** تنقّل بين صفحات مساحة العمل (بدل التمرير الطويل). */
  function navigate(id: string) {
    if (id === "ask") {
      setAskSeed(undefined);
      setAskOpen(true);
      return;
    }
    setActiveSection(id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /** فتح لوحة "اسأل MIZYAi" بسؤال جاهز من المُلحِّن. */
  function askBasira(question: string) {
    setAskSeed(question);
    setAskOpen(true);
  }

  /** أربعة أسئلة مقترحة مبنية على أعمدة الملف الحالي. */
  const askSuggestions = useMemo(
    () =>
      tableInfo
        ? buildSuggestionGroups(tableInfo)
            .flatMap((g) => g.questions)
            .slice(0, 4)
        : [],
    [tableInfo],
  );

  /** إعادة مساحة العمل لحالتها الأولى (رفع ملف آخر). */
  function resetWorkspace() {
    setData(null);
    setSheet("");
    setTableInfo(null);
    setHealth(null);
    syncCleanSteps([]);
    setPinned([]);
    setError(null);
    setActiveSection("upload");
    void clearSession();
    // ✅ ننهي اتصال DuckDB هنا فقط، عند مسح صريح لمساحة العمل من قِبل
    // المستخدم — وليس عند كل خروج من الصفحة كما كان سابقاً.
    void duckdb.dispose();
    setSavedAt(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
    toast("تم مسح مساحة العمل", { description: "يمكنك البدء بملف جديد متى شئت." });
  }

  /** استعادة جلسة كاملة: إعادة تحميل الورقة في DuckDB ثم إعادة تطبيق خطوات التنظيف. */
  async function restoreSession(session: WorkspaceSession, label = "تمت استعادة الجلسة") {
    setError(null);
    setLoading(true);
    setStage("preparing");
    try {
      const target = session.file.sheets[session.sheet];
      if (!target || target.columns.length === 0) throw new Error("empty");
      setData(session.file);
      setSheet(session.sheet);
      // ✅ نفس تصحيح registerSheet: تمرير alias يمنع مسح registeredSources.
      let info = await duckdb.loadTable(target, TABLE_NAME, session.sheet, session.file.contentFingerprints?.[session.sheet] ?? null);
      setActiveSourceAlias(session.sheet);
      info = await applySteps(session.cleanSteps);
      syncCleanSteps(session.cleanSteps);
      setPinned(session.pinned);
      setTableInfo(info);
      void runHealth(info);
      if (session.pinned.length > 0) {
        const restoredFp = await duckdb.computeOutputFingerprint().catch(() => null);
        if (compareRestoredFingerprint(session.outputFingerprint, restoredFp) === "mismatch") {
          toast.warning("البيانات بعد الاستعادة تختلف عن وقت الحفظ", {
            description: "قد لا تطابق الاستنتاجات المثبّتة البيانات الحالية؛ أعد تشغيلها قبل الاعتماد عليها.",
            duration: 12000,
          });
        }
      }
      setSavedAt(session.savedAt);
      toast.success(label, {
        description: `${session.file.fileName} · ${session.cleanSteps.length} خطوة تنظيف · ${session.pinned.length} استنتاج`,
      });
    } catch {
      setError("تعذّرت استعادة الجلسة السابقة. جرّب رفع الملف من جديد.");
      toast.error("تعذّرت الاستعادة");
    } finally {
      setLoading(false);
      setStage("idle");
    }
  }

  /** فتح ملف مشروع .basira من القرص. */
  async function openProjectFile(file: File) {
    try {
      const session = await readProjectFile(file);
      await restoreSession(session, "تم فتح المشروع");
    } catch (e) {
      const msg = friendlyError(e, "تعذّر فتح ملف المشروع.");
      setError(msg);
      toast.error("تعذّر فتح المشروع", { description: msg });
    }
  }

  /** حفظ تلقائي للجلسة داخل IndexedDB بعد كل تغيير جوهري. */
  useEffect(() => {
    if (!data || !sheet || !tableInfo) return;
    setSaving(true);
    let cancelled = false;
    const id = setTimeout(async () => {
      const outputFingerprint = await duckdb.computeOutputFingerprint().catch(() => null);
      if (cancelled) return;
      const snapshot = {
        file: data,
        sheet,
        cleanSteps,
        pinned,
        ...(outputFingerprint ? { outputFingerprint } : {}),
      };
      void Promise.all([
        saveSession(snapshot),
        activeMizyaProject
          ? saveProjectSession(activeMizyaProject.id, snapshot)
          : Promise.resolve(false),
      ]).then(([legacySaved, projectSaved]) => {
        setSaving(false);
        if (legacySaved || projectSaved) setSavedAt(Date.now());
      });
    }, 900);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [data, sheet, tableInfo, cleanSteps, pinned, activeMizyaProject]);

  return (
    <SidebarProvider
      open={sidebarOpen}
      onOpenChange={setSidebarOpen}
      style={
        {
          "--sidebar-width": "16.25rem",
          "--sidebar-width-icon": "4.5rem",
        } as React.CSSProperties
      }
    >
      <div className="basira-app-shell relative flex min-h-screen w-full bg-background [@supports(height:100dvh)]:min-h-[100dvh]">
        <SpotlightTour />

        <DataStory
          open={storyOpen}
          onOpenChange={setStoryOpen}
          slides={storySlides}
          fileName={data?.fileName ?? "MIZYAi"}
          seal={currentSeal}
          voiceText={voiceText}
        />

        <CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          sections={sections}
          onNavigate={navigate}
          onAsk={() => setAskOpen(true)}
          onScrollTop={() => window.scrollTo({ top: 0, behavior: "smooth" })}
          onReset={resetWorkspace}
          canReset={!!data}
        />

        <WorkspaceSidebar
          sections={sections}
          activeId={activeSection}
          onNavigate={navigate}
          fileName={data?.fileName}
          rowCount={tableInfo?.rowCount ?? 0}
          columnCount={tableInfo?.schema.length ?? 0}
        />

        <SidebarInset className="relative min-w-0 bg-transparent">
          <div className="basira-workspace-bar-wrap w-full min-w-0 px-3 pt-3">
            <MizyaWorkspaceBar
              sourceCount={activeMizyaProject?.sourceIds.length}
              datasetAlias={activeSourceAlias}
              schema={tableInfo ? { columns: tableInfo.schema } : null}
              contentFingerprint={data?.contentFingerprints?.[sheet] ?? currentSeal?.source.fingerprint ?? null}
              disabled={loading || askOpen}
              onProjectChange={(project) => void handleMizyaProjectChange(project)}
            />
          </div>
          <header className="basira-topbar sticky top-0 z-20 border-b border-border/70 bg-background/90 backdrop-blur-xl">
            <div className="basira-topbar__inner flex h-16 items-center gap-3 px-4 sm:px-6">
              <SidebarTrigger className="size-9 rounded-xl" />
              <BasiraLogo className="hidden h-8 w-auto shrink-0 sm:block" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-display text-sm font-bold leading-tight">
                  {data?.fileName ?? "MIZYAi"}
                </p>
                <p className="truncate text-[11px] leading-tight text-muted-foreground">
                  {ready
                    ? `${(tableInfo?.rowCount ?? 0).toLocaleString("en-US")} صف · ${tableInfo?.schema.length} عمود`
                    : "ارفع ملف CSV أو XLSX للبدء"}
                </p>
              </div>
              {/* مؤشر حالة محرك DuckDB */}
              <span
                className="glass-pill hidden font-medium text-muted-foreground md:inline-flex"
                title="حالة محرك التحليل"
              >
                <span
                  className={
                    ready
                      ? "size-1.5 rounded-full bg-primary pulse-dot"
                      : "size-1.5 rounded-full bg-accent pulse-dot"
                  }
                />
                <span dir="ltr" className="font-mono text-[11px]">
                  DuckDB
                </span>
                <span className="text-[11px]">{ready ? "جاهز" : "بانتظار ملف"}</span>
              </span>
              <ThemeToggle />
              <AuthActions className="basira-topbar__auth" />
              <Link
                to="/guide"
                aria-label="مكتبة الأدلة والشروحات"
                title="مكتبة الأدلة والشروحات"
                className="basira-topbar-guide inline-flex size-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-primary/25 bg-primary/[0.06] text-primary transition-colors hover:bg-primary/10 sm:w-auto sm:px-3"
              >
                <BookText className="size-4" strokeWidth={2} />
                <span className="hidden text-xs font-semibold sm:inline">الأدلة</span>
              </Link>
              {ready && (
                <span className="basira-topbar-story">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setStoryOpen(true)}
                  className="clay-press hidden rounded-xl border-primary/25 bg-primary/[0.06] text-primary sm:flex"
                >
                  <Clapperboard className="size-4" strokeWidth={2.25} />
                  <span className="hidden text-xs font-semibold lg:inline">قصة البيانات</span>
                </Button>
                </span>
              )}
              <span className="basira-topbar-session"><SessionMenu
                hasData={!!data && !!tableInfo}
                savedAt={savedAt}
                saving={saving}
                onSaveProject={() => {
                  if (!data) return;
                  downloadProject({ file: data, sheet, cleanSteps, pinned });
                  toast.success("تم حفظ ملف المشروع", {
                    description: "يمكنك فتحه لاحقاً لاستكمال التحليل.",
                  });
                }}
                onOpenProject={(f) => void openProjectFile(f)}
                onClearSession={() => {
                  void clearSession();
                  setSavedAt(null);
                  toast("تم مسح الجلسة المحفوظة");
                }}
              /></span>
              <span className="basira-topbar-report"><ReportExportButton
                ready={ready && !healthLoading}
                fileName={data?.fileName ?? "بيانات"}
                health={health}
                rowCount={tableInfo?.rowCount ?? 0}
                columnCount={tableInfo?.schema.length ?? 0}
                cleanSteps={cleanSteps}
                insights={pinned}
                tableInfo={tableInfo}
                sample={active?.rows.slice(0, 8) ?? []}
                seal={currentSeal}
                htmlContext={{ signals, playbook, seal: currentSeal }}
              /></span>
            </div>
          </header>

          <div
            ref={contentRef}
            className="basira-workspace-content mx-auto w-full max-w-[1360px] space-y-7 px-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] pt-6 sm:px-6 md:pb-12 lg:px-8"
          >
            {error && (
              <div
                role="alert"
                className="rise-in flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-3 text-destructive"
              >
                <AlertCircle className="mt-0.5 size-5 shrink-0" strokeWidth={2} />
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-sm font-semibold">تعذّر تنفيذ هذه العملية.</p>
                  <details>
                    <summary className="cursor-pointer text-xs opacity-80">
                      عرض التفاصيل التقنية
                    </summary>
                    <p className="mt-1 text-xs leading-relaxed opacity-90">{error}</p>
                  </details>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="إغلاق التنبيه"
                  className="size-6 shrink-0 text-destructive"
                  onClick={() => setError(null)}
                >
                  <X className="size-4" />
                </Button>
              </div>
            )}

            {loading && (
              <section className="space-y-6">
                <DuckLoadStatus />
                <StatsSkeleton />
                <HealthSkeleton />
                <TableSkeleton />
              </section>
            )}

            {!data && !loading && activeMizyaProject && (
              <div className="mb-6">
                <MizyaSourcesPanel
                  hideWhenEmpty
                  projectId={activeMizyaProject.id}
                  disabled={loading || askOpen}
                  activeAlias={activeSourceAlias ?? ""}
                  refreshKey={sourcesRevision}
                  onActivate={(source, assetName) =>
                    void handleActivateProjectSource(source, assetName)
                  }
                  onDelete={handleDeleteProjectSource}
                />
              </div>
            )}

            {!data && !loading && (
              <DiscoveryHome
                onFile={handleFile}
                loading={loading}
                stage={stage}
                hasData={false}
                health={null}
                insights={[]}
                onNavigate={navigate}
                onAsk={() => navigate("ask")}
              />
            )}

            {/* ───────── مساحة العمل بعد تحميل البيانات ───────── */}
            {data && active && !loading && (
              <div key={activeSection} className="mz-stagger space-y-7">
                {activeSection === "home" && (
                  <DiscoveryHome
                    onFile={handleFile}
                    loading={loading}
                    stage={stage}
                    hasData={!!data}
                    fileName={data.fileName}
                    rowCount={tableInfo?.rowCount ?? active.rows.length}
                    columnCount={tableInfo?.schema.length ?? active.columns.length}
                    health={health}
                    healthLoading={healthLoading}
                    insights={pinned}
                    findings={findings}
                    findingsLoading={findingsLoading}
                    onNavigate={navigate}
                    onAsk={() => navigate("ask")}
                  />
                )}

                {activeSection === "data" && (
                  <>
                    {activeMizyaProject && (
                      <MizyaSourcesPanel
                        projectId={activeMizyaProject.id}
                        disabled={loading || askOpen}
                        activeAlias={activeSourceAlias ?? undefined}
                        refreshKey={sourcesRevision}
                        onActivate={(source, assetName) =>
                          void handleActivateProjectSource(source, assetName)
                        }
                        onDelete={handleDeleteProjectSource}
                      />
                    )}
                    <PageHeader
                      icon={<Database className="size-5" strokeWidth={2} />}
                      title="البيانات"
                      subtitle={`${data.fileName} · ${formatBytes(data.fileSize)} · ${(tableInfo?.rowCount ?? active.rows.length).toLocaleString("en-US")} صف`}
                      actions={
                        <div className="flex flex-wrap items-center gap-2">
                          {health && tableInfo && (
                            <DataDictionaryDialog
                              health={health}
                              table={tableInfo.table}
                              fileName={data.fileName}
                            >
                              <Button variant="secondary" className="rounded-xl">
                                <BookText className="size-4" /> قاموس البيانات
                              </Button>
                            </DataDictionaryDialog>
                          )}
                          {data.sheetNames.length > 1 && (
                            <Select value={sheet} onValueChange={(v) => void handleSheetChange(v)}>
                              <SelectTrigger className="w-52 rounded-xl bg-surface-1">
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                {data.sheetNames.map((name) => (
                                  <SelectItem key={name} value={name}>
                                    {name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          )}
                        </div>
                      }
                    />

                    <GuideLinks
                      links={[
                        { to: "/guide/arabic-csv-excel", label: "استيراد CSV عربي" },
                        { to: "/guide/data-types", label: "أنواع الأعمدة" },
                        { to: "/guide/date-format", label: "تنسيق التواريخ" },
                        { to: "/guide/data-dictionary", label: "قاموس البيانات" },
                      ]}
                    />
                    <FileDropzone onFile={handleFile} loading={loading} compact />

                    {data.meta && (
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-full border border-border/50 bg-surface-1 px-3 py-1 text-[11px] text-muted-foreground">
                          الترميز المكتشف:{" "}
                          <span dir="ltr" className="font-mono text-foreground">
                            {data.meta.encoding}
                          </span>
                        </span>
                        {data.meta.delimiter && (
                          <span className="rounded-full border border-border/50 bg-surface-1 px-3 py-1 text-[11px] text-muted-foreground">
                            الفاصل:{" "}
                            <span dir="ltr" className="font-mono text-foreground">
                              {data.meta.delimiter === "\t" ? "TAB" : data.meta.delimiter}
                            </span>
                          </span>
                        )}
                        {!!data.meta.skippedTitleRows && (
                          <span className="rounded-full border border-border/50 bg-surface-1 px-3 py-1 text-[11px] text-muted-foreground">
                            تم تخطّي {data.meta.skippedTitleRows} صف عنواني
                          </span>
                        )}
                        {data.meta.warnings.map((w) => (
                          <span
                            key={w}
                            className="rounded-full border border-warning/40 bg-warning/10 px-3 py-1 text-[11px] text-warning"
                          >
                            {w}
                          </span>
                        ))}
                      </div>
                    )}

                    {tableInfo && (
                      <div className="space-y-3 rounded-xl border border-border/50 bg-surface-1 px-4 py-4">
                        <div className="flex items-center gap-2">
                          <span className="flex size-7 items-center justify-center rounded-lg bg-accent/10 text-accent">
                            <Database className="size-4" strokeWidth={2} />
                          </span>
                          <span className="text-sm font-medium">أنواع الأعمدة المستنتجة</span>
                          <span dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                            DuckDB
                          </span>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {tableInfo.schema.map((c) => (
                            <TypeBadge key={c.name} name={c.name} type={c.type} />
                          ))}
                        </div>
                      </div>
                    )}

                    {tableInfo && tableInfo.schema.length > 0 ? (
                      <Suspense fallback={<TableSkeleton />}>
                        <DataTable
                          columns={dbColumns}
                          fetchRows={fetchRows}
                          countRows={countRows}
                          sourceKey={buildDatasetViewCacheKey({
                            fileName: data.fileName,
                            sheet,
                            contentFingerprint: data.contentFingerprints?.[sheet] ?? null,
                            relationRevision: duckdb.getActiveRelationRevision(),
                          })}
                        />
                      </Suspense>
                    ) : (
                      <EmptyState
                        icon={<Table2 className="size-5" strokeWidth={2} />}
                        title="هذه الورقة فارغة"
                        description="اختر ورقة عمل أخرى من القائمة أعلاه، أو ارفع ملفاً يحتوي على بيانات."
                      />
                    )}
                  </>
                )}

                {activeSection === "quality" && (
                  <>
                    <PageHeader
                      icon={<HeartPulse className="size-5" strokeWidth={2} />}
                      title="جودة البيانات"
                      subtitle="اعرف أين تضعف بياناتك، ونظّفها دون أن تمسّ الأصل — كل تعديل طبقة قابلة للتراجع"
                    />
                    <GuideLinks
                      links={[
                        { to: "/guide/missing-values", label: "القيم المفقودة" },
                        { to: "/guide/remove-duplicates", label: "إزالة التكرارات" },
                        { to: "/guide/arabic-text-cleaning", label: "تنظيف النصوص العربية" },
                        { to: "/guide/data-quality-score", label: "فهم درجة الجودة" },
                      ]}
                    />
                    {healthLoading && <HealthSkeleton />}
                    {!healthLoading && health && <HealthScoreCard report={health} />}
                    {!healthLoading && health && tableInfo && (
                      <Suspense fallback={<StatsSkeleton />}>
                        <CleaningPanel
                          tableInfo={tableInfo}
                          health={health}
                          steps={cleanSteps}
                          onStepsChange={syncCleanSteps}
                          onApplied={handleCleaned}
                        />
                      </Suspense>
                    )}
                    {!healthLoading && !health && (
                      <EmptyState
                        icon={<HeartPulse className="size-5" strokeWidth={2} />}
                        title="لم يكتمل فحص الجودة بعد"
                        description="أعد تحميل الورقة أو ارفع الملف مجدداً لتشغيل فحص جودة البيانات."
                      />
                    )}
                  </>
                )}

                {activeSection === "analysis" && (
                  <>
                    <PageHeader
                      icon={<LayoutDashboard className="size-5" strokeWidth={2} />}
                      title="التحليل"
                      subtitle="أهم ما في أعمدتك، مرسوماً أمامك — محسوب محلياً داخل متصفحك"
                      actions={
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setStudioOpen(true)}
                          className="gap-1.5 rounded-xl text-xs"
                        >
                          <Pencil className="size-3.5" strokeWidth={2} />
                          استوديو الرسوم
                        </Button>
                      }
                    />
                    <GuideLinks
                      links={[
                        { to: "/guide/descriptive-statistics", label: "الإحصاء الوصفي" },
                        { to: "/guide/choose-chart", label: "اختيار الرسم" },
                        { to: "/guide/chart-interpretation", label: "قراءة الرسوم" },
                        { to: "/guide/correlation-analysis", label: "تحليل الارتباط" },
                        { to: "/guide/time-series-analysis", label: "السلاسل الزمنية" },
                        { to: "/guide/sql-basics", label: "أساسيات SQL" },
                      ]}
                    />
                    {studioOpen && (
                      <Suspense fallback={null}>
                        <ChartStudioModal
                          open={studioOpen}
                          onOpenChange={setStudioOpen}
                          tableInfo={tableInfo}
                          seedTitle="رسم مخصص"
                        />
                      </Suspense>
                    )}
                    <Suspense fallback={<StatsSkeleton />}>
                      <DashboardPanel
                        tableInfo={tableInfo}
                        sourceKey={`${data.fileName}:${sheet}:${cleanSteps.length}`}
                      />
                    </Suspense>
                  </>
                )}

                {activeSection === "insights" && (
                  <>
                    <PageHeader
                      icon={<Lightbulb className="size-5" strokeWidth={2} />}
                      title="الرؤى"
                      subtitle="ما كشفه التحليل في بياناتك — مرتّباً بالأهمية، وكل رؤية مقرونة بدليلها"
                      actions={
                        <Button onClick={() => navigate("ask")} size="sm" className="rounded-xl">
                          <Sparkles className="size-4" strokeWidth={2.25} />
                          اسأل MIZYAi
                        </Button>
                      }
                    />
                    <GuideLinks
                      links={[
                        { to: "/guide/outlier-detection", label: "فحص القيم المتطرفة" },
                        { to: "/guide/ask-data-in-arabic", label: "كيف تسأل بياناتك؟" },
                      ]}
                    />
                    <FindingsPanel
                      findings={findings}
                      loading={findingsLoading}
                      onAsk={() => navigate("ask")}
                    />
                    {pinned.length > 0 && (
                      <Suspense fallback={<StatsSkeleton />}>
                        <PinnedInsightsList
                          pinned={pinned}
                          tableInfo={tableInfo}
                          onUnpin={(id) => setPinned((prev) => prev.filter((x) => x.evidence.id !== id))}
                        />
                      </Suspense>
                    )}
                    <AnomalyRadar
                      tableInfo={tableInfo}
                      sourceKey={sourceKey}
                      onSignals={setSignals}
                    />
                    <PlaybookPanel
                      tableInfo={tableInfo}
                      sourceKey={`${sourceKey}:${cleanSteps.length}`}
                      onResult={setPlaybook}
                    />
                    {tableInfo && (
                      <Suspense fallback={<StatsSkeleton />}>
                        <AgentPanel
                          tableInfo={tableInfo}
                          fileName={data.fileName}
                          sample={active.rows.slice(0, 8)}
                          cleanSteps={cleanSteps}
                          onOutcome={handleAgentOutcome}
                        />
                      </Suspense>
                    )}
                    {pinned.length === 0 && (
                      <EmptyState
                        icon={<Lightbulb className="size-5" strokeWidth={2} />}
                        title="لم تُثبّت أي رؤية بعد."
                        description="كل نتيجة تثبّتها من «اسأل MIZYAi» تظهر هنا وتُدرَج تلقائياً في التقرير."
                      />
                    )}
                  </>
                )}

                {activeSection === "whatif" && (
                  <>
                    <PageHeader
                      icon={<SlidersHorizontal className="size-5" strokeWidth={2} />}
                      title="ماذا لو؟"
                      subtitle="غيّر متغيراً وشاهد كيف تتحرك النتائج — محاكاة تفتح الأسئلة، لا دليل على السببية"
                    />
                    <Suspense fallback={<StatsSkeleton />}>
                      <WhatIfPanel
                        tableInfo={tableInfo}
                        sourceKey={`${data.fileName}:${sheet}:${cleanSteps.length}`}
                      />
                    </Suspense>
                  </>
                )}

                {activeSection === "reports" && (
                  <>
                    <PageHeader
                      icon={<FileText className="size-5" strokeWidth={2} />}
                      title="التقارير"
                      subtitle="حوّل تحليلك إلى تقرير يُقنع: تنفيذي، أو ملخص، أو قصة بيانات"
                    />
                    <div className="flex flex-wrap items-center gap-3">
                      {currentSeal && <AuditSealBadge seal={currentSeal} className="min-w-[280px] flex-1" />}
                      <div className="flex flex-wrap gap-2">
                        <VoiceSummaryButton text={voiceText} />
                        <ShareSummaryButton
                          input={{
                            fileName: data.fileName,
                            health,
                            rowCount: tableInfo?.rowCount ?? active.rows.length,
                            columnCount: tableInfo?.schema.length ?? active.columns.length,
                            cleanSteps,
                            insights: pinned,
                            signals,
                            playbook,
                          }}
                        />
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setStoryOpen(true)}
                          className="rounded-xl border-primary/25 bg-primary/[0.06] text-primary"
                        >
                          <Clapperboard className="size-4" strokeWidth={2.25} />
                          عرض قصة البيانات
                        </Button>
                      </div>
                    </div>
                  </>
                )}

                {activeSection === "board" && (
                  <>
                    <PageHeader
                      icon={<LayoutGrid className="size-5" strokeWidth={2} />}
                      title="لوحة القيادة"
                      subtitle="صمّم لوحتك بنفسك — تُحفظ في متصفحك وتُحدَّث مع كل تغيير في بياناتك"
                    />
                    <Suspense fallback={<StatsSkeleton />}>
                      <DashboardBuilder
                        tableInfo={tableInfo}
                        boardKey={`${data.fileName}:${sheet}`}
                        sourceKey={`${data.fileName}:${sheet}:${cleanSteps.length}`}
                      />
                    </Suspense>
                  </>
                )}

                {activeSection === "alerts" && (
                  <>
                    <PageHeader
                      icon={<BellRing className="size-5" strokeWidth={2} />}
                      title="التنبيهات الذكية"
                      subtitle="دع بياناتك تنبّهك: قواعد تراقب الأرقام وتُقيَّم محلياً بعد كل تغيير"
                    />
                    <Suspense fallback={<StatsSkeleton />}>
                      <AlertsPanel
                        tableInfo={tableInfo}
                        sourceKey={`${data.fileName}:${sheet}:${cleanSteps.length}`}
                      />
                    </Suspense>
                  </>
                )}

                {activeSection === "templates" && tableInfo && (
                  <>
                    <PageHeader
                      icon={<LayoutTemplate className="size-5" strokeWidth={2} />}
                      title="مكتبة القوالب"
                      subtitle="ابدأ من أسئلة جاهزة لقطاعك — نقرة واحدة تنفّذها وتثبّت نتائجها"
                    />
                    <Suspense fallback={<StatsSkeleton />}>
                      <TemplateGallery
                        tableInfo={tableInfo}
                        sample={active.rows.slice(0, 8)}
                        health={health}
                        onInsights={(list) => setPinned((prev) => mergePinned(prev, list))}
                      />
                    </Suspense>
                  </>
                )}
              </div>
            )}
          </div>

          <MobileNav
            items={sections.map((s) => ({
              id: s.id,
              label: s.label,
              icon: s.icon,
              enabled: s.enabled,
            }))}
            primaryIds={["home", "data", "insights", "reports"]}
            activeId={activeSection}
            onNavigate={navigate}
            onAsk={() => navigate("ask")}
            askEnabled={ready}
          />
          {ready && tableInfo && active && (
            <>
              <div className="hidden md:block">
                <AskDataFab onClick={() => navigate("ask")} count={pinned.length} />
              </div>
              <AskDataDrawer
                projectId={activeMizyaProject?.id ?? null}
                datasetAlias={activeSourceAlias}
                health={health}
                open={askOpen}
                onOpenChange={setAskOpen}
                onOpenDashboard={() => {
                  setAskOpen(false);
                  navigate("board");
                }}
                initialQuestion={askSeed}
                onInitialQuestionSent={(question) =>
                  setAskSeed((current) => (current === question ? undefined : current))
                }
              />
            </>
          )}
        </SidebarInset>
      </div>
    </SidebarProvider>
  );
}

function SectionHeading({
  icon,
  title,
  subtitle,
}: {
  icon: React.ReactNode;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
        {icon}
      </span>
      <div className="min-w-0">
        <h2 className="font-display text-base font-bold leading-tight">{title}</h2>
        <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
      </div>
      <span className="ms-2 h-px flex-1 bg-gradient-to-l from-border/60 to-transparent" />
    </div>
  );
}
