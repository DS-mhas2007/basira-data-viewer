/*
 * Full browser smoke suite for Basira: guides, imports, project switching,
 * privacy ledger, responsive UI, error handling and deterministic PDF fixtures.
 * Performance values are diagnostic samples, not pass/fail budgets.
 */
import { chromium } from "playwright";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:5199";
const DIST = path.resolve("node_modules/@duckdb/duckdb-wasm/dist");
const CDN = /^https:\/\/cdn\.jsdelivr\.net\/npm\/@duckdb\/duckdb-wasm@[^/]+\/dist\/(.+)$/;
let failed = 0;
function check(name, ok, extra = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${extra}`}`);
  if (!ok) failed++;
}
async function newPage(browser, viewport, { blockCdn = false } = {}) {
  const context = await browser.newContext({ viewport, locale: "ar" });
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("basira-tour-v1", "done"); } catch { /* ignore */ } });
  await page.route(CDN, async (route) => {
    if (blockCdn) return route.abort();
    const file = CDN.exec(route.request().url())[1];
    try {
      await route.fulfill({ body: await readFile(path.join(DIST, file)), contentType: file.endsWith(".wasm") ? "application/wasm" : "text/javascript", headers: { "access-control-allow-origin": "*" } });
    } catch { await route.abort(); }
  });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
  return page;
}
async function waitForWorkspaceReady(page) {
  const select = page.getByRole("combobox", { name: "المشروع النشط" });
  await select.waitFor({ state: "visible", timeout: 20_000 });
  await page.waitForFunction(() => { const element = document.querySelector('select[aria-label="المشروع النشط"]'); return element instanceof HTMLSelectElement && !element.disabled && element.options.length > 0; }, null, { timeout: 30_000 });
  return select;
}
async function loadSample(page, name = "تحميل عينة مبيعات متجر إلكتروني") {
  await page.getByRole("button", { name }).click();
  await page.getByRole("heading", { name: "سجل مصدر البيانات" }).waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "سجل المصدر" }).click();
}
const browser = await chromium.launch();
try {
  // 0) Guides and deep links must lead to their advertised tools.
  {
    const page = await newPage(browser, { width: 1366, height: 800 });
    await page.goto(`${BASE}/guide/missing-values`, { waitUntil: "networkidle" });
    const qualityHref = await page.getByRole("link", { name: /افتح تنظيف القيم المفقودة/ }).getAttribute("href");
    check("missing-values guide points to quality tool", !!qualityHref?.includes("tool=quality"));
    await page.goto(`${BASE}/guide/sql-basics`, { waitUntil: "networkidle" });
    const askHref = await page.getByRole("link", { name: /اسأل MIZYAi عن استعلام التحليل/ }).getAttribute("href");
    check("SQL guide opens Ask with a starter prompt", !!askHref?.includes("tool=ask") && !!askHref?.includes("prompt="));
    await page.goto(`${BASE}/guide`, { waitUntil: "networkidle" });
    check("guide library renders", await page.getByRole("heading", { name: /مكتبة الأدلة/ }).first().isVisible());
    await page.goto(`${BASE}/?tool=quality`, { waitUntil: "networkidle" });
    await waitForWorkspaceReady(page);
    await loadSample(page, "تحميل عينة الموارد البشرية والرواتب");
    const quality = page.getByRole("heading", { name: "جودة البيانات" }).first();
    await quality.waitFor({ timeout: 90_000 });
    check("quality deep-link opens after sample import", await quality.isVisible());
    const askPage = await newPage(browser, { width: 1366, height: 800 });
    const prompt = "حلّل بياناتي واشرح استعلام SQL المناسب.";
    await askPage.goto(`${BASE}/?tool=ask&prompt=${encodeURIComponent(prompt)}`, { waitUntil: "networkidle" });
    await waitForWorkspaceReady(askPage);
    await loadSample(askPage, "تحميل عينة الموارد البشرية والرواتب");
    const askHeading = askPage.getByRole("heading", { name: "محلل MIZYAi" }).first();
    await askHeading.waitFor({ timeout: 90_000 });
    const composer = askPage.getByPlaceholder("اسأل عن بياناتك أو اطلب تحليلاً أو رسماً أو تنظيفاً…");
    const question = askPage.getByText(prompt).first();
    const login = askPage.getByRole("link", { name: "تسجيل الدخول" });
    const outcome = await Promise.race([login.waitFor({ state: "visible", timeout: 30_000 }).then(() => "login").catch(() => null), question.waitFor({ state: "visible", timeout: 30_000 }).then(() => "chat").catch(() => null)]);
    if (outcome === "login") check("Ask deep-link preserves prompt at login gate", new URL(askPage.url()).searchParams.get("prompt") === prompt);
    else if (outcome === "chat") check("Ask deep-link opens unified composer", await composer.isVisible());
    else check("Ask reaches chat or login gate", false);
    check("unified analysis has no legacy tabs", await askPage.locator('[role="tab"]').count() === 0);
    await askPage.close();
    await page.close();
  }

  // 1) Core desktop flow, projects, privacy ledger, and performance measurement.
  {
    const page = await newPage(browser, { width: 1366, height: 800 });
    await page.goto(BASE, { waitUntil: "networkidle" });
    const projects = await waitForWorkspaceReady(page);
    await page.getByRole("textbox", { name: "اسم المشروع الجديد" }).fill("MIZYA E2E Project A");
    await page.getByRole("button", { name: "إنشاء" }).click();
    await projects.selectOption({ label: "MIZYA E2E Project A" });
    const projectA = await projects.inputValue();
    await page.getByRole("textbox", { name: "اسم المشروع الجديد" }).fill("MIZYA E2E Project B");
    await page.getByRole("button", { name: "إنشاء" }).click();
    await projects.selectOption({ label: "MIZYA E2E Project B" });
    await projects.selectOption(projectA);
    check("create and switch projects", await projects.inputValue() === projectA);

    await page.evaluate(() => performance.mark("basira-e2e-import-start"));
    await page.getByRole("button", { name: "تحميل عينة مبيعات متجر إلكتروني" }).click();
    await page.getByRole("heading", { name: "سجل مصدر البيانات" }).waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: "سجل المصدر" }).click();
    const ready = page.getByText("بياناتك أصبحت مساحة للاكتشاف.").first();
    await ready.waitFor({ timeout: 90_000 });
    check("sample import reaches discovery", await ready.isVisible());
    check("loaded sample row count is shown", await page.getByText(/^10,000$/).first().isVisible().catch(() => false));

    const perf = await page.evaluate(() => {
      performance.mark("basira-e2e-import-ready");
      const durationMs = performance.measure("basira-e2e-import", "basira-e2e-import-start", "basira-e2e-import-ready").duration;
      const resourceTransferBytes = performance.getEntriesByType("resource").filter((entry) => entry instanceof PerformanceResourceTiming).reduce((sum, entry) => sum + entry.transferSize, 0);
      return { scenario: "sample-import-to-discovery", durationMs: Math.round(durationMs), resourceTransferBytes, capturedAt: new Date().toISOString(), note: "Diagnostic only; no universal performance budget is asserted." };
    });
    await writeFile(process.env.PERF_OUT ?? "/tmp/basira-e2e-performance.json", JSON.stringify(perf, null, 2));
    console.log(`PERF  ${JSON.stringify(perf)}`);

    await page.getByRole("button", { name: "سجل حركة الشبكة المرصودة" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("سجل حركة الشبكة المرصودة").waitFor({ state: "visible" });
    const ledger = await dialog.innerText();
    check("ledger explains observed-request coverage only", ledger.includes("لا يشمل كل قنوات الشبكة") && ledger.includes("لا يثبت أن الملف لم يُرفع"));
    await dialog.getByRole("button", { name: "إغلاق" }).click();

    const export = page.locator('[data-tour="export"]');
    await export.waitFor({ state: "visible", timeout: 30_000 });
    await export.click();
    await page.getByRole("menuitem").filter({ hasText: "تقرير مخصص" }).click();
    await page.getByRole("checkbox", { name: "صفحات الاستنتاجات" }).uncheck();
    await page.getByRole("checkbox", { name: "مصفوفة التوصيات" }).uncheck();
    await page.getByRole("button", { name: "توليد التقرير" }).click();
    await page.locator("#basira-report-root").waitFor({ state: "visible", timeout: 30_000 });
    const [download] = await Promise.all([page.waitForEvent("download", { timeout: 90_000 }), page.getByRole("button", { name: "تنزيل PDF" }).click()]);
    await download.saveAs("/tmp/mizya-report-e2e.pdf");
    await page.close();
  }

  // 2) Mobile layout keeps the primary workspace usable.
  {
    const page = await newPage(browser, { width: 390, height: 844 });
    await page.goto(BASE, { waitUntil: "networkidle" });
    await waitForWorkspaceReady(page);
    check("mobile workspace has no horizontal overflow", await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.close();
  }

  // 3) Blocking the DuckDB CDN surfaces a recoverable engine error instead of hanging.
  {
    const page = await newPage(browser, { width: 1366, height: 800 }, { blockCdn: true });
    await page.goto(BASE, { waitUntil: "networkidle" });
    await waitForWorkspaceReady(page);
    await page.getByRole("button", { name: "تحميل عينة مبيعات متجر إلكتروني" }).click();
    await page.getByRole("heading", { name: "سجل مصدر البيانات" }).waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: "سجل المصدر" }).click();
    const failure = page.getByText(/DuckDB|المحرك|تعذّر|تعذر/).first();
    await failure.waitFor({ timeout: 45_000 });
    check("blocked DuckDB CDN shows recoverable error", await failure.isVisible());
    await page.close();
  }

  // 4) Existing deterministic dense PDF fixture remains part of the browser suite.
  {
    const page = await newPage(browser, { width: 1366, height: 900 });
    await page.goto(BASE, { waitUntil: "networkidle" });
    await page.evaluate(async () => {
      const { mountDenseReportFixture } = await import("/e2e/fixtures/dense-report.tsx");
      const shell = document.createElement("div");
      shell.style.cssText = "position:fixed;left:-10000px;top:0;width:794px;pointer-events:none;";
      document.body.appendChild(shell);
      window.__mizyaDensePdfRoot = mountDenseReportFixture(shell);
    });
    await page.waitForFunction(() => { const root = document.querySelector("[data-pdf-page]"); return root && root.querySelectorAll("[data-pdf-page]").length >= 10; }, null, { timeout: 60_000 });
    const result = await page.evaluate(async () => {
      const root = document.querySelector("[data-pdf-page]")?.parentElement;
      if (!root) throw new Error("dense-report-root-missing");
      const { buildReportPdf } = await import("/src/lib/pdf-report.ts");
      const blob = await buildReportPdf(root);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let raw = "";
      for (const byte of bytes) raw += String.fromCharCode(byte);
      return { size: bytes.length, header: raw.startsWith("%PDF-"), imageObjects: (raw.match(/\/Subtype\s*\/Image/g) ?? []).length, vectorPaths: (raw.match(/\b(m|l|c|h)\s/g) ?? []).length };
    });
    check("dense PDF fixture exports readable PDF content", result.header && result.size > 1_000 && result.vectorPaths > 0, JSON.stringify(result));
    await page.close();
  }
} catch (error) {
  console.error(error);
  failed++;
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
