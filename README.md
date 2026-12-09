# Product Data Charts (Shopify app)

Manage product spec charts — starting with **Maximum RPM** for hole saws — from
data already stored in a product metafield (synced from Salsify), and show them
on product pages via a theme app block that only appears for products with the
right tags.

## How it works

```
Salsify ──► product metafield (list.single_line_text_field)
              ["CERAMIC TILE: 175", "MARBLE / GRANITE: 80", …]
                                │
Admin app ──► chart definitions (name, metafield, delimiter, tag rule, display)
              saved to app-installation metafield  chart_manager.charts (JSON)
                                │
Theme app block "Product Data Chart"
  reads app.metafields.chart_manager.charts + product.metafields[ns][key]
  ├─ tag rule doesn't match / no data → renders nothing
  └─ match → splits each entry on the first ": " → header / value table
```

No app-server calls happen on the storefront: everything is Liquid, so it's
fast and cached with the page.

### Chart settings (admin)

| Setting | Purpose |
| --- | --- |
| Name / handle | Internal name; handle lets a block target one chart |
| Product metafield | `namespace.key` of the multi-value text metafield (picker lists your product metafield definitions) |
| Delimiter | Splits header from value; default `": "`, first occurrence only |
| Product tags + match mode | Show when **any** product tag *contains* (or *equals*) one of these, case-insensitive. Blank = any product with data |
| Layout | Horizontal (headers across, values beneath) or vertical (two columns) |
| Header text | As stored / Title Case / UPPERCASE |
| Value suffix, footnote, heading | Optional display extras |
| Enabled | Kill switch |

The editor has a live preview: pick any product to see its parsed data and
whether the tag rule matches.

### Icons

**Icons** in the app nav lets you upload an image (PNG, JPG, WebP, GIF or SVG,
≤ 2 MB) to Shopify Files and assign it to one or more header values, e.g.
`CERAMIC TILE` and `PORCELAIN TILE`. Matching is exact after trimming and
ignoring case; each header value belongs to at most one icon. Icons are stored
in the app-installation metafield `chart_manager.icons` (JSON, with the CDN URL),
and appear on every chart:

- Horizontal charts: an icon row above the table, each icon centered over its header.
- Vertical / mobile-stacked charts: an icon column left of the headers.

The chart editor preview shows them too. Block settings control visibility, size and spacing.

### Theme block settings

- **Chart handle** — blank shows every enabled chart whose tag rule matches the
  product (one block can serve hole saws, blades, bits…); set it to show only one chart.
- **Size and position**: full width, fit to content, or a custom maximum width; left / center / right.
- Heading font size, alignment, color and HTML tag; header and value font sizes, header weight, row height, corner radius, colors, margins.
- **Horizontal charts on mobile** — stack into two columns (default) or scroll sideways.

In the theme editor, a dashed note explains why nothing shows when a product
doesn't qualify. Shoppers see nothing at all.

### Grouped charts (page block)

A second chart type for overview pages, e.g. "Maximum RPM by tooth material":
one table per unique **primary + secondary** metafield value (e.g. Tooth
Material = Bi-Metal, Product Category = Metal & Wood), one row per product
(SKU = first variant SKU, plus an optional Diameter metafield), and a column
per header in the same `MATERIAL: RPM` metafield.

Liquid can't search products, so the app builds the tables server-side:

```
Admin API (products matching the tag rule, status:active)
   └─► app/lib/grouped.ts  group · sort by diameter · order columns
          └─► app-installation metafield chart_manager.grouped_<chart id> (JSON)
                 └─► theme block "Grouped Data Chart" (page templates only)
```

Rebuilds happen when the chart is saved, on **Rebuild now**, and automatically:
`products/*` webhooks set a KV flag and a Worker cron (every 10 min) rebuilds
the shop's grouped charts. Tag rule "equals" filters in the Admin search query
(fast); "contains" reads every active product. Large catalogs need the Workers
Paid plan (CPU time and subrequest limits).

**Table names.** After a build, the chart page lists every table it found
(e.g. "Tungsten Carbide — Deep Cut, Wood / Masonry / Plastics") with a field to
rename it. Names are saved in the chart (`group_names`), matched to the
primary + secondary values (case-insensitive), so they survive rebuilds; names
for tables that disappear are kept until removed.

