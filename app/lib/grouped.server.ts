import { CHART_NAMESPACE, type ChartConfig } from "./charts";
import { gql, loadAppJson, loadStore, saveAppJson, type Admin } from "./charts.server";
import {
  buildGroupedData,
  groupedDataKey,
  type GroupedData,
  type MetafieldValue,
  type SourceProduct,
} from "./grouped";

// ~12 cost points per product (4 metafields + references + first variant); 50 keeps
// each query well under the Admin API's 1,000-point limit.
const PAGE_SIZE = 50;
/** Safety cap: 200 pages × 50 = 10,000 products per chart. */
const MAX_PAGES = 200;

type RawMetafield = {
  type: string;
  value: string;
  reference?: { displayName?: string | null } | null;
} | null;

interface RawProduct {
  title: string;
  handle: string;
  tags: string[];
  data: RawMetafield;
  primary: RawMetafield;
  secondary: RawMetafield;
  diameter: RawMetafield;
  variants: { nodes: { sku: string | null }[] };
}

const toValue = (m: RawMetafield): MetafieldValue | null =>
  m ? { type: m.type, value: m.value, displayName: m.reference?.displayName ?? null } : null;

/**
 * Admin search query for candidate products. Only ACTIVE products are used.
 * "Tag is exactly" rules are pushed into the search; "contains" rules can't be
 * expressed in Shopify search, so those are filtered after fetching.
 */
export function productSearchQuery(chart: ChartConfig): string {
  const parts = ["status:active"];
  if (chart.tag_match === "equals" && chart.tags.length) {
    const tags = chart.tags.map((t) => `tag:"${t.replace(/["\\]/g, "\\$&")}"`);
    parts.push(`(${tags.join(" OR ")})`);
  }
  return parts.join(" AND ");
}

async function fetchProducts(admin: Admin, chart: ChartConfig): Promise<SourceProduct[]> {
  // Optional metafields fall back to the data metafield; their values are ignored then.
  const ns = (n: string, k: string) => (k ? n : chart.namespace);
  const key = (k: string) => k || chart.key;
  const out: SourceProduct[] = [];
  let after: string | null = null;

  for (let page = 0; page < MAX_PAGES; page++) {
    const data: {
      products: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: RawProduct[];
      };
    } = await gql(
      admin,
      `#graphql
      query GroupedChartProducts(
        $first: Int!, $after: String, $query: String,
        $dataNs: String!, $dataKey: String!,
        $primaryNs: String!, $primaryKey: String!,
        $secondaryNs: String!, $secondaryKey: String!,
        $diameterNs: String!, $diameterKey: String!
      ) {
        products(first: $first, after: $after, query: $query, sortKey: ID) {
          pageInfo { hasNextPage endCursor }
          nodes {
            title
            handle
            tags
            data: metafield(namespace: $dataNs, key: $dataKey) { type value }
            primary: metafield(namespace: $primaryNs, key: $primaryKey) {
              type value reference { ... on Metaobject { displayName } }
            }
            secondary: metafield(namespace: $secondaryNs, key: $secondaryKey) {
              type value reference { ... on Metaobject { displayName } }
            }
            diameter: metafield(namespace: $diameterNs, key: $diameterKey) {
              type value reference { ... on Metaobject { displayName } }
            }
            variants(first: 1) { nodes { sku } }
          }
        }
      }`,
      {
        first: PAGE_SIZE,
        after,
        query: productSearchQuery(chart),
        dataNs: chart.namespace,
        dataKey: chart.key,
        primaryNs: chart.primary_namespace,
        primaryKey: chart.primary_key,
        secondaryNs: ns(chart.secondary_namespace, chart.secondary_key),
        secondaryKey: key(chart.secondary_key),
        diameterNs: ns(chart.diameter_namespace, chart.diameter_key),
        diameterKey: key(chart.diameter_key),
      },
    );

    for (const p of data.products.nodes) {
      out.push({
        title: p.title,
        handle: p.handle,
        tags: p.tags,
        sku: p.variants.nodes[0]?.sku || "",
        data: toValue(p.data),
        primary: toValue(p.primary),
        secondary: toValue(p.secondary),
        diameter: toValue(p.diameter),
      });
    }
    if (!data.products.pageInfo.hasNextPage) break;
    after = data.products.pageInfo.endCursor;
  }
  return out;
}

/** Fetches products and builds the tables, without saving. */
export async function buildGroupedChart(admin: Admin, chart: ChartConfig): Promise<GroupedData> {
  const products = await fetchProducts(admin, chart);
  return buildGroupedData(chart, products);
}

/** Builds and saves one grouped chart's tables for the theme block. */
export async function rebuildGroupedChart(
  admin: Admin,
  chart: ChartConfig,
  installationId: string,
): Promise<GroupedData> {
  const built = await buildGroupedChart(admin, chart);
  await saveAppJson(admin, installationId, groupedDataKey(chart.id), built);
  return built;
}

/** Rebuilds every grouped chart in the store. Returns per-chart results. */
export async function rebuildAllGroupedCharts(admin: Admin) {
  const { store, installationId } = await loadStore(admin);
  const results: { chart: string; ok: boolean; message: string }[] = [];
  for (const chart of store.charts) {
    if (chart.type !== "grouped") continue;
    try {
      const built = await rebuildGroupedChart(admin, chart, installationId);
      results.push({
        chart: chart.name,
        ok: true,
        message: `${built.groups.length} tables, ${built.product_count} products`,
      });
    } catch (err) {
      results.push({ chart: chart.name, ok: false, message: (err as Error).message });
    }
  }
  return results;
}

/** Last saved build for a chart (for status display), or null. */
export async function loadGroupedData(
  admin: Admin,
  chartId: string,
): Promise<GroupedData | null> {
  const { value } = await loadAppJson(admin, groupedDataKey(chartId));
  if (!value) return null;
  try {
    return JSON.parse(value) as GroupedData;
  } catch {
    return null;
  }
}

/** Removes a deleted chart's saved tables. */
export async function deleteGroupedData(admin: Admin, installationId: string, chartId: string) {
  try {
    await gql(
      admin,
      `#graphql
      mutation DeleteGroupedData($metafields: [MetafieldIdentifierInput!]!) {
        metafieldsDelete(metafields: $metafields) { userErrors { message } }
      }`,
      {
        metafields: [
          { ownerId: installationId, namespace: CHART_NAMESPACE, key: groupedDataKey(chartId) },
        ],
      },
    );
  } catch (err) {
    console.warn("Could not delete grouped chart data", chartId, err);
  }
}
