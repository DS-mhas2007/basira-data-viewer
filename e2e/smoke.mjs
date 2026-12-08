/*
 * Smoke test suite retains existing guide, import, responsive, engine-failure,
 * and real PDF regression checks while adding a privacy assertion and perf sample.
 */
import { chromium } from "playwright";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
const BASE = process.env.BASE_URL ?? "http://127.0.0.1:5199";
const DIST = path.resolve("node_modules/@duckdb/duckdb-wasm/dist");
const CDN = /^https:\/\/cdn\.jsdelivr\.net\/npm\/@duckdb\/duckdb-wasm@[^/]+\/dist\/(.+)$/;
let failed = 0;
function check(name, ok, extra = "") { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : `  ${extra}`}`); if (!ok) failed++; }
async function newPage(browser, viewport, { blockCdn = false } = {}) {
  const context = await browser.newContext({ viewport, locale: "ar" });
  const page = await context.newPage();
  await page.addInitScript(() => { try { localStorage.setItem("basira-tour-v1", "done"); } catch { /* ignore */ } });
  await page.route(CDN, async (route) => {
    if (blockCdn) return route.abort();
    const file = CDN.exec(route.request().url())[1];
    try { await route.fulfill({ body: await readFile(path.join(DIST, file)), contentType: file.endsWith(".wasm") ? "application/wasm" : "text/javascript", headers: { "access-control-allow-origin": "*" } }); }
    catch { await route.abort(); }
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
async function importSample(page, name) { await page.getByRole("button", { name }).click(); await page.getByRole("heading", { name: "سجل مصدر البيانات" }).waitFor({ timeout: 30_000 }); await page.getByRole("button", { name: "سجل المصدر" }).click(); }
const browser = await chromium.launch();
try {
  // Guide routing and deep-link behaviour.
  {
    const page = await newPage(browser, { width: 1366, height: 800 });
    await page.goto(`${BASE}/guide/missing-values`, { waitUntil: "networkidle" });
    const href = await page.getByRole("link", { name: /افتح تنظيف القيم المفقودة/ }).getAttribute("href");
    check("missing-values guide points to quality tool", !!href?.includes("tool=quality"));
    await page.goto(`${BASE}/guide/sql-basics`, { waitUntil: "networkidle" });
    const askHref = await page.getByRole("link", { name: /اسأل MIZYAi عن استعلام التحليل/ }).getAttribute("href");
    check("SQL guide carries Ask prompt", !!askHref?.includes("tool=ask") && !!askHref?.includes("prompt="));
    await page.goto(`${BASE}/guide`, { waitUntil: "networkidle" });
    check("guide library renders", await page.getByRole("heading", { name: /مكتبة الأدلة/ }).first().isVisible());
    await page.goto(`${BASE}/?tool=quality`, { waitUntil: "networkidle" }); await waitForWorkspaceReady(page);
    await importSample(page, "تحميل عينة الموارد البشرية والرواتب");
    await page.getByRole("heading", { name: "جودة البيانات" }).first().waitFor({ timeout: 90_000 });
    check("quality deep-link opens after import", true);
    const ask = await newPage(browser, { width: 1366, height: 800 });
    const prompt = "حلّل بياناتي واشرح استعلام SQL المناسب.";
    await ask.goto(`${BASE}/?tool=ask&prompt=${encodeURIComponent(prompt)}`, { waitUntil: "networkidle" }); await waitForWorkspaceReady(ask);
    await importSample(ask, "تحميل عينة الموارد البشرية والرواتب");
    await ask.getByRole("heading", { name: "محلل MIZYAi" }).first().waitFor({ timeout: 90_000 });
    const login = ask.getByRole("link", { name: "تسجيل الدخول" });
    const question = ask.getByText(prompt).first();
    const result = await Promise.race([login.waitFor({ state: "visible", timeout: 30_000 }).then(() => "login").catch(() => null), question.waitFor({ state: "visible", timeout: 30_000 }).then(() => "chat").catch(() => null)]);
    check("Ask deep-link reaches chat or login gate", result === "chat" || result === "login");
    await ask.close(); await page.close();
  }
  // Desktop import, saved projects, privacy wording and diagnostic perf.
  {
    const page = await newPage(browser, { width: 1366, height: 800 }); await page.goto(BASE, { waitUntil: "networkidle" });
    const select = await waitForWorkspaceReady(page);
    await page.getByRole("textbox", { name: "اسم المشروع الجديد" }).fill("MIZYA E2E Project A"); await page.getByRole("button", { name: "إنشاء" }).click(); await select.selectOption({ label: "MIZYA E2E Project A" });
    const projectA = await select.inputValue();
    await page.getByRole("textbox", { name: "اسم المشروع الجديد" }).fill("MIZYA E2E Project B"); await page.getByRole("button", { name: "إنشاء" }).click(); await select.selectOption({ label: "MIZYA E2E Project B" }); await select.selectOption(projectA);
    check("create and switch projects", await select.inputValue() === projectA);
    await page.evaluate(() => performance.mark("basira-e2e-import-start")); await importSample(page, "تحميل عينة مبيعات متجر إلكتروني");
    const ready = page.getByText("بياناتك أصبحت مساحة للاكتشاف.").first(); await ready.waitFor({ timeout: 90_000 });
    check("sample import reaches discovery", await ready.isVisible());
    check("10,000 imported rows shown", await page.getByText(/^10,000$/).first().isVisible().catch(() => false));
    const perf = await page.evaluate(() => { performance.mark("basira-e2e-import-ready"); const durationMs = performance.measure("basira-e2e-import", "basira-e2e-import-start", "basira-e2e-import-ready").duration; const resourceTransferBytes = performance.getEntriesByType("resource").filter((entry) => entry instanceof PerformanceResourceTiming).reduce((sum, entry) => sum + entry.transferSize, 0); return { scenario: "sample-import-to-discovery", durationMs: Math.round(durationMs), resourceTransferBytes, capturedAt: new Date().toISOString(), note: "Diagnostic only; no universal performance budget is asserted." }; });
    await writeFile(process.env.PERF_OUT ?? "/tmp/basira-e2e-performance.json", JSON.stringify(perf, null, 2)); console.log(`PERF  ${JSON.stringify(perf)}`);
    await page.getByRole("button", { name: "سجل حركة الشبكة المرصودة" }).click(); const dialog = page.getByRole("dialog"); await dialog.getByText("سجل حركة الشبكة المرصودة").waitFor({ state: "visible" });
    const copy = await dialog.innerText(); check("ledger explains limits of observation", copy.includes("لا يشمل كل قنوات الشبكة") && copy.includes("لا يثبت أن الملف لم يُرفع")); await dialog.getByRole("button", { name: "إغلاق" }).click();
    await page.close();
  }
  // Mobile viewport regression.
  {
    const page = await newPage(browser, { width: 390, height: 844 }); await page.goto(BASE, { waitUntil: "networkidle" }); await waitForWorkspaceReady(page);
    check("mobile viewport has no horizontal overflow", await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)); await page.close();
  }
  // Existing engine-failure recovery regression.
  {
    const page = await newPage(browser, { width: 1366, height: 800 }, { blockCdn: true }); await page.goto(BASE, { waitUntil: "networkidle" }); await waitForWorkspaceReady(page);
    await importSample(page, "تحميل عينة مبيعات متجر إلكتروني"); const message = page.getByText("تعذّر تحميل محرك التحليل").first(); await message.waitFor({ timeout: 45_000 }).catch(() => {});
    check("blocked engine CDN shows recoverable message", await message.isVisible()); await page.close();
  }
  // Preserve the repository's existing deterministic, dense PDF fixture and report export.
  {
    const page = await newPage(browser, { width: 1366, height: 900 }); await page.goto(BASE, { waitUntil: "networkidle" });
    await page.evaluate(async () => { const { mountDenseReportFixture } = await import("/e2e/fixtures/dense-report.tsx"); const host = document.createElement("div"); host.id = "mizya-dense-pdf-fixture"; host.style.cssText = "position:fixed;left:-10000px;top:0;width:794px;pointer-events:none;"; document.body.appendChild(host); window.__mizyaDensePdfRoot = mountDenseReportFixture(host); });
    await page.waitForFunction(() => { const root = document.querySelector("#mizya-dense-pdf-fixture"); return root && root.querySelectorAll("[data-pdf-page]").length >= 10 && root.querySelectorAll("[data-pdf-chart] canvas").length >= 2; }, null, { timeout: 60_000 });
    const [download, result] = await Promise.all([page.waitForEvent("download", { timeout: 90_000 }), page.evaluate(async () => { const host = document.querySelector("#mizya-dense-pdf-fixture"); if (!host) throw new Error("dense-report-root-missing"); const { buildReportPdf, downloadPdfBlob } = await import("/src/lib/pdf-report.ts"); const blob = await buildReportPdf(host); const bytes = new Uint8Array(await blob.arrayBuffer()); let raw = ""; for (const byte of bytes) raw += String.fromCharCode(byte); const stats = { header: raw.startsWith("%PDF-"), size: blob.size, imageObjects: (raw.match(/\/Subtype\s*\/Image/g) ?? []).length, domPageCount: host.querySelectorAll("[data-pdf-page]").length, pdfPageCount: (raw.match(/\/Type\s*\/Page\b/g) ?? []).length, charts: host.querySelectorAll("[data-pdf-chart] canvas").length }; downloadPdfBlob(blob, "MIZYA-dense-e2e.pdf"); return stats; })]);
    await download.saveAs("/tmp/mizya-report-dense-e2e.pdf"); check("dense deterministic PDF retains vector/chart output", result.header && result.size > 20_000 && result.pdfPageCount === result.domPageCount && result.charts >= 2, JSON.stringify(result));
    await page.evaluate(() => { window.__mizyaDensePdfRoot?.unmount(); document.querySelector("#mizya-dense-pdf-fixture")?.remove(); }); await page.close();
  }
} catch (error) { console.error(error); failed++; }
finally { await browser.close(); }
process.exit(failed ? 1 : 0);
