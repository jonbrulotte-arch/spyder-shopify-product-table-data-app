import { env } from "cloudflare:workers";
import { unauthenticated } from "../shopify.server";
import { rebuildAllGroupedCharts } from "./grouped.server";

/**
 * Automatic rebuilds of grouped charts.
 *
 * Product webhooks only *flag* the shop in KV (Salsify syncs can fire thousands
 * of webhooks; rebuilding on each would be wasteful). The Worker's cron trigger
 * (wrangler.jsonc → triggers.crons) then rebuilds every flagged shop once.
 */
const PREFIX = "rebuild-pending:";

export async function markRebuildPending(shop: string): Promise<void> {
  const key = PREFIX + shop;
  // Read before write: KV reads are cheap, writes are limited per day.
  if ((await env.SESSIONS.get(key)) !== null) return;
  await env.SESSIONS.put(key, new Date().toISOString());
}

export async function runPendingRebuilds(): Promise<void> {
  const pending = await env.SESSIONS.list({ prefix: PREFIX });
  for (const { name } of pending.keys) {
    const shop = name.slice(PREFIX.length);
    // Clear first, so product changes made during the rebuild flag it again.
    await env.SESSIONS.delete(name);
    try {
      const { admin } = await unauthenticated.admin(shop);
      const results = await rebuildAllGroupedCharts(admin);
      console.log(`Grouped chart rebuild for ${shop}:`, JSON.stringify(results));
      if (results.some((r) => !r.ok)) await env.SESSIONS.put(name, new Date().toISOString());
    } catch (err) {
      console.error(`Grouped chart rebuild failed for ${shop}:`, err);
      // A missing session means the app was uninstalled; don't retry forever.
      if (!/session/i.test(String((err as Error)?.message))) {
        await env.SESSIONS.put(name, new Date().toISOString());
      }
    }
  }
}
