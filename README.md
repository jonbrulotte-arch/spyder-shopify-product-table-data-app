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

### Theme block settings

- **Chart handle** — blank shows every enabled chart whose tag rule matches the
  product (one block can serve hole saws, blades, bits…); set it to show only one chart.
- Heading size, alignment, font size, colors, margins.
- **Horizontal charts on mobile** — stack into two columns (default) or scroll sideways.

In the theme editor, a dashed note explains why nothing shows when a product
doesn't qualify. Shoppers see nothing at all.

## Project layout

```
app/lib/charts.ts              chart model, parsing, tag matching (shared, unit-tested)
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

Requires Node ≥ 22.12 and the [Shopify CLI](https://shopify.dev/docs/apps/tools/cli).

```bash
npm install
npm run dev          # shopify app dev — links/creates the app, starts tunnel, serves the extension
npm test             # unit tests
npm run typecheck
```

First `npm run dev` asks you to create or pick an app in your Partner/Dev
Dashboard and fills in `client_id` in `shopify.app.toml`.

## Hosting on Fly.io (SQLite)

The database only stores Shopify login sessions; chart data lives in Shopify
metafields, and the storefront never calls this server. One small machine plus
a 1 GB volume is enough.

1. `fly launch --no-deploy --copy-config` — use the name you put in `fly.toml`
   (replace both `REPLACE-ME`s first).
2. `fly volumes create data --size 1 --region yyz` (same region as `fly.toml`).
3. `fly secrets set SHOPIFY_API_KEY=... SHOPIFY_API_SECRET=...` (from the app's
   page in the Shopify developer dashboard).
4. `fly deploy`, then `fly scale count 1` — SQLite on a volume means exactly one machine.
5. In `shopify.app.toml` set `application_url` to `https://<app>.fly.dev`, set
   `automatically_update_urls_on_dev = false`, add
   `[auth] redirect_urls = ["https://<app>.fly.dev/auth/callback"]`, then
   `npm run deploy` (also publishes the theme block).

Migrations run automatically on start (`npm run docker-start`). The SQLite file
is at `/app/prisma/data/app.sqlite` on the volume (`prisma/data/` locally).

Scopes: `read_products` (to list metafield definitions and preview products).
Chart definitions are stored on the app installation, which needs no extra scope.
