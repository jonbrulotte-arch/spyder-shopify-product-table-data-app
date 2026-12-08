import type { Config } from "@react-router/dev/config";

export default {
  ssr: true,
  // Required by @cloudflare/vite-plugin: run the server build in the Workers runtime.
  future: { v8_viteEnvironmentApi: true },
} satisfies Config;