**Build report.** Each build also saves `chart_manager.grouped_<id>_report`
(admin only; the storefront never reads it). The chart page lists every
tag-matched product that was left out (no RPM data, values without the
delimiter, no primary group) or included with gaps (no secondary group,
diameter or SKU), with a link to the product and a CSV download.
**Check a product** looks up any SKU or title, of any status, and walks through
each rule: status, tag rule, data, groups, diameter, SKU.

Grouped-chart settings: primary/secondary/diameter metafields, SKU and Diameter
column labels, column order and group order (one per line; unlisted ones follow
in first-seen / alphabetical order), and number format (`4200` → `4,200`).

## Project layout

```
workers/app.ts                 Cloudflare Worker entry
wrangler.jsonc                 Worker config (vars, KV binding)
app/lib/charts.ts              chart model, parsing, tag matching (shared, unit-tested)
app/lib/icons.ts               icon model + header matching (shared, unit-tested)
app/lib/icons.server.ts        icon storage + Shopify Files upload
app/routes/app.icons.*.tsx     icon list / editor
app/lib/grouped.ts             grouped chart builder (shared, unit-tested)
app/lib/grouped.server.ts      fetch products + save built tables
app/lib/rebuild.server.ts      cron: rebuild shops flagged by product webhooks
app/components/GroupedChart.tsx grouped chart settings + preview
app/lib/charts.server.ts       Admin GraphQL: load/save charts, metafield definitions, preview
app/routes/app._index.tsx      chart list
app/routes/app.charts.$id.tsx  create / edit / delete + live preview
app/routes/app.preview.tsx     preview data resource route
app/routes/app.setup.tsx       theme setup guide + "add block" deep link
extensions/product-data-chart/ theme app extension (block, snippet, CSS)
tests/charts.test.ts           unit tests
```

`app/lib/charts.ts` and `extensions/product-data-chart/**/*.liquid` implement
the same parsing and tag rules — change both together.

## Development

Requires Node ≥ 22.12. The Shopify CLI and Wrangler (Cloudflare's CLI) are installed with the project by `npm install`.

```bash
npm install
npm run dev          # shopify app dev — links/creates the app, starts tunnel, serves the extension
npm test             # unit tests
npm run typecheck
```

First `npm run dev` asks you to create or pick an app in your Partner/Dev
Dashboard and fills in `client_id` in `shopify.app.toml`.

## Hosting on Cloudflare Workers

The admin app runs as a Cloudflare Worker. Shopify login sessions are stored in
**Workers KV**; there is no SQL database. Chart data lives in Shopify
metafields, and the storefront block is hosted by Shopify, so the Worker only
serves the admin UI, OAuth and webhooks. This is comfortably within the Workers free plan.

One-time setup (run from the repo, logged in with `npx wrangler login`):

1. Create the session store and paste the printed `id` into `wrangler.jsonc`:
   `npx wrangler kv namespace create SESSIONS`
2. In `wrangler.jsonc`, set `SHOPIFY_APP_URL` to the Worker's URL
   (`https://product-data-charts.<your-subdomain>.workers.dev`, or a custom domain).
3. Add the secrets (from the app's page in the Shopify developer dashboard):
   `npx wrangler secret put SHOPIFY_API_KEY` and `npx wrangler secret put SHOPIFY_API_SECRET`
4. Deploy the Worker: `npm run deploy:worker`
5. In `shopify.app.toml` set `application_url` to the same URL, set
   `automatically_update_urls_on_dev = false`, add
   `[auth] redirect_urls = ["https://<worker-url>/auth/callback"]`, then
   `npm run deploy` (publishes app config + the theme block).

Later code changes: `npm run deploy:worker` (Worker) and/or `npm run deploy`
(theme block / app config).

Local dev is unchanged: `npm run dev` runs the Worker in a local Workers
runtime with a simulated KV; `vite.config.ts` passes the Shopify CLI's
credentials in as Worker vars (dev only, never into the build).
After editing `wrangler.jsonc`, run `npm run cf-typegen` to refresh `worker-configuration.d.ts`.

Scopes: `read_products` (to list metafield definitions and preview products) and `write_files` (icon uploads). Keep `shopify.app.toml` and `SCOPES` in `wrangler.jsonc` in sync.
Chart definitions are stored on the app installation, which needs no extra scope.
