/// <reference types="vite/client" />

// Secrets and optional vars not listed in wrangler.jsonc (so `wrangler types` can't see them).
declare namespace Cloudflare {
  interface Env {
    SHOPIFY_API_KEY: string;
    SHOPIFY_API_SECRET: string;
    SHOP_CUSTOM_DOMAIN?: string;
  }
}
