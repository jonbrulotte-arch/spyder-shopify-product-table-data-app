@AGENTS.md

## Project notes

- Chart definitions are stored as JSON in the app-installation metafield `chart_manager.charts`; the theme block reads it via `app.metafields`.
- Parsing and tag-matching rules exist twice: `app/lib/charts.ts` (admin preview) and `extensions/product-data-chart/` Liquid (storefront). Keep them in sync.
- Run `npm test`, `npm run typecheck` and `npx eslint app tests --ext .ts,.tsx` before committing.
