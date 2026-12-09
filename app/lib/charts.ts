/**
 * Shared chart model + parsing logic.
 *
 * Used by the admin UI (live preview) and kept in lock-step with the Liquid
 * implementation in extensions/product-data-chart/blocks/product-data-chart.liquid.
 * If you change parsing or tag-matching rules here, change them there too.
 *
 * Keys are snake_case on purpose: the same JSON is read directly by Liquid.
 */

export const CHART_NAMESPACE = "chart_manager";
export const CHART_KEY = "charts";

/** Metafield types that can hold "HEADER: VALUE" chart data. */
export const DATA_METAFIELD_TYPES = [
  "list.single_line_text_field",
  "multi_line_text_field",
  "single_line_text_field",
];

/** Metafield types usable as a grouping / Diameter value. */
export const LABEL_METAFIELD_TYPES = [
  "single_line_text_field",
  "list.single_line_text_field",
  "multi_line_text_field",
  "number_integer",
  "number_decimal",
  "dimension",
  "metaobject_reference",
];

export type TagMatch = "contains" | "equals";
export type Layout = "horizontal" | "vertical";
export type HeaderCase = "as_is" | "title" | "upper";
/**
 * single:  one product's own data, shown on its product page.
 * grouped: one row per product (SKU), grouped into tables by two metafields,
 *          built by the app and shown on a separate page.
 */
export type ChartType = "single" | "grouped";
export type NumberFormat = "as_is" | "thousands";

export interface ChartConfig {
  id: string;
  type: ChartType;
  /** Internal name shown in the app. */
  name: string;
  /** Stable identifier used by the theme block to pick a chart. */
  handle: string;
  /** Heading shown above the table on the storefront (blank = no heading). */
  title: string;
  /** Product metafield that holds the data. */
  namespace: string;
  key: string;
  /** Separates header from value inside each metafield entry. */
  delimiter: string;
  /** Product tag rule. Empty list = show on every product that has data. */
  tags: string[];
  tag_match: TagMatch;
  layout: Layout;
  header_case: HeaderCase;
  /** Header for the label column in vertical layout (e.g. "Material"). */
  label_heading: string;
  /** Header for the value column in vertical layout (e.g. "Max RPM"). */
  value_heading: string;
  /** Appended to every value (e.g. " RPM"). */
  value_suffix: string;
  /** Small print under the table. */
  footnote: string;
  enabled: boolean;
  updated_at: string;

  /* ---- grouped charts only ---- */
  /** Primary grouping metafield (e.g. Tooth Material). Required for grouped charts. */
  primary_namespace: string;
  primary_key: string;
  /** Secondary grouping metafield (e.g. Product Category). Optional. */
  secondary_namespace: string;
  secondary_key: string;
  /** Metafield for the Diameter column. Optional (column hidden when blank). */
  diameter_namespace: string;
  diameter_key: string;
  sku_label: string;
  diameter_label: string;
  /** Optional preferred order of value columns (headers); others follow in first-seen order. */
  column_order: string[];
  /** Optional preferred order of primary group values; others follow alphabetically. */
  group_order: string[];
  number_format: NumberFormat;
  /** Custom table names, matched to a group by its primary + secondary values. */
  group_names: GroupName[];
  /** Build a downloadable PDF of all tables (cover + tables) on each rebuild. */
  pdf_enabled: boolean;
  /** PDF cover title; blank = storefront heading, else chart name. */
  pdf_title: string;
  pdf_subtitle: string;
  /** Title-bar color in the PDF (text color is picked for contrast). */
  pdf_accent: string;
}

export interface GroupName {
  primary: string;
  secondary: string;
  title: string;
}

/** Case/space-insensitive identity of a group (primary + secondary). */
export const groupKey = (primary: string, secondary: string) =>
  `${primary.trim().toLowerCase()}\u0000${secondary.trim().toLowerCase()}`;

/** Custom name for a group, or "" when it has none. */
export function customGroupName(
  chart: Pick<ChartConfig, "group_names">,
  primary: string,
  secondary: string,
): string {
  const k = groupKey(primary, secondary);
  return chart.group_names.find((g) => groupKey(g.primary, g.secondary) === k)?.title ?? "";
}

/** Title used on the PDF cover and as the PDF's document title. */
export const pdfTitle = (c: Pick<ChartConfig, "pdf_title" | "title" | "name">) =>
  c.pdf_title || c.title || c.name || "Chart";

export interface ChartStore {
  version: 1;
  charts: ChartConfig[];
}

export interface ChartRow {
  header: string;
  value: string;
}

