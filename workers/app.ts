import { createRequestHandler } from "react-router";
import { runPendingRebuilds } from "../app/lib/rebuild.server";

declare module "react-router" {
  export interface AppLoadContext {
    cloudflare: { env: Env; ctx: ExecutionContext };
  }
}

const requestHandler = createRequestHandler(
  () => import("virtual:react-router/server-build"),
  import.meta.env.MODE,
);

export default {
  async fetch(request, env, ctx) {
    return requestHandler(request, { cloudflare: { env, ctx } });
  },
  // Cron trigger (wrangler.jsonc): rebuild grouped charts for shops whose products changed.
  async scheduled(_controller, _env, ctx) {
    ctx.waitUntil(runPendingRebuilds());
  },
} satisfies ExportedHandler<Env>;
