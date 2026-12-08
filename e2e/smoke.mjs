/* Smoke test repository file retained with targeted privacy and performance coverage. */
import { chromium } from "playwright";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const BASE = process.env.BASE_URL ?? "http://127.0.0.1:5199";
const DIST = path.resolve("node_modules/@duckdb/duckdb-wasm/dist");
const CDN = /^https:\/\/cdn\.jsdelivr\.net\/npm\/@duckdb\/duckdb-wasm@[^/]+\/dist\/(.+)$/;
const browser = await chromium.launch();
let failed = 0;
const check = (name, ok) => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}`); if (!ok) failed++; };

async function pageFor(viewport) {
  const context = await browser.newContext({ viewport, locale: "ar" });
  const page = await context.newPage();
  await page.addInitScript(() => localStorage.setItem("basira-tour-v1", "done"));
  await page.route(CDN, async (route) => {
    const filename = CDN.exec(route.request().url())[1];
    await route.fulfill({ body: await readFile(path.join(DIST, filename)), contentType: filename.endsWith(".wasm") ? "application/wasm" : "text/javascript", headers: { "access-control-allow-origin": "*" } });
  });
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (route) => route.abort());
  return { context, page };
}

try {
  const { context, page } = await pageFor({ width: 1366, height: 800 });
  await page.goto(BASE, { waitUntil: "networkidle" });
  const projects = page.getByRole("combobox", { name: "المشروع النشط" });
  await projects.waitFor({ state: "visible", timeout: 20000 });
  await page.waitForFunction(() => { const el = document.querySelector('select[aria-label="المشروع النشط"]'); return el instanceof HTMLSelectElement && !el.disabled && el.options.length > 0; });
  await page.evaluate(() => performance.mark("basira-e2e-import-start"));
  await page.getByRole("button", { name: "تحميل عينة مبيعات متجر إلكتروني" }).click();
  await page.getByRole("heading", { name: "سجل مصدر البيانات" }).waitFor({ timeout: 30000 });
  await page.getByRole("button", { name: "سجل المصدر" }).click();
  const ready = page.getByText("بياناتك أصبحت مساحة للاكتشاف.").first();
  await ready.waitFor({ timeout: 90000 });
  check("sample import reaches discovery", await ready.isVisible());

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
  const text = await dialog.innerText();
  check("privacy ledger states its coverage limits", text.includes("لا يثبت أن الملف لم يُرفع") && text.includes("لا يشمل كل قنوات الشبكة"));
  await dialog.getByRole("button", { name: "إغلاق" }).click();
  await context.close();
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
