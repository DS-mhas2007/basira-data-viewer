import { chromium } from "playwright";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:5199";
const DIST = path.resolve("node_modules/@duckdb/duckdb-wasm/dist");
const CDN = /^https:\/\/cdn\.jsdelivr\.net\/npm\/@duckdb\/duckdb-wasm@[^/]+\/dist\/(.+)$/;
const browser = await chromium.launch();
let failures = 0;
function check(label, passed, details = "") {
  console.log(`${passed ? "PASS" : "FAIL"} ${label}${passed ? "" : `: ${details}`}`);
  if (!passed) failures++;
}
async function newPage(viewport, blockCdn = false) {
  const context = await browser.newContext({ viewport, locale: "ar" });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem("basira-tour-v1", "done"));
  await page.route(CDN, async (route) => {
    if (blockCdn) return route.abort();
    const file = CDN.exec(route.request().url())[1];
    try {
      await route.fulfill({ body: await readFile(path.join(DIST, file)), contentType: file.endsWith(".wasm") ? "application/wasm" : "text/javascript", headers: { "access-control-allow-origin": "*" } });
    } catch { await route.abort(); }
  });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, route => route.abort());
  return page;
}
async function waitForWorkspace(page) {
  const projects = page.getByRole("combobox", { name: "المشروع النشط" });
  await projects.waitFor({ state: "visible", timeout: 20_000 });
  await page.waitForFunction(() => {
    const select = document.querySelector('select[aria-label="المشروع النشط"]');
    return select instanceof HTMLSelectElement && !select.disabled && select.options.length > 0;
  }, null, { timeout: 30_000 });
  return projects;
}
async function importSample(page, name = "تحميل عينة مبيعات متجر إلكتروني") {
  await page.getByRole("button", { name }).click();
  await page.getByRole("heading", { name: "سجل مصدر البيانات" }).waitFor({ timeout: 30_000 });
  await page.getByRole("button", { name: "سجل المصدر" }).click();
}
try {
  // Published guide links must navigate to their intended workspace tools.
  {
    const page = await newPage({ width: 1366, height: 800 });
    await page.goto(`${BASE}/guide/missing-values`, { waitUntil: "networkidle" });
    const qualityHref = await page.getByRole("link", { name: /افتح تنظيف القيم المفقودة/ }).getAttribute("href");
    check("guide links to quality tool", !!qualityHref?.includes("tool=quality"));
    await page.goto(`${BASE}/guide/sql-basics`, { waitUntil: "networkidle" });
    const askHref = await page.getByRole("link", { name: /اسأل MIZYAi عن استعلام التحليل/ }).getAttribute("href");
    check("SQL guide supplies Ask prompt", !!askHref?.includes("tool=ask") && !!askHref?.includes("prompt="));
    await page.close();
  }
  // Import, project switching, and the privacy-ledger evidence boundary.
  {
    const page = await newPage({ width: 1366, height: 800 });
    await page.goto(BASE, { waitUntil: "networkidle" });
    const projects = await waitForWorkspace(page);
    await page.getByRole("textbox", { name: "اسم المشروع الجديد" }).fill("MIZYA E2E Project A");
    await page.getByRole("button", { name: "إنشاء" }).click();
    await projects.selectOption({ label: "MIZYA E2E Project A" });
    const projectA = await projects.inputValue();
    await page.getByRole("textbox", { name: "اسم المشروع الجديد" }).fill("MIZYA E2E Project B");
    await page.getByRole("button", { name: "إنشاء" }).click();
    await projects.selectOption({ label: "MIZYA E2E Project B" });
    await projects.selectOption(projectA);
    check("project creation and switching", projects && await projects.inputValue() === projectA);
    await page.evaluate(() => performance.mark("basira-e2e-import-start"));
    await importSample(page);
    const discovery = page.getByText("بياناتك أصبحت مساحة للاكتشاف.").first();
    await discovery.waitFor({ timeout: 90_000 });
    check("sample import reaches discovery", await discovery.isVisible());
    check("10,000 row statistic appears", await page.getByText(/^10,000$/).first().isVisible().catch(() => false));
    const perf = await page.evaluate(() => {
      performance.mark("basira-e2e-import-ready");
      const durationMs = performance.measure("basira-e2e-import", "basira-e2e-import-start", "basira-e2e-import-ready").duration;
      const resourceTransferBytes = performance.getEntriesByType("resource").filter(entry => entry instanceof PerformanceResourceTiming).reduce((sum, entry) => sum + entry.transferSize, 0);
      return { scenario: "sample-import-to-discovery", durationMs: Math.round(durationMs), resourceTransferBytes, capturedAt: new Date().toISOString(), note: "Diagnostic only; no performance budget is asserted." };
    });
    await writeFile(process.env.PERF_OUT ?? "/tmp/basira-e2e-performance.json", JSON.stringify(perf, null, 2));
    console.log(`PERF ${JSON.stringify(perf)}`);
    await page.getByRole("button", { name: "سجل حركة الشبكة المرصودة" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText("سجل حركة الشبكة المرصودة").waitFor({ state: "visible" });
    const copy = await dialog.innerText();
    check("ledger discloses coverage limits", copy.includes("لا يشمل كل قنوات الشبكة") && copy.includes("ليس إثباتاً شاملاً لكل حركة الشبكة"));
    await dialog.getByRole("button", { name: "Close" }).click();
    await page.close();
  }
  // Mobile viewport must not introduce horizontal page overflow.
  {
    const page = await newPage({ width: 390, height: 844 });
    await page.goto(BASE, { waitUntil: "networkidle" });
    await waitForWorkspace(page);
    check("mobile layout has no horizontal overflow", await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.close();
  }
  // The offline-engine path should surface a recoverable error, not hang.
  {
    const page = await newPage({ width: 1366, height: 800 }, true);
    await page.goto(BASE, { waitUntil: "networkidle" });
    await waitForWorkspace(page);
    await importSample(page);
    const error = page.getByText("تعذّر تحميل محرك التحليل").first();
    await error.waitFor({ timeout: 45_000 }).catch(() => {});
    check("blocked engine CDN reports recovery message", await error.isVisible());
    await page.close();
  }
} catch (error) {
  console.error(error);
  failures++;
} finally {
  await browser.close();
}
process.exit(failures ? 1 : 0);