export const EMPTY_STORE: ChartStore = { version: 1, charts: [] };

export function newChart(): ChartConfig {
  return {
    id: "",
    name: "",
    handle: "",
    title: "Maximum RPM",
    namespace: "custom",
    key: "",
    delimiter: ": ",
    tags: [],
    tag_match: "contains",
    layout: "horizontal",
    header_case: "as_is",
    label_heading: "Material",
    value_heading: "Max RPM",
    value_suffix: "",
    footnote: "",
    enabled: true,
    updated_at: "",
    type: "single",
    primary_namespace: "custom",
    primary_key: "",
    secondary_namespace: "custom",
    secondary_key: "",
    diameter_namespace: "custom",
    diameter_key: "",
    sku_label: "SKU",
    diameter_label: "Diameter",
    column_order: [],
    group_order: [],
    number_format: "thousands",
    group_names: [],
    pdf_enabled: true,
    pdf_title: "",
    pdf_subtitle: "",
    pdf_accent: "#5bc4ee",
  };
}

export function newGroupedChart(): ChartConfig {
  return { ...newChart(), type: "grouped", title: "" };
}

export function slugify(input: string): string {
  return input
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
}

/** Splits a comma/newline separated tag list into clean, de-duplicated tags. */
export function parseTagList(input: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of input.split(/[,\n]/)) {
    const tag = raw.trim();
    if (tag && !seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      out.push(tag);
    }
  }
  return out;
}

/**
 * Turns a raw metafield value into a list of entry strings.
 * - list.* metafields are JSON arrays
 * - anything else is treated as newline-separated text
 */
export function metafieldEntries(
  type: string | null | undefined,
  value: string | null | undefined,
): string[] {
  if (!value) return [];
  if (type?.startsWith("list.")) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map((v) => String(v));
    } catch {
      // fall through to newline split
    }
  }
  return value.split(/\r?\n/);
}

/** Splits each entry on the FIRST occurrence of the delimiter. */
export function parseEntries(entries: string[], delimiter: string): ChartRow[] {
  const delim = delimiter === "" ? ": " : delimiter;
  const rows: ChartRow[] = [];
  for (const raw of entries) {
    const entry = raw.trim();
    if (!entry) continue;
    const idx = entry.indexOf(delim);
    if (idx === -1) {
      rows.push({ header: entry, value: "" });
    } else {
      rows.push({
        header: entry.slice(0, idx).trim(),
        value: entry.slice(idx + delim.length).trim(),
      });
    }
  }
  return rows;
}

/** Mirrors the Liquid tag rule (case-insensitive). */
export function matchesTags(
  chart: Pick<ChartConfig, "tags" | "tag_match">,
  productTags: string[],
): boolean {
  if (chart.tags.length === 0) return true;
  const hay = productTags.map((t) => t.trim().toLowerCase());
  return chart.tags.some((rule) => {
    const needle = rule.trim().toLowerCase();
    if (!needle) return false;
    return chart.tag_match === "equals"
      ? hay.includes(needle)
      : hay.some((t) => t.includes(needle));
  });
}

