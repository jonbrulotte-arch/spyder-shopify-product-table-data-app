/**
 * Grouped charts: one row per product (SKU), grouped into tables by a primary
 * metafield (e.g. Tooth Material) and an optional secondary metafield
 * (e.g. Product Category).
 *
 * Liquid can't search products, so the app builds the tables (this file) and
 * saves the result to the app-installation metafield
 * `chart_manager.grouped_<chart id>`; the "Grouped Data Chart" theme block only
 * renders it. Pure functions: no Shopify calls here.
 */
import {
  matchesTags,
  metafieldEntries,
  parseEntries,
  type ChartConfig,
} from "./charts";

export const GROUPED_KEY_PREFIX = "grouped_";
export const groupedDataKey = (chartId: string) => `${GROUPED_KEY_PREFIX}${chartId}`;

export interface MetafieldValue {
  type: string;
  value: string;
  /** Set when the metafield references a metaobject. */
  displayName?: string | null;
}

/** One product as fetched from the Admin API. */
export interface SourceProduct {
  title: string;
  handle: string;
  sku: string;
  tags: string[];
  data: MetafieldValue | null;
  primary: MetafieldValue | null;
  secondary: MetafieldValue | null;
  diameter: MetafieldValue | null;
}

export interface GroupedRow {
  sku: string;
  diameter: string;
  title: string;
  url: string;
  /** One value per entry in the table's `columns` ("" when the product has none). */
  values: string[];
}

export interface GroupedTable {
  primary: string;
  secondary: string;
  /** Raw header text (e.g. "SOFTWOOD"); case formatting happens in the theme. */
  columns: string[];
  rows: GroupedRow[];
}

export interface GroupedData {
  version: 1;
  chart_id: string;
  built_at: string;
  product_count: number;
  skipped_no_data: number;
  skipped_no_group: number;
  groups: GroupedTable[];
}

/** Human-readable text of a metafield value (lists joined, references by display name). */
export function metafieldText(mf: MetafieldValue | null | undefined): string {
  if (!mf) return "";
  if (mf.displayName) return mf.displayName.trim();
  if (mf.type === "dimension") {
    try {
      const { value, unit } = JSON.parse(mf.value) as { value: number; unit: string };
      const short: Record<string, string> = { INCHES: "in", MILLIMETERS: "mm", CENTIMETERS: "cm", FEET: "ft", METERS: "m" };
      return `${value}${short[unit] ? ` ${short[unit]}` : ""}`;
    } catch {
      return mf.value;
    }
  }
  return metafieldEntries(mf.type, mf.value)
    .map((v) => v.trim())
    .filter(Boolean)
    .join(", ");
}

/**
 * Parses sizes like `3/4`, `1 1/8`, `1-1/8"`, `2`, `1.5 in` into a number for
 * sorting. Returns NaN when there's no number.
 */
