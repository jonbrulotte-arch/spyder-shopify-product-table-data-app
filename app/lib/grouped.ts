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
  customGroupName,
  groupKey,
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
  /** Numeric product ID (for admin links); optional in tests. */
  id?: string;
  /** ACTIVE / DRAFT / ARCHIVED; builds only fetch ACTIVE. */
  status?: string;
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
  /** Custom name from the chart's group_names ("" = use primary — secondary). */
  title: string;
  /** Raw header text (e.g. "SOFTWOOD"); case formatting happens in the theme. */
  columns: string[];
  rows: GroupedRow[];
}

/** The downloadable PDF of a grouped chart, in Shopify Files. */
export interface GroupedPdf {
  url: string;
  file_id: string;
  /** Bytes. */
  size: number;
  built_at: string;
}

export interface GroupedData {
  version: 1;
  /** Set when the chart's PDF option is on and the PDF was published. */
  pdf?: GroupedPdf;
  /** When a new PDF was queued; cleared when it's published or fails. */
  pdf_pending?: string;
  chart_id: string;
  built_at: string;
  product_count: number;
  skipped_no_data: number;
  skipped_no_group: number;
  groups: GroupedTable[];
}

export const groupedReportKey = (chartId: string) => `${GROUPED_KEY_PREFIX}${chartId}_report`;

/**
 * Why a product is missing from, or incomplete in, the tables.
 * Skip codes drop the product; warning codes keep it with a gap.
 */
export type IssueCode =
  | "no_data"
  | "no_entries"
  | "no_primary"
  | "bad_entries"
  | "no_secondary"
  | "no_diameter"
  | "no_sku";

export const SKIP_CODES: readonly IssueCode[] = ["no_data", "no_entries", "no_primary"];

export const ISSUE_LABELS: Record<IssueCode, string> = {
  no_data: "No RPM data",
  no_entries: "RPM data not in HEADER: value form",
  no_primary: "No primary group value",
  bad_entries: "Some RPM values unreadable",
  no_secondary: "No secondary group value",
  no_diameter: "No diameter",
  no_sku: "No SKU",
};

export interface Problem {
  code: IssueCode;
  message: string;
}

export interface ProductIssue {
  id: string;
  sku: string;
  title: string;
  /** true: left out of the tables; false: included, with gaps. */
  skipped: boolean;
  problems: Problem[];
}

/** Saved next to the tables (separate metafield, so the storefront never loads it). */
export interface BuildReport {
  version: 1;
  chart_id: string;
  built_at: string;
  /** Active products read from Shopify (before the tag rule). */
  fetched: number;
  tag_matched: number;
  included: number;
  skipped: number;
  /** Included, but with gaps (no SKU, diameter…). */
  warned: number;
  counts: Partial<Record<IssueCode, number>>;
  /** Why the PDF couldn't be updated (the previous one is kept). */
  pdf_error?: string;
  /** Skipped products first; capped at MAX_REPORT_ISSUES. */
  issues: ProductIssue[];
  truncated: boolean;
}

export const MAX_REPORT_ISSUES = 400;

/** Everything the build decides about one product. */
export interface Diagnosis {
  tagMatch: boolean;
  entries: { header: string; value: string }[];
  primary: string;
  secondary: string;
  diameter: string;
  problems: Problem[];
  skipped: boolean;
}

const mfName = (ns: string, key: string) => `${ns}.${key}`;
const quote = (s: string, max = 60) => `"${s.length > max ? `${s.slice(0, max)}…` : s}"`;