export function formatHeader(header: string, mode: HeaderCase): string {
  if (mode === "upper") return header.toUpperCase();
  if (mode === "title") {
    return header
      .toLowerCase()
      .replace(/(^|[^a-z0-9'])([a-z])/g, (_m, sep, ch) => sep + ch.toUpperCase());
  }
  return header;
}

/** Coerces anything (old versions, hand edits) into a valid ChartConfig. */
export function normalizeChart(input: Partial<ChartConfig>): ChartConfig {
  const base = newChart();
  const pick = <K extends keyof ChartConfig>(k: K, allowed?: string[]) => {
    const v = input[k];
    if (v === undefined || v === null) return base[k];
    if (allowed && !allowed.includes(String(v))) return base[k];
    return v as ChartConfig[K];
  };
  return {
    id: String(input.id ?? ""),
    name: String(input.name ?? "").trim(),
    handle: slugify(String(input.handle ?? "")),
    title: String(pick("title")),
    namespace: String(input.namespace ?? base.namespace).trim(),
    key: String(input.key ?? "").trim(),
    delimiter: String(input.delimiter ?? "") || base.delimiter,
    tags: Array.isArray(input.tags)
      ? input.tags.map(String).map((t) => t.trim()).filter(Boolean)
      : [],
    tag_match: pick("tag_match", ["contains", "equals"]),
    layout: pick("layout", ["horizontal", "vertical"]),
    header_case: pick("header_case", ["as_is", "title", "upper"]),
    label_heading: String(pick("label_heading")),
    value_heading: String(pick("value_heading")),
    value_suffix: String(pick("value_suffix")),
    footnote: String(pick("footnote")),
    enabled: input.enabled === undefined ? true : Boolean(input.enabled),
    updated_at: String(input.updated_at ?? ""),
    type: pick("type", ["single", "grouped"]),
    primary_namespace: String(input.primary_namespace ?? base.primary_namespace).trim(),
    primary_key: String(input.primary_key ?? "").trim(),
    secondary_namespace: String(input.secondary_namespace ?? base.secondary_namespace).trim(),
    secondary_key: String(input.secondary_key ?? "").trim(),
    diameter_namespace: String(input.diameter_namespace ?? base.diameter_namespace).trim(),
    diameter_key: String(input.diameter_key ?? "").trim(),
    sku_label: String(pick("sku_label")),
    diameter_label: String(pick("diameter_label")),
    column_order: cleanList(input.column_order),
    group_order: cleanList(input.group_order),
    number_format: pick("number_format", ["as_is", "thousands"]),
    group_names: cleanGroupNames(input.group_names),
    pdf_enabled: input.pdf_enabled === undefined ? base.pdf_enabled : Boolean(input.pdf_enabled),
    pdf_title: String(input.pdf_title ?? "").trim(),
    pdf_subtitle: String(input.pdf_subtitle ?? "").trim(),
    pdf_accent: /^#[0-9a-f]{6}$/i.test(String(input.pdf_accent ?? ""))
      ? String(input.pdf_accent).toLowerCase()
      : base.pdf_accent,
  };
}

function cleanGroupNames(v: unknown): GroupName[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: GroupName[] = [];
  for (const item of v) {
    if (!item || typeof item !== "object") continue;
    const g = item as Record<string, unknown>;
    const primary = String(g.primary ?? "").trim();
    const secondary = String(g.secondary ?? "").trim();
    const title = String(g.title ?? "").trim();
    const k = groupKey(primary, secondary);
    if (!primary || !title || seen.has(k)) continue;
    seen.add(k);
    out.push({ primary, secondary, title });
  }
  return out;
}

function cleanList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of v) {
    const s = String(item).trim();
    if (s && !seen.has(s.toLowerCase())) {
      seen.add(s.toLowerCase());
      out.push(s);
    }
  }
  return out;
}

export function parseStore(json: string | null | undefined): ChartStore {
  if (!json) return { ...EMPTY_STORE, charts: [] };
  try {
    const parsed = JSON.parse(json);
    const charts = Array.isArray(parsed?.charts) ? parsed.charts : [];
    return { version: 1, charts: charts.map(normalizeChart) };
  } catch {
    return { ...EMPTY_STORE, charts: [] };
  }
}

export interface ValidationErrors {
  name?: string;
  handle?: string;
  namespace?: string;
  key?: string;
  primary?: string;
  secondary?: string;
  diameter?: string;
}

const NS_RE = /^[a-zA-Z0-9_-]{2,255}$/;
const KEY_RE = /^[a-zA-Z0-9_-]{2,64}$/;

export function validateChart(
  chart: ChartConfig,
  others: ChartConfig[],
): ValidationErrors {
  const errors: ValidationErrors = {};
  if (!chart.name) errors.name = "Name is required";
  if (!chart.handle) errors.handle = "Handle is required";
  else if (others.some((c) => c.id !== chart.id && c.handle === chart.handle))
    errors.handle = "Another chart already uses this handle";
  if (!/^[a-zA-Z0-9_-]{2,255}$/.test(chart.namespace))
    errors.namespace = "Enter a valid metafield namespace (e.g. custom)";
  if (!/^[a-zA-Z0-9_-]{2,64}$/.test(chart.key))
    errors.key = "Enter a valid metafield key (e.g. max_rpm)";
  if (chart.type === "grouped") {
    if (!NS_RE.test(chart.primary_namespace) || !KEY_RE.test(chart.primary_key))
      errors.primary = "Pick the metafield to group by (e.g. custom.tooth_material)";
    if (chart.secondary_key && (!NS_RE.test(chart.secondary_namespace) || !KEY_RE.test(chart.secondary_key)))
      errors.secondary = "Enter a valid namespace and key, or leave the key blank";
    if (chart.diameter_key && (!NS_RE.test(chart.diameter_namespace) || !KEY_RE.test(chart.diameter_key)))
      errors.diameter = "Enter a valid namespace and key, or leave the key blank";
  }
  return errors;
}
