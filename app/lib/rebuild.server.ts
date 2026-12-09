import { env } from "cloudflare:workers";
import { unauthenticated } from "../shopify.server";
import type { ChartConfig } from "./charts";
import type { Admin } from "./charts.server";
import { buildAndPublishPdf, markPdfStalled, rebuildAllGroupedCharts } from "./grouped.server";

/**
 * Background work for grouped charts, all in Workers KV (SESSIONS binding):
 *
 * - Automatic rebuilds: product webhooks only *flag* the shop
 *   (`rebuild-pending:<shop>`; Salsify syncs can fire thousands of webhooks).
 *   The Worker's cron trigger (wrangler.jsonc) rebuilds each flagged shop once.
 * - PDFs: rendering takes far more CPU than the tables, so it never runs inside
 *   a request the merchant is waiting on. Each PDF job writes
 *   `pdf-attempt:<shop>:<chart id>` first and deletes it when done. If
 *   Cloudflare kills the job (e.g. CPU limit), the key is left behind; the next
 *   cron run reports that on the chart page instead of failing silently.
 */
const PREFIX = "rebuild-pending:";
const ATTEMPT = "pdf-attempt:";
/** A job older than this without finishing was cut off. */
const STALLED_MS = 3 * 60 * 1000;

export const STALLED_MESSAGE =
  "Cloudflare stopped the PDF build before it finished, usually because the Worker ran out of CPU time. " +
  "Building a PDF needs the Cloudflare Workers Paid plan (the Free plan allows 10 ms of CPU per request). " +
  "The tables are not affected.";

export async function markRebuildPending(shop: string): Promise<void> {
  const key = PREFIX + shop;
  // Read before write: KV reads are cheap, writes are limited per day.
  if ((await env.SESSIONS.get(key)) !== null) return;
  await env.SESSIONS.put(key, new Date().toISOString());
}

/** Builds one chart's PDF, tracking the attempt so a killed job is noticed. */
export async function runPdfJob(admin: Admin, shop: string, chart: ChartConfig, installationId: string) {
  const key = `${ATTEMPT}${shop}:${chart.id}`;
  await env.SESSIONS.put(key, new Date().toISOString(), { expirationTtl: 7 * 24 * 3600 });
  try {
    const result = await buildAndPublishPdf(admin, chart, installationId);
    console.log(`PDF for ${shop} / ${chart.handle}:`, result.message);
  } catch (err) {
    console.error(`PDF for ${shop} / ${chart.handle} failed:`, err);
  } finally {
    await env.SESSIONS.delete(key);
  }
}

/** Cron: reports PDF jobs that never finished. */
async function reportStalledPdfJobs() {
  const list = await env.SESSIONS.list({ prefix: ATTEMPT });
  for (const { name } of list.keys) {
    const startedAt = await env.SESSIONS.get(name);
    if (startedAt && Date.now() - Date.parse(startedAt) < STALLED_MS) continue; // still running
    await env.SESSIONS.delete(name);
    const rest = name.slice(ATTEMPT.length);
    const sep = rest.lastIndexOf(":");
    const shop = rest.slice(0, sep);
    const chartId = rest.slice(sep + 1);
    try {
      const { admin } = await unauthenticated.admin(shop);
      await markPdfStalled(admin, chartId, STALLED_MESSAGE);
      console.warn(`PDF job for ${shop} / ${chartId} was cut off`);
    } catch (err) {
      console.error(`Could not record stalled PDF job ${name}:`, err);
    }
  }
}

export async function runPendingRebuilds(): Promise<void> {
  await reportStalledPdfJobs();

  const pending = await env.SESSIONS.list({ prefix: PREFIX });
  for (const { name } of pending.keys) {
    const shop = name.slice(PREFIX.length);
    // Clear first, so product changes made during the rebuild flag it again.
    await env.SESSIONS.delete(name);
    try {
      const { admin } = await unauthenticated.admin(shop);
      const { results, pdfCharts, installationId } = await rebuildAllGroupedCharts(admin);
      console.log(`Grouped chart rebuild for ${shop}:`, JSON.stringify(results));
      if (results.some((r) => !r.ok)) await env.SESSIONS.put(name, new Date().toISOString());
      // Tables are saved; PDFs last, so a killed PDF job can't lose them.
      for (const chart of pdfCharts) await runPdfJob(admin, shop, chart, installationId);
    } catch (err) {
      console.error(`Grouped chart rebuild failed for ${shop}:`, err);
      // A missing session means the app was uninstalled; don't retry forever.
      if (!/session/i.test(String((err as Error)?.message))) {
        await env.SESSIONS.put(name, new Date().toISOString());
      }
    }
  }
}