export function parseSize(input: string): number {
  const s = input.replace(/["”″]|in\.?$|inch(es)?$/gi, "").trim();
  const mixed = s.match(/^(\d+)[\s-]+(\d+)\s*\/\s*(\d+)/);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const frac = s.match(/^(\d+)\s*\/\s*(\d+)/);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  const num = s.match(/^\d+(\.\d+)?/);
  return num ? Number(num[0]) : NaN;
}

export function formatNumber(value: string, mode: ChartConfig["number_format"]): string {
  const v = value.trim();
  if (mode !== "thousands" || !/^\d{4,}(\.\d+)?$/.test(v)) return v;
  const [int, dec] = v.split(".");
  return int.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (dec ? `.${dec}` : "");
}

const lower = (s: string) => s.trim().toLowerCase();
const natural = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Index in a preferred-order list (case-insensitive), or Infinity. */
function rank(list: string[], value: string): number {
  const i = list.findIndex((x) => lower(x) === lower(value));
  return i === -1 ? Number.POSITIVE_INFINITY : i;
}

/** Comparator on preferred-order rank (Infinity - Infinity would be NaN). */
function byRank(list: string[], a: string, b: string): number {
  const ra = rank(list, a);
  const rb = rank(list, b);
  return ra === rb ? 0 : ra < rb ? -1 : 1;
}

export function buildGroupedData(
  chart: ChartConfig,
  products: SourceProduct[],
  now = new Date(),
): GroupedData {
  // Columns in first-seen order across ALL products, so every group's columns
  // share one consistent order; column_order overrides it.
  const columnOrder: string[] = [];
  const seenColumns = new Set<string>();

  interface Pending {
    primary: string;
    secondary: string;
    columnKeys: Set<string>;
    rows: { sku: string; diameter: string; title: string; url: string; values: Map<string, string> }[];
  }
  const groups = new Map<string, Pending>();
  let skippedNoData = 0;
  let skippedNoGroup = 0;
  let count = 0;

  for (const p of products) {
    if (!matchesTags(chart, p.tags)) continue;
    const entries = p.data
      ? parseEntries(metafieldEntries(p.data.type, p.data.value), chart.delimiter)
      : [];
    if (entries.length === 0) {
      skippedNoData++;
      continue;
    }
    const primary = metafieldText(p.primary);
    if (!primary) {
      skippedNoGroup++;
      continue;
    }
    const secondary = chart.secondary_key ? metafieldText(p.secondary) : "";

    const values = new Map<string, string>();
    for (const { header, value } of entries) {
      const k = lower(header);
      if (!k || values.has(k)) continue;
      values.set(k, formatNumber(value, chart.number_format));
      if (!seenColumns.has(k)) {
        seenColumns.add(k);
        columnOrder.push(header.trim());
      }
    }

    const gKey = `${lower(primary)}\u0000${lower(secondary)}`;
    let g = groups.get(gKey);
    if (!g) {
      g = { primary, secondary, columnKeys: new Set(), rows: [] };
      groups.set(gKey, g);
    }
    for (const k of values.keys()) g.columnKeys.add(k);
    g.rows.push({
      sku: p.sku,
      diameter: chart.diameter_key ? metafieldText(p.diameter) : "",
      title: p.title,
      url: `/products/${p.handle}`,
      values,
    });
    count++;
  }

  // Stable sort: preferred columns first, the rest keep first-seen order.
  const orderedColumns = [...columnOrder].sort((a, b) =>
    byRank(chart.column_order, a, b),
  );

  const tables: GroupedTable[] = [...groups.values()].map((g) => {
    const columns = orderedColumns.filter((c) => g.columnKeys.has(lower(c)));
    const rows = g.rows
      .sort((a, b) => {
        const da = parseSize(a.diameter);
        const db = parseSize(b.diameter);
        if (!Number.isNaN(da) || !Number.isNaN(db)) {
          if (Number.isNaN(da)) return 1;
          if (Number.isNaN(db)) return -1;
          if (da !== db) return da - db;
        }
        return natural.compare(a.sku, b.sku);
      })
      .map((r) => ({
        sku: r.sku,
        diameter: r.diameter,
        title: r.title,
        url: r.url,
        values: columns.map((c) => r.values.get(lower(c)) ?? ""),
      }));
    return { primary: g.primary, secondary: g.secondary, columns, rows };
  });

  tables.sort(
    (a, b) =>
      byRank(chart.group_order, a.primary, b.primary) ||
      natural.compare(a.primary, b.primary) ||
      natural.compare(a.secondary, b.secondary),
  );

  return {
    version: 1,
    chart_id: chart.id,
    built_at: now.toISOString(),
    product_count: count,
    skipped_no_data: skippedNoData,
    skipped_no_group: skippedNoGroup,
    groups: tables,
  };
}

/** Smaller copy of a build for the admin preview (row-capped per table). */
export interface GroupedPreview extends Omit<GroupedData, "groups"> {
  groups: (GroupedTable & { total_rows: number })[];
}

export function trimForPreview(
  data: GroupedData | null,
  maxRows = 25,
): GroupedPreview | null {
  if (!data) return null;
  return {
    ...data,
    groups: data.groups.map((g) => ({
      ...g,
      rows: g.rows.slice(0, maxRows),
      total_rows: g.rows.length,
    })),
  };
}
