import * as duckdb from "@duckdb/duckdb-wasm";
import { emitDuckProgress as emit } from "./duckdb-progress";

/**
 * Browser-only DuckDB bootstrap. Keeping the package import in this lazy module
 * prevents its Worker-dependent module initialization from entering SSR.
 */
const INIT_TIMEOUT_MS = 180_000;
const VERSION = "1.33.1-dev57.0";

function unpkgBundles(): duckdb.DuckDBBundles {
  const base = `https://unpkg.com/@duckdb/duckdb-wasm@${VERSION}/dist/`;
  return {
    mvp: {
      mainModule: base + "duckdb-mvp.wasm",
      mainWorker: base + "duckdb-browser-mvp.worker.js",
    },
    eh: { mainModule: base + "duckdb-eh.wasm", mainWorker: base + "duckdb-browser-eh.worker.js" },
  };
}

const LOCAL_BASE = "/duckdb/";

interface LocalManifest {
  version: string;
  size: number;
  sha256: string;
  parts: string[];
  partSha256?: string[];
}

const STALL_MS = 20_000;

/** تنزيل جزء مع بث التقدّم ومهلة جمود: لا بايتات خلال 20 ثانية = إلغاء وإعادة محاولة. */
async function fetchPart(url: string, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  const ctl = new AbortController();
  let stall = setTimeout(() => ctl.abort(), STALL_MS);
  try {
    const res = await fetch(url, { cache: "force-cache", signal: ctl.signal });
    if (!res.ok) throw new Error(`http-${res.status}`);
    if (!res.body) {
      const buf = await res.arrayBuffer();
      onBytes(buf.byteLength);
      return buf;
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      clearTimeout(stall);
      stall = setTimeout(() => ctl.abort(), STALL_MS);
      chunks.push(value);
      size += value.byteLength;
      onBytes(value.byteLength);
    }
    const out = new Uint8Array(size);
    let off = 0;
    for (const c of chunks) {
      out.set(c, off);
      off += c.byteLength;
    }
    return out.buffer;
  } finally {
    clearTimeout(stall);
  }
}

async function fetchRetry(
  url: string,
  onBytes: (n: number) => void,
  tries = 4,
): Promise<ArrayBuffer> {
  let last: unknown;
  for (let i = 0; i < tries; i++) {
    let counted = 0;
    try {
      return await fetchPart(url, (n) => {
        counted += n;
        onBytes(n);
      });
    } catch (e) {
      last = e;
      onBytes(-counted); // نعيد احتساب ما نُزّل من هذه المحاولة
      await new Promise((r) => setTimeout(r, 600 * (i + 1)));
    }
  }
  throw last;
}

async function sha256Hex(buf: ArrayBuffer): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null;
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * المحرك من نفس أصل المنصة (public/duckdb): بلا اعتماد على CDN، ويُجلب على أجزاء
 * صغيرة تُعاد محاولتها كلٌّ على حدة، مع مهلة جمود وتقدّم مرئي. نتحقق من بصمة كل جزء
 * على حدة (دون نسخ الملف كله في الذاكرة — مهم للجوال). المتصفحات بلا EH تعود لـ CDN.
 */
async function localBundles(): Promise<duckdb.DuckDBBundles> {
  const manifestRes = await fetch(`${LOCAL_BASE}manifest.json`, { cache: "no-cache" });
  if (!manifestRes.ok) throw new Error("local-manifest-missing");
  const manifest = (await manifestRes.json()) as LocalManifest;
  if (manifest.version !== VERSION) throw new Error("local-version-mismatch");
  let loaded = 0;
  emit({ loaded, total: manifest.size, phase: "download" });
  const buffers = await Promise.all(
    manifest.parts.map((n) =>
      fetchRetry(`${LOCAL_BASE}${n}`, (b) => {
        loaded = Math.max(0, loaded + b);
        emit({ loaded, total: manifest.size, phase: "download" });
      }),
    ),
  );
  const size = buffers.reduce((n, b) => n + b.byteLength, 0);
  if (size !== manifest.size) throw new Error("local-size-mismatch");
  emit({ loaded: size, total: size, phase: "verify" });
  if (manifest.partSha256?.length === buffers.length) {
    for (let i = 0; i < buffers.length; i++) {
      const h = await sha256Hex(buffers[i]!);
      if (h !== null && h !== manifest.partSha256[i]) throw new Error("local-hash-mismatch");
    }
  }
  const wasmUrl = URL.createObjectURL(new Blob(buffers, { type: "application/wasm" }));
  emit({ loaded: size, total: size, phase: "start" });
  const cdn = duckdb.getJsDelivrBundles();
  return {
    mvp: cdn.mvp,
    eh: {
      mainModule: wasmUrl,
      mainWorker: new URL(`${LOCAL_BASE}duckdb-browser-eh.worker.js`, location.origin).href,
    },
  };
}

export async function createBrowserDuckDB() {
  try {
    return await createFrom(await localBundles());
  } catch (local) {
    console.warn("DuckDB local bundle failed, trying CDN", local);
  }
  try {
    return await createFrom(duckdb.getJsDelivrBundles());
  } catch (first) {
    console.warn("DuckDB jsDelivr failed, trying unpkg", first);
    return await createFrom(unpkgBundles());
  }
}

async function createFrom(bundles: duckdb.DuckDBBundles) {
  const bundle = await duckdb.selectBundle(bundles);
  if (!bundle.mainWorker) throw new Error("duckdb-worker-unavailable");

  const workerUrl = URL.createObjectURL(
    new Blob([`importScripts(${JSON.stringify(bundle.mainWorker)});`], {
      type: "text/javascript",
    }),
  );
  const worker = new Worker(workerUrl);
  const logger = new duckdb.VoidLogger();
  const db = new duckdb.AsyncDuckDB(logger, worker);

  const LOAD_ERROR =
    "تعذّر تحميل محرك التحليل. تأكد من اتصالك بالإنترنت (مطلوب في أول زيارة فقط) ثم أعد المحاولة.";

  // إن فشل تحميل سكربت العامل (شبكة تحجب الـ CDN أو انقطاع) لا يرد العامل أبداً،
  // فتبقى instantiate معلّقة للأبد. نسابقها مع حدث الخطأ ومهلة زمنية.
  let onError: ((e: Event) => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const failFast = new Promise<never>((_, reject) => {
    onError = () => reject(new Error(LOAD_ERROR));
    worker.addEventListener("error", onError);
    timer = setTimeout(() => reject(new Error(LOAD_ERROR)), INIT_TIMEOUT_MS);
  });

  try {
    await Promise.race([db.instantiate(bundle.mainModule, bundle.pthreadWorker), failFast]);
    return { db, worker, workerUrl };
  } catch (error) {
    worker.terminate();
    URL.revokeObjectURL(workerUrl);
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    if (onError) worker.removeEventListener("error", onError);
    failFast.catch(() => undefined);
  }
}
