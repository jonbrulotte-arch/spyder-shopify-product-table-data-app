@AGENTS.md

## Project notes

- Chart definitions are stored as JSON in the app-installation metafield `chart_manager.charts`; the theme block reads it via `app.metafields`.
- Icons are stored in `chart_manager.icons`; header→icon matching exists in `app/lib/icons.ts` and `snippets/pdc-chart.liquid`. Keep them in sync.
- Scopes live in both `shopify.app.toml` and `SCOPES` in `wrangler.jsonc`.
- Parsing and tag-matching rules exist twice: `app/lib/charts.ts` (admin preview) and `extensions/product-data-chart/` Liquid (storefront). Keep them in sync.
- Run `npm test` and `npm run typecheck` before committing.
- Hosted on Cloudflare Workers (`wrangler.jsonc`, `workers/app.ts`). Sessions are in Workers KV (`SESSIONS` binding); config is read from `cloudflare:workers` `env`, not `process.env`. No Node-only APIs in server code.
- Run `npx eslint app tests workers --ext .ts,.tsx`.
- Grouped charts (`type: "grouped"`) are built server-side by `app/lib/grouped.ts` into `chart_manager.grouped_<id>`; `blocks/grouped-data-chart.liquid` only renders. Rebuilds: on save, "Rebuild now", and the cron in `workers/app.ts` for shops flagged by `webhooks.products`.
- Grouped charts also publish a tagged PDF/UA PDF (`app/lib/pdf/`) to Shopify Files on rebuild. Draw only through `Tagger.content` / `Tagger.artifact` so everything stays tagged; run `npm test` (tests/pdf.test.ts checks the structure).
- Accessibility (WCAG 2.1 AA) is a requirement for storefront blocks, admin UI and the PDF: tables need a name (caption/aria-labelledby) and scoped headers, scroll wrappers are focusable regions, decorative icons are hidden, empty cells say "No data".