/** Checks one product against a grouped chart, with a reason for every gap. */
export function diagnoseProduct(chart: ChartConfig, p: SourceProduct): Diagnosis {
  const problems: Problem[] = [];
  const tagMatch = matchesTags(chart, p.tags);
  const delim = chart.delimiter || ": ";
  const dataName = mfName(chart.namespace, chart.key);

  const raw = p.data ? metafieldEntries(p.data.type, p.data.value).map((v) => v.trim()).filter(Boolean) : [];
  let entries: Diagnosis["entries"] = [];
  if (!p.data) {
    problems.push({ code: "no_data", message: `${dataName} isn't set on this product.` });
  } else if (raw.length === 0) {
    problems.push({ code: "no_data", message: `${dataName} is set but empty.` });
  } else {
    const parsed = parseEntries(raw, delim);
    entries = parsed.filter((e) => e.header && e.value);
    const bad = raw.filter((v) => !v.includes(delim));
    if (entries.length === 0) {
      problems.push({
        code: "no_entries",
        message: `None of the ${raw.length} values in ${dataName} contain the delimiter ${quote(delim)}, e.g. ${quote(raw[0])}.`,
      });
    } else if (bad.length) {
      problems.push({
        code: "bad_entries",
        message: `${bad.length} of ${raw.length} values in ${dataName} have no ${quote(delim)} and were ignored: ${bad.slice(0, 3).map((b) => quote(b, 40)).join(", ")}${bad.length > 3 ? "…" : ""}`,
      });
    }
  }

  const primary = metafieldText(p.primary);
  if (!primary) {
    problems.push({
      code: "no_primary",
      message: `${mfName(chart.primary_namespace, chart.primary_key)} ${p.primary ? "is empty" : "isn't set"}, so there's no table to put it in.`,
    });
  }

  const secondary = chart.secondary_key ? metafieldText(p.secondary) : "";
  if (chart.secondary_key && !secondary) {
    problems.push({
      code: "no_secondary",
      message: `${mfName(chart.secondary_namespace, chart.secondary_key)} ${p.secondary ? "is empty" : "isn't set"}; it's placed in a "${primary || "?"}" table with no secondary group.`,
    });
  }

  const diameter = chart.diameter_key ? metafieldText(p.diameter) : "";
  if (chart.diameter_key && !diameter) {
    problems.push({
      code: "no_diameter",
      message: `${mfName(chart.diameter_namespace, chart.diameter_key)} ${p.diameter ? "is empty" : "isn't set"}; the ${chart.diameter_label} cell is blank and the row sorts last.`,
    });
  }

  if (!p.sku) {
    problems.push({
      code: "no_sku",
      message: "The first variant has no SKU; the product title is shown instead.",
    });
  }

  const skipped = problems.some((x) => SKIP_CODES.includes(x.code));
  return { tagMatch, entries, primary, secondary, diameter, problems, skipped };
}

/** "Bi-Metal — Metal and Wood": a table's default name. */
export const defaultGroupName = (primary: string, secondary: string) =>
  secondary ? `${primary} — ${secondary}` : primary;

/** The name a table is shown with: its custom name, else the default. */
export const groupDisplayName = (g: Pick<GroupedTable, "primary" | "secondary" | "title">) =>
  g.title || defaultGroupName(g.primary, g.secondary);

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
  return buildGrouped(chart, products, now).data;
}

/** Builds the tables plus a report of every product left out or incomplete. */
export function buildGrouped(
  chart: ChartConfig,
  products: SourceProduct[],
  now = new Date(),
): { data: GroupedData; report: BuildReport } {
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

  const issues: ProductIssue[] = [];
  const counts: Partial<Record<IssueCode, number>> = {};
  let tagMatched = 0;
  let warned = 0;

  for (const p of products) {
    const d = diagnoseProduct(chart, p);
    if (!d.tagMatch) continue;
    tagMatched++;
    // For a left-out product only the reasons it was left out matter.
    const problems = d.skipped ? d.problems.filter((x) => SKIP_CODES.includes(x.code)) : d.problems;
    for (const x of problems) counts[x.code] = (counts[x.code] ?? 0) + 1;
    if (problems.length) {
      issues.push({ id: p.id ?? "", sku: p.sku, title: p.title, skipped: d.skipped, problems });
    }
    if (d.skipped) {
      if (d.problems.some((x) => x.code === "no_data" || x.code === "no_entries")) skippedNoData++;
      else skippedNoGroup++;
      continue;
    }
    if (problems.length) warned++;
    const { entries, primary, secondary } = d;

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

    const gKey = groupKey(primary, secondary);
    let g = groups.get(gKey);
    if (!g) {
      g = { primary, secondary, columnKeys: new Set(), rows: [] };
      groups.set(gKey, g);
    }
    for (const k of values.keys()) g.columnKeys.add(k);
    g.rows.push({
      sku: p.sku,
      diameter: d.diameter,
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
    return {
      primary: g.primary,
      secondary: g.secondary,
      title: customGroupName(chart, g.primary, g.secondary),
      columns,
      rows,
    };
  });

  tables.sort(
    (a, b) =>
      byRank(chart.group_order, a.primary, b.primary) ||
      natural.compare(a.primary, b.primary) ||
      natural.compare(a.secondary, b.secondary),
  );

  const builtAt = now.toISOString();
  issues.sort((a, b) => Number(b.skipped) - Number(a.skipped) || natural.compare(a.sku, b.sku));
  return {
    data: {
      version: 1,
      chart_id: chart.id,
      built_at: builtAt,
      product_count: count,
      skipped_no_data: skippedNoData,
      skipped_no_group: skippedNoGroup,
      groups: tables,
    },
    report: {
      version: 1,
      chart_id: chart.id,
      built_at: builtAt,
      fetched: products.length,
      tag_matched: tagMatched,
      included: count,
      skipped: skippedNoData + skippedNoGroup,
      warned,
      counts,
      issues: issues.slice(0, MAX_REPORT_ISSUES),
      truncated: issues.length > MAX_REPORT_ISSUES,
    },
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
