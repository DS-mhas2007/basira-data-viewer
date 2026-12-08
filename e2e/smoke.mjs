/*
 * Smoke test for the main user flow, existing regressions, and privacy-ledger copy.
 * Run after starting the Vite dev server as documented in the repository workflow.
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
  const projectSelect = page.getByRole("combobox", { name: "المشروع النشط" });
  await projectSelect.waitFor({ state: "visible", timeout: 20_000 });
  await page.waitForFunction(() => { const select = document.querySelector('select[aria-label="المشروع النشط"]'); return select instanceof HTMLSelectElement && !select.disabled && select.options.length > 0; }, null, { timeout: 30_000 });
  return projectSelect;
}
const browser = await chromium.launch();
try {
  const page = await newPage(browser, { width: 1366, height: 800 });
  await page.goto(`${BASE}/?tool=quality`, { waitUntil: "networkidle" });
  await waitForWorkspaceReady(page);
  await page.getByRole("button", { name: "تحميل عينة الموارد البشرية والرواتب" }).click();
  await page.getByRole("heading", { name: "سجل مصدر البيانات" }).waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "سجل المصدر" }).click();
  await page.getByRole("heading", { name: "جودة البيانات" }).first().waitFor({ timeout: 90_000 });
  check("sample import opens the requested quality section", true);

  const askPage = await newPage(browser, { width: 1366, height: 800 });
  await askPage.goto(`${BASE}/?tool=ask&prompt=${encodeURIComponent("حلّل بياناتي واشرح استعلام SQL المناسب.")}`, { waitUntil: "networkidle" });
  await waitForWorkspaceReady(askPage);
  await askPage.getByRole("button", { name: "تحميل عينة الموارد البشرية والرواتب" }).click();
  await askPage.getByRole("heading", { name: "سجل مصدر البيانات" }).waitFor({ timeout: 30_000 });
  await askPage.getByRole("button", { name: "سجل المصدر" }).click();
  const askHeading = askPage.getByRole("heading", { name: "محلل MIZYAi" }).first();
  await askHeading.waitFor({ timeout: 90_000 });
  const composer = askPage.getByPlaceholder("اسأل عن بياناتك أو اطلب تحليلاً أو رسماً أو تنظيفاً…");
  const initialQuestion = askPage.getByText("حلّل بياناتي واشرح استعلام SQL المناسب.").first();
  const loginLink = askPage.getByRole("link", { name: "تسجيل الدخول" });
  const outcome = await Promise.race([loginLink.waitFor({ state: "visible", timeout: 30_000 }).then(() => "login").catch(() => null), initialQuestion.waitFor({ state: "visible", timeout: 30_000 }).then(() => "chat").catch(() => null)]);
  check("ask deep-link reaches chat or login gate", outcome === "chat" || outcome === "login");
  if (outcome === "chat") check("unified chat composer is visible", await composer.isVisible());
  await askPage.close();
  await page.close();

  const main = await newPage(browser, { width: 1366, height: 800 });
  await main.goto(BASE, { waitUntil: "networkidle" });
  const projectSelect = await waitForWorkspaceReady(main);
  await main.getByRole("textbox", { name: "اسم المشروع الجديد" }).fill("MIZYA E2E Project A");
  await main.getByRole("button", { name: "إنشاء" }).click();
  await projectSelect.selectOption({ label: "MIZYA E2E Project A" });
  const projectA = await projectSelect.inputValue();
  await main.getByRole("textbox", { name: "اسم المشروع الجديد" }).fill("MIZYA E2E Project B");
  await main.getByRole("button", { name: "إنشاء" }).click();
  await projectSelect.selectOption({ label: "MIZYA E2E Project B" });
  await projectSelect.selectOption(projectA);
  check("create and switch projects", await projectSelect.inputValue() === projectA);

  await main.evaluate(() => performance.mark("basira-e2e-import-start"));
  await main.getByText("مبيعات متجر إلكتروني").first().click();
  await main.getByRole("button", { name: "سجل المصدر" }).click();
  const discovery = main.getByText("بياناتك أصبحت مساحة للاكتشاف.").first();
  await discovery.waitFor({ timeout: 90_000 });
  check("sample import reaches discovery", await discovery.isVisible());
  const perf = await main.evaluate(() => {
    performance.mark("basira-e2e-import-ready");
    const durationMs = performance.measure("basira-e2e-import", "basira-e2e-import-start", "basira-e2e-import-ready").duration;
    const resourceTransferBytes = performance.getEntriesByType("resource").filter((entry) => entry instanceof PerformanceResourceTiming).reduce((sum, entry) => sum + entry.transferSize, 0);
    return { scenario: "sample-import-to-discovery", durationMs: Math.round(durationMs), resourceTransferBytes, capturedAt: new Date().toISOString(), note: "Diagnostic only; no universal performance budget is asserted." };
  });
  await writeFile(process.env.PERF_OUT ?? "/tmp/basira-e2e-performance.json", JSON.stringify(perf, null, 2));
  console.log(`PERF  ${JSON.stringify(perf)}`);
  await main.getByRole("button", { name: "سجل حركة الشبكة المرصودة" }).click();
  const dialog = main.getByRole("dialog");
  await dialog.getByText("سجل حركة الشبكة المرصودة").waitFor({ state: "visible" });
  const ledgerCopy = await dialog.innerText();
  check("ledger communicates observed-traffic limitations", ledgerCopy.includes("مجموع أجسام الطلبات المرصودة") && ledgerCopy.includes("لا يثبت أن الملف لم يُرفع"));
  await dialog.getByRole("button", { name: "إغلاق" }).click();

  const reportButton = main.locator('[data-tour="export"]');
  await reportButton.waitFor({ state: "visible", timeout: 30_000 });
  await reportButton.click();
  await main.getByRole("menuitem").filter({ hasText: "تقرير مخصص" }).click();
  await main.getByRole("checkbox", { name: "صفحات الاستنتاجات" }).uncheck();
  await main.getByRole("checkbox", { name: "مصفوفة التوصيات" }).uncheck();
  await main.getByRole("button", { name: "توليد التقرير" }).click();
  await main.locator("#basira-report-root").waitFor({ state: "visible", timeout: 30_000 });
  const [download] = await Promise.all([main.waitForEvent("download", { timeout: 90_000 }), main.getByRole("button", { name: "تنزيل PDF" }).click()]);
  await download.saveAs("/tmp/mizya-report-e2e.pdf");
  await main.close();
} catch (error) {
  console.error(error);
  failed++;
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
