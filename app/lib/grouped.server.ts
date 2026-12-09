import { CHART_NAMESPACE, type ChartConfig } from "./charts";
import { gql, loadAppJson, loadStore, saveAppJson, type Admin } from "./charts.server";
import { loadBranding } from "./branding.server";
import { deleteShopifyFile } from "./files.server";
import { publishChartPdf } from "./pdf.server";
import {
  buildGrouped,
  diagnoseProduct,
  groupedDataKey,
  groupedReportKey,
  type BuildReport,
  type Diagnosis,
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
  id: string;
  status: string;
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

const numericId = (gid: string) => gid.split("/").pop() ?? "";

async function fetchProducts(
  admin: Admin,
  chart: ChartConfig,
  { query = productSearchQuery(chart), pageSize = PAGE_SIZE, maxPages = MAX_PAGES } = {},
): Promise<SourceProduct[]> {
  // Optional metafields fall back to the data metafield; their values are ignored then.
  const ns = (n: string, k: string) => (k ? n : chart.namespace);
  const key = (k: string) => k || chart.key;
  const out: SourceProduct[] = [];
  let after: string | null = null;

  for (let page = 0; page < maxPages; page++) {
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
            id
            status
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
        first: pageSize,
        after,
        query,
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
        id: numericId(p.id),
        status: p.status,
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

/** Fetches products and builds the tables + report, without saving. */
export async function buildGroupedChart(admin: Admin, chart: ChartConfig) {
  const products = await fetchProducts(admin, chart);
  return buildGrouped(chart, products);
}

/**
 * Builds and saves one grouped chart's tables (for the theme) and report (for
 * the admin). Fast enough for a request. The PDF is NOT built here: it takes
 * far more CPU, so callers run `buildAndPublishPdf` separately (after the
 * response, or in the cron), and a PDF problem can never lose the tables.
 */
export async function rebuildGroupedChart(
  admin: Admin,
  chart: ChartConfig,
  installationId: string,
): Promise<{ data: GroupedData; report: BuildReport }> {
  const built = await buildGroupedChart(admin, chart);
  const previous = await loadGroupedData(admin, chart.id);

  if (needsPdf(chart, built.data)) {
    // Keep serving the previous PDF until the new one is ready.
    if (previous?.pdf) built.data.pdf = previous.pdf;
    built.data.pdf_pending = new Date().toISOString();
  } else if (previous?.pdf?.file_id) {
    await deleteShopifyFile(admin, previous.pdf.file_id);
  }

  await saveAppJson(admin, installationId, groupedDataKey(chart.id), built.data);
  await saveAppJson(admin, installationId, groupedReportKey(chart.id), built.report);
  return built;
}

export const needsPdf = (chart: ChartConfig, data: Pick<GroupedData, "groups">) =>
  chart.pdf_enabled && data.groups.length > 0;

/**
 * Renders the chart's PDF from its saved tables and publishes it. Errors are
 * recorded on the chart (shown in the admin) rather than thrown.
 */
export async function buildAndPublishPdf(
  admin: Admin,
  chart: ChartConfig,
  installationId: string,
): Promise<{ ok: boolean; message: string }> {
  const data = await loadGroupedData(admin, chart.id);
  if (!data || !needsPdf(chart, data)) return { ok: true, message: "No PDF needed" };
  const report = await loadGroupedReport(admin, chart.id);
  let result: { ok: boolean; message: string };
  try {
    const { branding } = await loadBranding(admin);
    data.pdf = await publishChartPdf(admin, chart, data, branding, data.pdf);
    if (report) delete report.pdf_error;
    result = { ok: true, message: `PDF ${data.pdf.size} bytes` };
  } catch (err) {
    console.warn("PDF build failed", chart.id, err);
    if (report) report.pdf_error = (err as Error).message;
    result = { ok: false, message: (err as Error).message };
  }
  delete data.pdf_pending;
  await saveAppJson(admin, installationId, groupedDataKey(chart.id), data);
  if (report) await saveAppJson(admin, installationId, groupedReportKey(chart.id), report);
  return result;
}

/** Records that a PDF build was cut off (e.g. the Worker hit its CPU limit). */
export async function markPdfStalled(admin: Admin, chartId: string, message: string) {
  const [data, report] = await Promise.all([loadGroupedData(admin, chartId), loadGroupedReport(admin, chartId)]);
  const { installationId } = await loadAppJson(admin, groupedDataKey(chartId));
  if (data) {
    delete data.pdf_pending;
    await saveAppJson(admin, installationId, groupedDataKey(chartId), data);
  }
  if (report) {
    report.pdf_error = message;
    await saveAppJson(admin, installationId, groupedReportKey(chartId), report);
  }
}

export interface ProductCheck {
  id: string;
  title: string;
  status: string;
  sku: string;
  tags: string[];
  /** The searched SKU belongs to a variant other than the first. */
  skuNotFirst: boolean;
  diagnosis: Diagnosis;
}

/**
 * Explains why products (found by SKU, any status) are or aren't in a chart's
 * tables, using the same rules as the build.
 */
export async function checkProducts(
  admin: Admin,
  chart: ChartConfig,
  term: string,
): Promise<ProductCheck[]> {
  const t = term.trim().replace(/["\\]/g, "\\$&");
  if (!t) return [];
  let bySku = true;
  let products = await fetchProducts(admin, chart, { query: `sku:"${t}"`, pageSize: 10, maxPages: 1 });
  if (products.length === 0) {
    bySku = false;
    products = await fetchProducts(admin, chart, { query: `title:"${t}"`, pageSize: 10, maxPages: 1 });
  }
  const wanted = term.trim().toLowerCase();
  return products.map((p) => ({
    id: p.id ?? "",
    title: p.title,
    status: p.status ?? "",
    sku: p.sku,
    tags: p.tags,
    skuNotFirst: bySku && p.sku.toLowerCase() !== wanted,
    diagnosis: diagnoseProduct(chart, p),
  }));
}

/** Rebuilds every grouped chart's tables. Returns per-chart results and the charts that need a PDF. */
export async function rebuildAllGroupedCharts(admin: Admin) {
  const { store, installationId } = await loadStore(admin);
  const results: { chart: string; ok: boolean; message: string }[] = [];
  const pdfCharts: ChartConfig[] = [];
  for (const chart of store.charts) {
    if (chart.type !== "grouped") continue;
    try {
      const built = await rebuildGroupedChart(admin, chart, installationId);
      if (needsPdf(chart, built.data)) pdfCharts.push(chart);
      results.push({
        chart: chart.name,
        ok: true,
        message: `${built.data.groups.length} tables, ${built.data.product_count} products`,
      });
    } catch (err) {
      results.push({ chart: chart.name, ok: false, message: (err as Error).message });
    }
  }
  return { results, pdfCharts, installationId };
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

/** Last saved build report, or null. */
export async function loadGroupedReport(
  admin: Admin,
  chartId: string,
): Promise<BuildReport | null> {
  const { value } = await loadAppJson(admin, groupedReportKey(chartId));
  if (!value) return null;
  try {
    return JSON.parse(value) as BuildReport;
  } catch {
    return null;
  }
}

/** Removes a deleted chart's saved tables, report and PDF. */
export async function deleteGroupedData(admin: Admin, installationId: string, chartId: string) {
  const pdf = (await loadGroupedData(admin, chartId))?.pdf;
  if (pdf?.file_id) await deleteShopifyFile(admin, pdf.file_id);
  try {
    await gql(
      admin,
      `#graphql
      mutation DeleteGroupedData($metafields: [MetafieldIdentifierInput!]!) {
        metafieldsDelete(metafields: $metafields) { userErrors { message } }
      }`,
      {
        metafields: [groupedDataKey(chartId), groupedReportKey(chartId)].map((key) => ({
          ownerId: installationId,
          namespace: CHART_NAMESPACE,
          key,
        })),
      },
    );
  } catch (err) {
    console.warn("Could not delete grouped chart data", chartId, err);
  }
}
